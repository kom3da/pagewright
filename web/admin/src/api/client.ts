import type {
  Build,
  Category,
  CategoryInput,
  CategoryPatch,
  ContentCounts,
  ContentDetail,
  ContentFilter,
  ContentPatch,
  ContentSummary,
  ContentType,
  DraftInput,
  Invitation,
  InvitationPreview,
  Me,
  Media,
  MediaStorage,
  MediaUsage,
  Member,
  PreviewLink,
  Revision,
  RevisionSummary,
  Role,
  Session,
  SiteSettings,
  SiteSettingsInput,
  Submission,
  Tag,
  TagInput,
  TagPatch,
} from "./types";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    /** Request field the error is about (e.g. "slug"), when the server names one. */
    readonly field?: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export const isApiError = (e: unknown, status?: number, code?: string): e is ApiError =>
  e instanceof ApiError &&
  (status === undefined || e.status === status) &&
  (code === undefined || e.code === code);

// Used when a server response has no `field` (older servers).
const fieldsByCode: Record<string, string> = {
  invalid_slug: "slug",
  reserved_slug: "slug",
  conflict: "slug",
  invalid_title: "title",
  invalid_parent: "parentId",
  invalid_name: "name",
  invalid_publish_at: "publishAt",
  invalid_days: "days",
  alt_required: "altText",
  file_required: "file",
  unsupported_type: "file",
  too_large: "file",
  invalid_menu: "menu",
  invalid_logo: "logoMediaId",
  invalid_front_page: "frontPageId",
  invalid_privacy_page: "privacyPageId",
  invalid_email: "email",
  already_member: "email",
  invalid_role: "role",
  invalid_display_name: "displayName",
};

/** The input field an API error is about, or undefined when it is not about one. */
export const errorField = (e: unknown): string | undefined =>
  e instanceof ApiError ? (e.field ?? fieldsByCode[e.code]) : undefined;

/** Turns any thrown value into a message that can be shown to the user as-is. */
export const errorMessage = (e: unknown): string =>
  e instanceof ApiError ? e.message : "エラーが起きました。時間をおいてもう一度お試しください。";

type Body = FormData | object | undefined;

/**
 * The site this tab shows, from the last `Me`. Sent with every request: ids are per site, so
 * after the site is switched in another tab the server refuses this tab's requests (409
 * site_changed) instead of acting on the other site's item with the same id.
 */
let shownSiteId: string | null = null;

const rememberSite = (me: Me) => {
  shownSiteId = me.currentSiteId;
  return me;
};

/** Forgets the shown site (after logout; tests call it between cases). */
export const forgetShownSite = () => {
  shownSiteId = null;
};

async function request<T>(method: string, path: string, body?: Body): Promise<T> {
  const headers: Record<string, string> = { Accept: "application/json" };
  // Required by the API for CSRF protection on every non-GET request.
  if (method !== "GET") headers["X-Pagewright"] = "1";
  if (shownSiteId) headers["X-Pagewright-Site"] = shownSiteId;
  let payload: BodyInit | undefined;
  if (body instanceof FormData) {
    payload = body;
  } else if (body !== undefined) {
    headers["Content-Type"] = "application/json";
    payload = JSON.stringify(body);
  }

  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method,
      headers,
      body: payload,
      credentials: "same-origin",
    });
  } catch {
    throw new ApiError(0, "network", "サーバーにつながりませんでした。接続を確認してください。");
  }

  if (res.ok) {
    if (res.status === 204 || res.status === 202) return undefined as T;
    const text = await res.text();
    return (text ? JSON.parse(text) : undefined) as T;
  }

  const data = await res.json().catch(() => null);
  const err = data?.error;
  if (err && typeof err.code === "string" && typeof err.message === "string") {
    const field = typeof err.field === "string" ? err.field : undefined;
    throw new ApiError(res.status, err.code, err.message, field);
  }
  throw new ApiError(
    res.status,
    "unknown",
    `エラーが起きました（${res.status}）。時間をおいてもう一度お試しください。`,
  );
}

