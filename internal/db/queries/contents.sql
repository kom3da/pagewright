-- name: CreateContent :one
-- The number is assigned by the contents_assign_number trigger, which locks
-- the tenant row until the transaction ends; keep such transactions short.
INSERT INTO contents (type, slug, parent_id, author_id)
VALUES (@type, @slug, @parent_id, @author_id)
RETURNING *;

-- name: GetContent :one
SELECT * FROM contents WHERE id = $1;

-- name: GetContentByNumber :one
SELECT * FROM contents WHERE number = $1;

-- name: ListContents :many
-- Contents of a type, newest number first, with the title and id of their
-- latest revision and their canonical URL. q (an ILIKE pattern, already
-- escaped) matches the title or slug; status filters by derived status,
-- or 'changed' for published contents with changes not yet published.
-- before continues after the last number received.
SELECT c.*, coalesce(lr.title, '')::text AS title, coalesce(lr.id, 0)::bigint AS latest_revision_id,
  r.path AS url
FROM contents c
LEFT JOIN LATERAL (
  SELECT id, title FROM content_revisions
  WHERE content_id = c.id ORDER BY id DESC LIMIT 1
) lr ON true
LEFT JOIN routes r ON r.content_id = c.id AND r.kind = 'canonical'
WHERE c.type = @type
  AND (sqlc.narg(q)::text IS NULL OR lr.title ILIKE sqlc.narg(q)::text ESCAPE '\' OR c.slug ILIKE sqlc.narg(q)::text ESCAPE '\')
  AND (sqlc.narg(status)::text IS NULL OR sqlc.narg(status)::text = CASE
        WHEN c.published_revision_id IS NOT NULL THEN 'published'
        WHEN c.scheduled_revision_id IS NOT NULL THEN 'scheduled'
        ELSE 'draft' END
      OR sqlc.narg(status)::text = 'changed' AND c.published_revision_id IS NOT NULL
        AND (lr.id <> c.published_revision_id OR c.pending_settings IS NOT NULL))
  AND (sqlc.narg(before)::bigint IS NULL OR c.number < sqlc.narg(before)::bigint)
ORDER BY c.number DESC
LIMIT @max_rows;

-- name: ListRecentContents :many
-- Contents of a type, last updated first, with the same columns as
-- ListContents.
SELECT c.*, coalesce(lr.title, '')::text AS title, coalesce(lr.id, 0)::bigint AS latest_revision_id,
  r.path AS url
FROM contents c
LEFT JOIN LATERAL (
  SELECT id, title FROM content_revisions
  WHERE content_id = c.id ORDER BY id DESC LIMIT 1
) lr ON true
LEFT JOIN routes r ON r.content_id = c.id AND r.kind = 'canonical'
WHERE c.type = @type
ORDER BY c.updated_at DESC, c.number DESC
LIMIT @max_rows;

-- name: CountContents :many
-- Per type, the contents by derived status (as ListContents), the live
-- ones with unpublished changes (a newer revision or pending settings).
SELECT c.type,
  count(*) FILTER (WHERE c.published_revision_id IS NULL AND c.scheduled_revision_id IS NULL)::bigint AS draft,
  count(*) FILTER (WHERE c.published_revision_id IS NULL AND c.scheduled_revision_id IS NOT NULL)::bigint AS scheduled,
  count(*) FILTER (WHERE c.published_revision_id IS NOT NULL)::bigint AS published,
  count(*) FILTER (WHERE c.published_revision_id IS NOT NULL
    AND (c.pending_settings IS NOT NULL OR c.published_revision_id <> coalesce(lr.id, 0)))::bigint AS changed
FROM contents c
LEFT JOIN LATERAL (
  SELECT max(id) AS id FROM content_revisions WHERE content_id = c.id
) lr ON true
GROUP BY c.type;

-- name: NextScheduledContents :many
-- Per type, the earliest scheduled first publication (status scheduled).
SELECT DISTINCT ON (type) type, scheduled_at FROM contents
WHERE published_revision_id IS NULL AND scheduled_revision_id IS NOT NULL
ORDER BY type, scheduled_at;

-- name: GetContentURL :one
SELECT r.path FROM routes r WHERE r.content_id = $1 AND r.kind = 'canonical';

-- name: TouchContent :exec
UPDATE contents SET updated_at = now() WHERE id = $1;

-- name: UpdateContentSlug :exec
UPDATE contents SET slug = @slug, updated_at = now() WHERE id = @id;

-- name: UpdateContentParent :exec
UPDATE contents SET parent_id = @parent_id, updated_at = now() WHERE id = @id;

-- name: ContentAncestry :many
-- The content and its ancestors, root first.
WITH RECURSIVE chain AS (
  SELECT c.id, c.parent_id, c.slug, c.number, 0 AS depth FROM contents c WHERE c.id = $1
  UNION ALL
  SELECT p.id, p.parent_id, p.slug, p.number, chain.depth + 1
  FROM contents p JOIN chain ON p.id = chain.parent_id
  WHERE chain.depth < 32
)
SELECT chain.id, chain.slug, chain.number FROM chain ORDER BY chain.depth DESC;

-- name: ListChildContentIDs :many
SELECT id FROM contents WHERE parent_id = $1 ORDER BY id;

-- name: ListContentCategoryIDs :many
SELECT category_id FROM content_categories WHERE content_id = $1 ORDER BY category_id;

-- name: ListContentTagIDs :many
SELECT tag_id FROM content_tags WHERE content_id = $1 ORDER BY tag_id;

-- name: ClearContentCategories :exec
DELETE FROM content_categories WHERE content_id = $1;

-- name: ClearContentTags :exec
DELETE FROM content_tags WHERE content_id = $1;

-- name: DeleteContent :execrows
DELETE FROM contents WHERE id = $1;

-- name: DeleteUntouchedContent :execrows
-- Deletes a content nobody has worked on since it was created: only the
-- revision made on creation, never published or scheduled, no settings, and
-- nothing pointing at it. Every change bumps updated_at, which DELETE
-- rechecks on the latest row if a save commits while it waits for the lock.
DELETE FROM contents c
WHERE c.id = $1 AND c.updated_at = c.created_at
  AND c.published_revision_id IS NULL AND c.scheduled_revision_id IS NULL
  AND c.published_at IS NULL AND c.slug IS NULL AND c.parent_id IS NULL
  AND c.source_format IS NULL
  AND (SELECT count(*) FROM content_revisions r WHERE r.content_id = c.id) = 1
  AND NOT EXISTS (SELECT 1 FROM content_categories x WHERE x.content_id = c.id)
  AND NOT EXISTS (SELECT 1 FROM content_tags x WHERE x.content_id = c.id)
  AND NOT EXISTS (SELECT 1 FROM contents x WHERE x.parent_id = c.id)
  AND NOT EXISTS (SELECT 1 FROM menu_items x WHERE x.content_id = c.id)
  AND NOT EXISTS (SELECT 1 FROM preview_links x WHERE x.content_id = c.id);

-- name: CreateRevision :one
INSERT INTO content_revisions (content_id, title, body, body_schema_version, fields, created_by)
VALUES (@content_id, @title, @body, @body_schema_version, @fields, @created_by)
RETURNING *;

-- name: CopyRevision :one
-- Saves a copy of a revision as the content's latest one.
INSERT INTO content_revisions (content_id, title, body, body_schema_version, fields, created_by)
SELECT r.content_id, r.title, r.body, r.body_schema_version, r.fields, @created_by
FROM content_revisions r WHERE r.id = @revision_id
RETURNING *;

-- name: ListRevisions :many
-- The revisions of a content, newest first, with who saved them (their
-- name, or their email when they have none; empty once they left the site).
SELECT r.id, r.title, r.created_at,
  coalesce(nullif(u.display_name, ''), u.email, '')::text AS author
FROM content_revisions r
LEFT JOIN users u ON u.id = r.created_by
WHERE r.content_id = $1
ORDER BY r.id DESC;

-- name: GetRevision :one
SELECT * FROM content_revisions WHERE id = @id AND content_id = @content_id;

-- name: GetLatestRevision :one
SELECT * FROM content_revisions WHERE content_id = $1 ORDER BY id DESC LIMIT 1;

-- name: PublishRevision :execrows
-- Makes a revision of the content live, or takes it down when revision_id
-- is null. Keeps the first publication date; taking a never-published
-- content down sets none.
UPDATE contents
SET published_revision_id = @revision_id,
    published_at = CASE WHEN sqlc.narg(revision_id)::bigint IS NULL THEN published_at ELSE coalesce(published_at, now()) END,
    updated_at = now()
WHERE id = @content_id;

-- name: AddContentCategory :exec
INSERT INTO content_categories (content_id, category_id) VALUES ($1, $2);

-- name: AddContentTag :exec
INSERT INTO content_tags (content_id, tag_id) VALUES ($1, $2);

-- name: DeleteRevision :execrows
-- Fails with a foreign key error while the revision is published or scheduled.
DELETE FROM content_revisions WHERE id = $1;

-- name: ScheduleRevision :execrows
-- Sets (or with NULLs, clears) the revision that goes live at scheduled_at.
UPDATE contents
SET scheduled_revision_id = @revision_id, scheduled_at = @scheduled_at, updated_at = now()
WHERE id = @content_id;

-- name: PublishScheduled :one
-- Publishes the scheduled revision when it is still the given one and is
-- due. No row when it was rescheduled, cancelled or already published.
UPDATE contents
SET published_revision_id = scheduled_revision_id,
    published_at = coalesce(published_at, scheduled_at),
    scheduled_revision_id = NULL, scheduled_at = NULL, updated_at = now()
WHERE id = @content_id AND scheduled_revision_id = @revision_id AND scheduled_at <= now()
RETURNING id;

-- name: ListScheduled :many
SELECT id, scheduled_revision_id, scheduled_at FROM contents
WHERE scheduled_revision_id IS NOT NULL ORDER BY scheduled_at;

-- name: LockContent :one
-- Locks the content row until the transaction ends, so concurrent saves of
-- one content take turns.
SELECT id FROM contents WHERE id = $1 FOR UPDATE;

-- name: SetPublishedAt :exec
-- Changes the publication date shown on the site (e.g. for a post written
-- after the event). On an unpublished content it becomes the date used
-- when it is published.
UPDATE contents SET published_at = @published_at, updated_at = now() WHERE id = @id;

-- name: SetPendingSettings :exec
-- Saves (or with NULL, clears) the settings of a live content that wait
-- until its changes are published.
UPDATE contents SET pending_settings = @pending_settings, updated_at = now() WHERE id = @id;

-- name: ListCategoryIDsIn :many
-- The given ids that are categories of the tenant.
SELECT id FROM categories WHERE id = ANY(@ids::bigint[]) ORDER BY id;

-- name: ListTagIDsIn :many
-- The given ids that are tags of the tenant.
SELECT id FROM tags WHERE id = ANY(@ids::bigint[]) ORDER BY id;

-- name: DeleteOldRevisions :execrows
-- Deletes up to batch_size revisions that the retention policy lets go:
-- created before cutoff, not among the keep_newest newest of their
-- content, and neither published nor scheduled. keep_newest must be at
-- least 1 so the latest revision (the one being edited) always stays.
DELETE FROM content_revisions
WHERE id IN (
  SELECT r.id FROM (
    SELECT id, content_id, created_at,
      row_number() OVER (PARTITION BY content_id ORDER BY id DESC) AS rank
    FROM content_revisions
  ) r
  WHERE r.rank > @keep_newest::bigint AND r.created_at < @cutoff::timestamptz
    AND NOT EXISTS (
      SELECT FROM contents c
      WHERE c.id = r.content_id AND r.id IN (c.published_revision_id, c.scheduled_revision_id))
  ORDER BY r.id
  LIMIT @batch_size::int
);

-- name: HasRevisionsBeyond :one
-- Reports whether some content has more than keep_newest revisions, i.e.
-- whether revisions may become old enough to delete without new saves.
SELECT EXISTS (
  SELECT FROM content_revisions GROUP BY content_id HAVING count(*) > @keep_newest::bigint
);
