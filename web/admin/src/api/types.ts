// Types mirroring docs/dev/admin-api.md. Keep in sync with the contract.

export type Role = "admin" | "editor";

export type Me = {
  user: { id: string; email: string; displayName: string };
  sites: { id: string; name: string; role: Role }[];
  currentSiteId: string | null;
};

/** A logged-in browser of the current user (GET /api/me/sessions). */
export type Session = {
  /** Names the session for revoking it; not its token. */
  id: string;
  /** 「Windows の Chrome」, or "" when not recognized. */
  device: string;
  createdAt: string;
  /** Recorded at most hourly, so up to an hour old. */
  lastUsedAt: string;
  expiresAt: string;
  /** The browser making the request. */
  current: boolean;
};

/** Someone who can use the admin of the current site (GET /api/members). */
export type Member = {
  userId: string;
  email: string;
  /** "" when they have not set one. */
  displayName: string;
  role: Role;
  /** When they joined the site. */
  addedAt: string;
  /** The logged-in user. */
  you: boolean;
};

/** An invitation not yet accepted (GET /api/invitations). */
export type Invitation = {
  id: number;
  email: string;
  role: Role;
  /** Who sent it last; null once they have left the site. */
  invitedBy: string | null;
  sentAt: string;
  expiresAt: string;
  expired: boolean;
};

/** What an invitation link is for (POST /api/invitations/lookup). */
export type InvitationPreview = {
  siteName: string;
  email: string;
  role: Role;
  expiresAt: string;
  expired: boolean;
  /** Whether the address already has an account (then no name is asked). */
  hasAccount: boolean;
};

export type ContentType = "post" | "page";
export type ContentStatus = "draft" | "scheduled" | "published";

export type ContentSummary = {
  id: number;
  number: number;
  type: ContentType;
  title: string;
  slug: string | null;
  status: ContentStatus;
  hasUnpublishedChanges: boolean;
  url: string | null;
  publishedAt: string | null;
  /** Also set when an update of a live content is scheduled. */
  scheduledAt: string | null;
  /** The revision that is scheduled. */
  scheduledRevisionId: number | null;
  /** The newest revision. Unlike scheduledRevisionId, there are changes saved after scheduling. */
  latestRevisionId: number;
  parentId: number | null;
  updatedAt: string;
};

/** ProseMirror JSON as described in schema/body-v1.md. */
export type BodyNode = {
  type: string;
  attrs?: Record<string, unknown>;
  content?: BodyNode[];
  marks?: { type: string; attrs?: Record<string, unknown> }[];
  text?: string;
};

export type Revision = {
  id: number;
  title: string;
  body: BodyNode;
  bodySchemaVersion: number;
  fields: Record<string, unknown>;
  createdAt: string;
};

/** A saved revision in the history (newest first). `author` is empty once they left the site. */
export type RevisionSummary = { id: number; title: string; createdAt: string; author: string };

export type ContentDetail = ContentSummary & {
  categoryIds: number[];
  tagIds: number[];
  revision: Revision;
  publishedRevisionId: number | null;
  /**
   * The settings shown (slug, parentId, categoryIds, tagIds, publishedAt) were saved on a live
   * content and wait for 「変更を公開する」; `url` is still the live one.
   */
  pendingSettings: boolean;
};

export type DraftInput = {
  title: string;
  body: BodyNode;
  fields?: Record<string, unknown>;
  /** The revision.id editing started from. A newer latest revision means 409 edit_conflict. */
  baseRevisionId?: number;
};

export type ContentPatch = {
  slug?: string | null;
  parentId?: number | null;
  categoryIds?: number[];
  tagIds?: number[];
  /** The date shown on the site (RFC 3339). Past only: a future date is 422 invalid_published_at. */
  publishedAt?: string;
};

export type Category = {
  id: number;
  name: string;
  slug: string;
  parentId: number | null;
  position: number;
};

export type CategoryInput = { name: string; slug: string; parentId?: number | null };
export type CategoryPatch = Partial<CategoryInput & { position: number }>;

export type Tag = { id: number; name: string; slug: string };
export type TagInput = { name: string; slug: string };
export type TagPatch = Partial<TagInput>;