const get = <T>(path: string) => request<T>("GET", path);
const post = <T>(path: string, body?: Body) => request<T>("POST", path, body);
const put = <T>(path: string, body?: Body) => request<T>("PUT", path, body);
const patch = <T>(path: string, body?: Body) => request<T>("PATCH", path, body);
const del = (path: string) => request<void>("DELETE", path);

export const api = {
  requestLoginLink: (email: string) => post<void>("/auth/login-link", { email }),
  verify: (token: string) => post<Me>("/auth/verify", { token }).then(rememberSite),
  logout: () => post<void>("/auth/logout").then(forgetShownSite),
  me: () => get<Me>("/me").then(rememberSite),
  selectSite: (siteId: string) => post<Me>("/me/site", { siteId }).then(rememberSite),
  /** This browser first, then by last use. */
  listSessions: () => get<Session[]>("/me/sessions"),
  /** Logs another browser out (not this one: that is logout). */
  revokeSession: (id: string) => del(`/me/sessions/${id}`),
  /** 「ほかの端末からログアウト」: returns how many were logged out. */
  logoutOtherSessions: () => post<{ revoked: number }>("/me/sessions/logout-others"),
  /** Changes the user's own name (shown on every site they belong to). */
  setDisplayName: (displayName: string) => patch<Me>("/me", { displayName }).then(rememberSite),

  listMembers: () => get<Member[]>("/members"),
  setMemberRole: (userId: string, role: Role) => patch<Member>(`/members/${userId}`, { role }),
  removeMember: (userId: string) => del(`/members/${userId}`),
  /** Newest first. */
  listInvitations: () => get<Invitation[]>("/invitations"),
  /** Inviting an address that already has an invitation replaces it. */
  invite: (email: string, role: Role) => post<Invitation>("/invitations", { email, role }),
  /** Mails a new link (the old one stops working) with a new expiry. */
  resendInvitation: (id: number) => post<Invitation>(`/invitations/${id}/resend`),
  cancelInvitation: (id: number) => del(`/invitations/${id}`),
  /** Reads an invitation link without using it. */
  lookupInvitation: (token: string) => post<InvitationPreview>("/invitations/lookup", { token }),
  /** Joins the site; when logged out, the link also logs in (and makes the account). */
  acceptInvitation: (token: string, displayName: string) =>
    post<Me>("/invitations/accept", { token, displayName }).then(rememberSite),

  /** Newest number first; `page` continues below the last number received (`before`). */
  listContents: (
    type: ContentType,
    filter: ContentFilter = {},
    page: { before?: number; limit?: number } = {},
  ) => {
    const params = new URLSearchParams({ type });
    if (filter.q) params.set("q", filter.q);
    if (filter.status) params.set("status", filter.status);
    if (page.before !== undefined) params.set("before", String(page.before));
    if (page.limit !== undefined) params.set("limit", String(page.limit));
    return get<ContentSummary[]>(`/contents?${params}`);
  },
  /** Last updated first (sort=updated), at most `limit`. */
  listRecentContents: (type: ContentType, limit: number) =>
    get<ContentSummary[]>(
      `/contents?${new URLSearchParams({ type, sort: "updated", limit: String(limit) })}`,
    ),
  contentCounts: () => get<Record<ContentType, ContentCounts>>("/contents/counts"),
  createContent: (type: ContentType) => post<ContentDetail>("/contents", { type }),
  getContent: (id: number) => get<ContentDetail>(`/contents/${id}`),
  /** Deletes the content only if nobody has worked on it since it was created. */
  discardUntouchedContent: (id: number) => del(`/contents/${id}?untouched=1`),
  saveDraft: (id: number, input: DraftInput) => put<ContentDetail>(`/contents/${id}/draft`, input),
  patchContent: (id: number, input: ContentPatch) => patch<ContentDetail>(`/contents/${id}`, input),
  /** `baseRevisionId`: the revision the editor shows; another one is 409 edit_conflict. */
  publish: (id: number, baseRevisionId?: number) =>
    post<ContentDetail>(`/contents/${id}/publish`, baseRevisionId ? { baseRevisionId } : undefined),
  unpublish: (id: number) => post<ContentDetail>(`/contents/${id}/unpublish`),
  listRevisions: (id: number) => get<RevisionSummary[]>(`/contents/${id}/revisions`),
  getRevision: (id: number, revisionId: number) =>
    get<Revision>(`/contents/${id}/revisions/${revisionId}`),
  /** Saves a copy of an older revision as the latest. `baseRevisionId` as for saveDraft. */
  restoreRevision: (id: number, revisionId: number, baseRevisionId: number) =>
    post<ContentDetail>(`/contents/${id}/revisions/${revisionId}/restore`, { baseRevisionId }),
  /** Back to what is live: drops saved changes, pending settings and the schedule. */
  discardChanges: (id: number) => post<ContentDetail>(`/contents/${id}/discard-changes`),
  schedule: (id: number, publishAt: string, baseRevisionId?: number) =>
    post<ContentDetail>(`/contents/${id}/schedule`, { publishAt, baseRevisionId }),
  unschedule: (id: number) => request<ContentDetail>("DELETE", `/contents/${id}/schedule`),
  deleteContent: (id: number) => del(`/contents/${id}`),

  /** The returned link has `url`; it cannot be retrieved again later. */
  createPreviewLink: (contentId: number, days: number) =>
    post<PreviewLink>(`/contents/${contentId}/preview-links`, { days }),
  /** Active links only, without `url`. */
  listPreviewLinks: (contentId: number) =>
    get<PreviewLink[]>(`/contents/${contentId}/preview-links`),
  deletePreviewLink: (id: number) => del(`/preview-links/${id}`),
  /** The page 「プレビューを見る」 opens: the latest revision, for logged-in members only. */
  previewUrl: (contentId: number) => `/api/contents/${contentId}/preview/`,

  listCategories: () => get<Category[]>("/categories"),
  createCategory: (input: CategoryInput) => post<Category>("/categories", input),
  patchCategory: (id: number, input: CategoryPatch) => patch<Category>(`/categories/${id}`, input),
  deleteCategory: (id: number) => del(`/categories/${id}`),

  listTags: () => get<Tag[]>("/tags"),
  createTag: (input: TagInput) => post<Tag>("/tags", input),
  patchTag: (id: number, input: TagPatch) => patch<Tag>(`/tags/${id}`, input),
  deleteTag: (id: number) => del(`/tags/${id}`),

  listMedia: () => get<Media[]>("/media"),
  uploadMedia: (file: File, altText: string) => {
    const form = new FormData();
    form.append("file", file);
    form.append("altText", altText);
    return post<Media>("/media", form);
  },
  patchMedia: (id: number, altText: string) => patch<Media>(`/media/${id}`, { altText }),
  deleteMedia: (id: number) => del(`/media/${id}`),
  mediaUsage: (id: number) => get<MediaUsage>(`/media/${id}/usage`),
  mediaStorage: () => get<MediaStorage>("/media/storage"),

  getSite: () => get<SiteSettings>("/site"),
  saveSite: (input: SiteSettingsInput) => put<SiteSettings>("/site", input),
  buildSite: () => post<void>("/site/build"),
  /** Newest first. */
  listBuilds: (limit = 5) => get<Build[]>(`/site/builds?limit=${limit}`),

  /**
   * Newest first, SUBMISSIONS_PAGE_SIZE at a time; `before` is the last id received.
   * `handled`: only 対応済み (true) or only 未対応 (false) messages; all when left out.
   */
  listSubmissions: (handled?: boolean, before?: number) => {
    const params = new URLSearchParams();
    if (handled !== undefined) params.set("handled", String(handled));
    if (before !== undefined) params.set("before", String(before));
    const q = params.toString();
    return get<Submission[]>(`/forms/submissions${q ? `?${q}` : ""}`);
  },
  setSubmissionHandled: (id: number, handled: boolean) =>
    patch<Submission>(`/forms/submissions/${id}`, { handled }),
  deleteSubmission: (id: number) => del(`/forms/submissions/${id}`),
};

/** Page size of GET /api/forms/submissions. */
export const SUBMISSIONS_PAGE_SIZE = 100;

/** URL the admin uses to display a media file (requires login). */
export const mediaFileUrl = (mediaId: number) => `/api/media/${mediaId}/file`;