/** Where an image is shown (what keeps it from being deleted). */
export type MediaUsage = {
  contents: { id: number; type: ContentType; title: string }[];
  logo: boolean;
};

/** The site's image storage. `quotaBytes` is null when there is no limit. */
export type MediaStorage = { usedBytes: number; quotaBytes: number | null };

export type Media = {
  id: number;
  url: string;
  previewUrl: string;
  filename: string;
  contentType: string;
  sizeBytes: number;
  width: number | null;
  height: number | null;
  altText: string;
  createdAt: string;
};

/** A menu entry: exactly one of contentId and url is set. A null label uses the content's title. */
export type MenuItem = { label: string | null; contentId: number | null; url: string | null };

export type SiteFont = "gothic" | "mincho";

export type SiteSettings = {
  name: string;
  logoMediaId: number | null;
  /** Output only. */
  logo: Media | null;
  /** "#RRGGBB"; empty or missing means the theme's default. */
  primaryColor?: string;
  footerColor?: string;
  font?: SiteFont;
  timeZone?: string;
  /** Empty or missing sends contact messages to every admin. */
  contactEmail?: string;
  /** Empty: top-level pages and お知らせ are listed automatically. */
  menu: MenuItem[];
  /** Name of the theme; missing means the server's default theme. */
  theme?: string;
  /** Page shown at the top of the home page. Missing: none. */
  frontPageId?: number;
  /** Page about handling personal data, linked from contact forms. Missing: none. */
  privacyPageId?: number;
  /** Theme name → declared setting key → value (page settings hold a page id). */
  themeSettings?: Record<string, Record<string, string | number>>;
  /** Output only: the installed themes and the settings each declares. */
  themes: ThemeInfo[];
  /** Output only: the public site's URL without a trailing slash, for links from the admin. */
  publicBaseUrl: string;
};

export type ThemeSettingType = "text" | "tel" | "url" | "page";

/** A setting a theme declares in its theme.json (build.SettingDecl). */
export type ThemeSettingDecl = {
  key: string;
  label: string;
  /** Optional help text; may be empty. */
  description: string;
  type: ThemeSettingType;
  /** Limit for text values; 0 means the default (100). */
  maxLength: number;
};

export type ThemeInfo = {
  name: string;
  title: string;
  description: string;
  /** Heading and help for the theme's settings in the admin; empty means the admin's default. */
  settingsTitle: string;
  settingsDescription: string;
  settings: ThemeSettingDecl[];
};

/** PUT /api/site replaces everything. Output-only keys must not be sent (the server rejects unknown keys). */
export type SiteSettingsInput = Omit<SiteSettings, "logo" | "themes" | "publicBaseUrl">;

export type Submission = {
  id: number;
  name: string;
  kana: string;
  email: string;
  phone: string;
  message: string;
  pagePath: string;
  createdAt: string;
  /** When it was marked 対応済み; null while 未対応. */
  handledAt: string | null;
  /** Who marked it 対応済み (display name or e-mail); null while 未対応 or once they left the site. */
  handledBy: string | null;
};

/** A login-free link to the latest revision. `url` is returned only when created. */
export type PreviewLink = { id: number; url?: string; expiresAt: string; createdAt: string };

/** Contents of one type by what the admin home shows (GET /api/contents/counts). */
export type ContentCounts = {
  draft: number;
  scheduled: number;
  published: number;
  /** Published ones with unpublished changes (hasUnpublishedChanges). */
  changed: number;
  /** The earliest scheduledAt of the scheduled ones. */
  nextScheduledAt: string | null;
};

/** Filters of GET /api/contents. `q` matches the title or the URL (英数字). */
/** `changed`: published, with changes not yet published (「未公開の変更あり」). */
export type ContentFilter = { q?: string; status?: ContentStatus | "changed" };

/** One export of the public site (GET /api/site/builds). */
export type Build = {
  id: number;
  startedAt: string;
  finishedAt: string;
  /** All files, files that changed, files that were removed. */
  files: number;
  changed: number;
  removed: number;
  /** Notes for the user, such as posts that could not be written. */
  warnings: string[];
  /** Only when the build failed. */
  error: string | null;
};

export type ApiErrorBody = { error: { code: string; message: string; field?: string } };
