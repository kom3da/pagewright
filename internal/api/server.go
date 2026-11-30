// Package api serves the admin JSON API (docs/dev/admin-api.md).
package api

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/netip"
	"strconv"
	"sync/atomic"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"

	"github.com/kom3da/pagewright/internal/body"
	"github.com/kom3da/pagewright/internal/content"
	"github.com/kom3da/pagewright/internal/db"
	"github.com/kom3da/pagewright/internal/jobs"
	"github.com/kom3da/pagewright/internal/mail"
	"github.com/kom3da/pagewright/internal/media"
	"github.com/kom3da/pagewright/internal/routing"
	"github.com/kom3da/pagewright/internal/site"
)

// Jobs schedules background work. Jobs are added in tx so they commit
// together with the change that needs them.
type Jobs interface {
	// EnqueueBuild schedules a full build of a tenant's site.
	EnqueueBuild(ctx context.Context, tx pgx.Tx, tenantID uuid.UUID) error
	// EnqueuePublish publishes a scheduled revision at at.
	EnqueuePublish(ctx context.Context, tx pgx.Tx, tenantID uuid.UUID, contentID, revisionID int64, at time.Time) error
	// EnqueueMail sends a mail. tx may be nil.
	EnqueueMail(ctx context.Context, tx pgx.Tx, m mail.Message) error
	// EnqueueContactNotify tells to that a contact form submission (made
	// in tx) arrived. The job reads the submission when it runs.
	EnqueueContactNotify(ctx context.Context, tx pgx.Tx, args jobs.ContactNotifyArgs) error
	// EnqueuePruneRevisions makes sure the tenant's old revisions are
	// pruned at the next daily run. Duplicates are dropped.
	EnqueuePruneRevisions(ctx context.Context, tenantID uuid.UUID) error
}

// Options configures a Server.
type Options struct {
	DB    *db.DB
	Mail  mail.Sender
	Media media.Store
	// MediaQuotaBytes caps the media storage of each tenant; 0 is unlimited.
	MediaQuotaBytes int64
	Jobs            Jobs   // nil: no builds or scheduled publishing
	BaseURL         string // admin origin, for login links
	PublicBaseURL   string // public origin of sites without their own URL (tenants.public_base_url)
	// TrustedProxies are reverse proxies whose X-Forwarded-For is believed
	// when they are the direct peer.
	TrustedProxies []netip.Prefix
	SecureCookies  bool
	Logger         *slog.Logger
}

// Server is the admin API.
type Server struct {
	Options
	loginByEmail *limiter
	loginByIP    *limiter
	formByIP     *limiter
	formBySite   *limiter
	autoReplyTo  *limiter
	previewByIP  *limiter
	previewFiles *limiter // per address, for a preview link's assets and media
	// privateWarnedAt is when allowByIP last warned (Unix nanoseconds).
	privateWarnedAt atomic.Int64
	inviteBySite    *limiter
	inviteTo        *limiter
}

const (
	sessionCookie = "pw_session"
	// siteHeader carries the site (tenant id) the admin screen shows.
	siteHeader   = "X-Pagewright-Site"
	loginTTL     = 15 * time.Minute
	sessionTTL   = 30 * 24 * time.Hour
	maxJSONBytes = 4 << 20
)

// New returns a Server.
func New(o Options) *Server {
	if o.Logger == nil {
		o.Logger = slog.Default()
	}
	return &Server{
		Options:      o,
		loginByEmail: newLimiter(5, 15*time.Minute),
		loginByIP:    newLimiter(30, 15*time.Minute),
		formByIP:     newLimiter(10, 10*time.Minute),
		formBySite:   newLimiter(200, time.Hour),
		autoReplyTo:  newLimiter(3, 24*time.Hour),
		// A preview page renders the whole site and needs no login.
		previewByIP: newLimiter(60, time.Minute),
		// Each lookup of a preview link's files reads the database; a page
		// loads a few assets and its images.
		previewFiles: newLimiter(600, time.Minute),
		// Invitation mails: per site, and per address across all sites.
		inviteBySite: newLimiter(30, 24*time.Hour),
		inviteTo:     newLimiter(5, 24*time.Hour),
	}
}

// Handler returns the routes under /api/.
func (s *Server) Handler() http.Handler {
	mux := http.NewServeMux()
	mux.Handle("POST /api/auth/login-link", s.public(s.loginLink))
	mux.Handle("POST /api/auth/verify", s.public(s.verify))
	mux.Handle("POST /api/auth/logout", s.authed(s.logout))
	mux.Handle("GET /api/me", s.authed(s.me))
	mux.Handle("POST /api/me/site", s.authed(s.selectSite))
	mux.Handle("GET /api/me/sessions", s.authed(s.listSessions))
	mux.Handle("POST /api/me/sessions/logout-others", s.authed(s.revokeOtherSessions))
	mux.Handle("DELETE /api/me/sessions/{id}", s.authed(s.revokeSession))
	mux.Handle("PATCH /api/me", s.authed(s.patchMe))
	mux.Handle("POST /api/invitations/lookup", s.public(s.lookupInvitation))
	mux.Handle("POST /api/invitations/accept", s.public(s.acceptInvitation))

	mux.Handle("GET /api/members", s.site(s.listMembers))
	mux.Handle("PATCH /api/members/{userId}", s.site(s.patchMember))
	mux.Handle("DELETE /api/members/{userId}", s.site(s.removeMember))
	mux.Handle("GET /api/invitations", s.site(s.listInvitations))
	mux.Handle("POST /api/invitations", s.site(s.createInvitation))
	mux.Handle("POST /api/invitations/{id}/resend", s.site(s.resendInvitation))
	mux.Handle("DELETE /api/invitations/{id}", s.site(s.deleteInvitation))

	mux.Handle("GET /api/contents", s.site(s.listContents))
	mux.Handle("POST /api/contents", s.site(s.createContent))
	mux.Handle("GET /api/contents/counts", s.site(s.countContents))
	mux.Handle("GET /api/contents/{id}", s.site(s.getContent))
	mux.Handle("PUT /api/contents/{id}/draft", s.site(s.saveDraft))
	mux.Handle("PATCH /api/contents/{id}", s.site(s.patchContent))
	mux.Handle("POST /api/contents/{id}/publish", s.site(s.publish))
	mux.Handle("POST /api/contents/{id}/unpublish", s.site(s.unpublish))
	mux.Handle("POST /api/contents/{id}/discard-changes", s.site(s.discardChanges))
	mux.Handle("GET /api/contents/{id}/revisions", s.site(s.listRevisions))
	mux.Handle("GET /api/contents/{id}/revisions/{revisionId}", s.site(s.getRevision))
	mux.Handle("POST /api/contents/{id}/revisions/{revisionId}/restore", s.site(s.restoreRevision))
	mux.Handle("POST /api/contents/{id}/schedule", s.site(s.schedule))
	mux.Handle("DELETE /api/contents/{id}/schedule", s.site(s.unschedule))
	mux.Handle("POST /api/contents/{id}/preview-links", s.site(s.createPreviewLink))
	mux.Handle("GET /api/contents/{id}/preview-links", s.site(s.listPreviewLinks))
	mux.Handle("DELETE /api/preview-links/{id}", s.site(s.deletePreviewLink))
	mux.Handle("GET /api/contents/{id}/preview/{$}", s.adminPreview(s.adminPreviewPage))
	mux.Handle("GET /api/contents/{id}/preview/_assets/{name}", s.adminPreview(s.adminPreviewAsset))
	mux.Handle("GET /api/contents/{id}/preview/media/{key...}", s.adminPreview(s.adminPreviewMedia))
	mux.Handle("DELETE /api/contents/{id}", s.site(s.deleteContent))

	mux.Handle("GET /api/categories", s.site(s.listCategories))
	mux.Handle("POST /api/categories", s.site(s.createCategory))
	mux.Handle("PATCH /api/categories/{id}", s.site(s.patchCategory))
	mux.Handle("DELETE /api/categories/{id}", s.site(s.deleteCategory))
	mux.Handle("GET /api/tags", s.site(s.listTags))
	mux.Handle("POST /api/tags", s.site(s.createTag))
	mux.Handle("PATCH /api/tags/{id}", s.site(s.patchTag))
	mux.Handle("DELETE /api/tags/{id}", s.site(s.deleteTag))

	mux.Handle("GET /api/media", s.site(s.listMedia))
	mux.Handle("POST /api/media", s.site(s.uploadMedia))
	mux.Handle("GET /api/media/{id}/file", s.site(s.mediaFile))
	mux.Handle("GET /api/media/{id}/usage", s.site(s.mediaUsage))
	mux.Handle("GET /api/media/storage", s.site(s.mediaStorage))
	mux.Handle("PATCH /api/media/{id}", s.site(s.patchMedia))
	mux.Handle("DELETE /api/media/{id}", s.site(s.deleteMedia))

	mux.Handle("POST /api/site/build", s.site(s.buildSite))
	mux.Handle("GET /api/site", s.site(s.getSite))
	mux.Handle("GET /api/site/builds", s.site(s.listBuilds))
	mux.Handle("PUT /api/site", s.site(s.putSite))
	mux.Handle("GET /api/forms/submissions", s.site(s.listSubmissions))
	mux.Handle("PATCH /api/forms/submissions/{id}", s.site(s.patchSubmission))
	mux.Handle("DELETE /api/forms/submissions/{id}", s.site(s.deleteSubmission))

	mux.Handle("/api/", s.public(func(http.ResponseWriter, *http.Request, *session) error {
		return errNotFound
	}))
	return s.recoverer(csrf(mux))
}

// session is the logged-in user of a request.
type session struct {
	tokenHash   []byte
	userID      uuid.UUID
	email       string
	displayName string
	tenantID    uuid.UUID // uuid.Nil until a site is chosen
	role        string    // "admin" or "editor"; empty until a site is chosen
	// touchDue: the session's last recorded use is over an hour old.
	touchDue bool
}

type handler func(w http.ResponseWriter, r *http.Request, sess *session) error

// public serves a handler that needs no login.
func (s *Server) public(h handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		s.finish(w, r, h(w, r, nil))
	})
}

// authed serves a handler that needs a login.
func (s *Server) authed(h handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		sess, err := s.loadSession(r)
		if err != nil {
			s.finish(w, r, err)
			return
		}
		s.recordUse(r, sess)
		s.finish(w, r, h(w, r, sess))
	})
}

// site serves a handler that needs a login and a chosen site. The request
// context carries the tenant, so db.InTenant scopes every query to it.
func (s *Server) site(h handler) http.Handler {
	return s.authed(func(w http.ResponseWriter, r *http.Request, sess *session) error {
		if sess.tenantID == uuid.Nil {
			return &apiError{http.StatusForbidden, "no_site", "サイトを選んでください。"}
		}
		// Ids are per site, so a tab still showing another site (the
		// session switched in another tab) must not act on this site's
		// item with the same id. The admin sends the site it shows.
		if want := r.Header.Get(siteHeader); want != "" && want != sess.tenantID.String() {
			return &apiError{http.StatusConflict, "site_changed", "別の画面で管理するサイトが切り替えられました。画面を読み込み直してから、もう一度お試しください。"}
		}
		return h(w, r.WithContext(db.WithTenant(r.Context(), sess.tenantID)), sess)
	})
}

func (s *Server) loadSession(r *http.Request) (*session, error) {
	c, err := r.Cookie(sessionCookie)
	if err != nil || c.Value == "" {
		return nil, errUnauthenticated
	}
	return s.sessionByHash(r.Context(), hashToken(c.Value))
}

func (s *Server) sessionByHash(ctx context.Context, h []byte) (*session, error) {
	row, err := s.DB.Queries().AuthSession(ctx, h)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, errUnauthenticated
	}
	if err != nil {
		return nil, fmt.Errorf("load session: %w", err)
	}
	return &session{
		tokenHash: h, userID: row.UserID, email: row.Email, displayName: row.DisplayName,
		tenantID: row.TenantID, role: row.Role, touchDue: row.TouchDue,
	}, nil
}

// csrf requires the X-Pagewright header on state-changing requests. A
// cross-site form or simple request cannot set it.
func csrf(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet && r.Method != http.MethodHead && r.Header.Get("X-Pagewright") != "1" {
			writeJSON(w, http.StatusForbidden, errorBody("csrf", "画面を再読み込みしてから、もう一度お試しください。", ""))
			return
		}
		next.ServeHTTP(w, r)
	})
}

func (s *Server) recoverer(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		defer func() {
			if v := recover(); v != nil {
				if v == http.ErrAbortHandler {
					panic(v)
				}
				s.Logger.Error("panic in handler", "method", r.Method, "path", r.URL.Path, "panic", v)
				writeJSON(w, http.StatusInternalServerError, errorBody("internal", "サーバーでエラーが起きました。", ""))
			}
		}()
		w.Header().Set("Cache-Control", "no-store")
		next.ServeHTTP(w, r)
	})
}

// apiError is an error with an HTTP status and a message for the admin UI.
type apiError struct {
	Status  int
	Code    string
	Message string
}

func (e *apiError) Error() string { return e.Code + ": " + e.Message }

var (
	errUnauthenticated = &apiError{http.StatusUnauthorized, "unauthenticated", "ログインしてください。"}
	errNotFound        = &apiError{http.StatusNotFound, "not_found", "見つかりません。"}
	errURLTaken        = &apiError{http.StatusConflict, "conflict", "このURLはすでに使われています。別のURLにしてください。"}
	errConflict        = &apiError{http.StatusConflict, "conflict", "同じ内容のものがすでにあるため、保存できませんでした。画面を読み込み直して確かめてください。"}
)

// uniqueErrors maps a unique constraint (or unique index) to the error it
// means for the admin, with the field it is about. Constraints not listed
// get errConflict, which names no field.
var uniqueErrors = map[string]struct {
	err   *apiError
	field string
}{
	"contents_slug_key":         {errURLTaken, "slug"},
	"routes_tenant_id_path_key": {errURLTaken, "slug"},
	"categories_tenant_id_slug_key": {&apiError{http.StatusConflict, "conflict",
		"このURL（英数字）は、ほかのカテゴリですでに使われています。別のURLにしてください。"}, "slug"},
	"tags_tenant_id_slug_key": {&apiError{http.StatusConflict, "conflict",
		"このURL（英数字）は、ほかのタグですでに使われています。別のURLにしてください。"}, "slug"},
}

func invalid(code, msg string) *apiError {
	return &apiError{http.StatusUnprocessableEntity, code, msg}
}

// finish writes err as a JSON error response, if any.
func (s *Server) finish(w http.ResponseWriter, r *http.Request, err error) {
	if err == nil {
		return
	}
	var ae *apiError
	var be *body.Error
	var se *site.FieldError
	field := ""
	var pe *pgconn.PgError
	switch {
	case errors.As(err, &ae):
	case errors.Is(err, routing.ErrURLTaken):
		ae, field = errURLTaken, "slug"
	case errors.Is(err, routing.ErrReservedPath):
		ae = invalid("reserved_slug", "「posts」「media」「search」「pagefind」はサイトの仕組みで使っているため、いちばん上の固定ページのURLには使えません。")
	case errors.Is(err, content.ErrParentLoop):
		ae = invalid("invalid_parent", "親ページに、このページ自身やその下のページは選べません。")
	case errors.As(err, &be):
		ae = invalid("invalid_body", be.Message)
	case errors.As(err, &se):
		ae, field = invalid("invalid_setting", se.Message), se.Field
	case errors.Is(err, pgx.ErrNoRows):
		ae = errNotFound
	case errors.As(err, &pe) && pe.Code == "23505":
		ae = errConflict
		if u, ok := uniqueErrors[pe.ConstraintName]; ok {
			ae, field = u.err, u.field
		} else {
			s.Logger.Warn("unexpected unique violation", "method", r.Method, "path", r.URL.Path, "constraint", pe.ConstraintName)
		}
	case errors.As(err, &pe) && pe.Code == "23503":
		ae = invalid("invalid_reference", "指定したものが見つかりません。")
	case errors.As(err, &pe) && pe.Code == "23514":
		ae = invalid("invalid_value", "入力された値が正しくありません。")
	default:
		s.Logger.Error("api error", "method", r.Method, "path", r.URL.Path, "err", err)
		ae = &apiError{http.StatusInternalServerError, "internal", "サーバーでエラーが起きました。時間をおいてもう一度お試しください。"}
	}
	if field == "" {
		field = errorFields[ae.Code]
	}
	writeJSON(w, ae.Status, errorBody(ae.Code, ae.Message, field))
}

func errorBody(code, msg, field string) any {
	e := map[string]string{"code": code, "message": msg}
	if field != "" {
		e["field"] = field
	}
	return map[string]any{"error": e}
}

// errorFields names the input field an error code is about, so the admin
// can show the message next to it.
var errorFields = map[string]string{
	"invalid_email":        "email",
	"already_member":       "email",
	"invalid_role":         "role",
	"invalid_display_name": "displayName",
	"invalid_type":         "type",
	"invalid_title":        "title",
	"invalid_body":         "body",
	"invalid_fields":       "fields",
	"invalid_slug":         "slug",
	"reserved_slug":        "slug",
	"invalid_parent":       "parentId",
	"invalid_name":         "name",
	"invalid_publish_at":   "publishAt",
	"invalid_published_at": "publishedAt",
	"invalid_menu":         "menu",
	"invalid_logo":         "logoMediaId",
	"invalid_days":         "days",
	"invalid_handled":      "handled",
	"invalid_front_page":   "frontPageId",
	"invalid_privacy_page": "privacyPageId",
	"alt_required":         "altText",
	"file_required":        "file",
	"unsupported_type":     "file",
	"too_large":            "file",
	"quota_exceeded":       "file",
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

// decode reads a JSON request body into v, rejecting unknown fields.
func decode(w http.ResponseWriter, r *http.Request, v any) error {
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxJSONBytes))
	dec.DisallowUnknownFields()
	if err := dec.Decode(v); err != nil {
		return invalid("invalid_json", "送信された内容を読み取れませんでした。")
	}
	if _, err := dec.Token(); err != io.EOF {
		return invalid("invalid_json", "送信された内容を読み取れませんでした。")
	}
	return nil
}

// decodeOptional is decode for endpoints whose body may be left out.
func decodeOptional(w http.ResponseWriter, r *http.Request, v any) error {
	raw, err := io.ReadAll(http.MaxBytesReader(w, r.Body, maxJSONBytes))
	if err != nil {
		return invalid("invalid_json", "送信された内容を読み取れませんでした。")
	}
	if len(bytes.TrimSpace(raw)) == 0 {
		return nil
	}
	dec := json.NewDecoder(bytes.NewReader(raw))
	dec.DisallowUnknownFields()
	if err := dec.Decode(v); err != nil {
		return invalid("invalid_json", "送信された内容を読み取れませんでした。")
	}
	if _, err := dec.Token(); err != io.EOF {
		return invalid("invalid_json", "送信された内容を読み取れませんでした。")
	}
	return nil
}

// errEditConflict answers a change based on a revision that is no longer
// the latest.
var errEditConflict = &apiError{http.StatusConflict, "edit_conflict", "ほかの人がこの内容を先に保存しました。"}

func pathID(r *http.Request) (int64, error) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil || id <= 0 {
		return 0, errNotFound
	}
	return id, nil
}

// newToken returns a random URL-safe secret.
func newToken() string {
	b := make([]byte, 32)
	if _, err := rand.Read(b); err != nil {
		panic(err) // crypto/rand never fails on supported platforms
	}
	return base64.RawURLEncoding.EncodeToString(b)
}

func hashToken(t string) []byte {
	h := sha256.Sum256([]byte(t))
	return h[:]
}

// sendMail queues m in tx (nil: on its own), or sends it right away when
// no job queue is configured.
func (s *Server) sendMail(ctx context.Context, tx pgx.Tx, m mail.Message) {
	var err error
	if s.Jobs != nil {
		err = s.Jobs.EnqueueMail(ctx, tx, m)
	} else {
		err = s.Mail.Send(ctx, m)
	}
	if err != nil {
		s.Logger.Error("send mail", "subject", m.Subject, "err", err)
	}
}

// enqueueBuild schedules a site build in tx, when a queue is configured.
func (s *Server) enqueueBuild(ctx context.Context, tx pgx.Tx, tenantID uuid.UUID) error {
	if s.Jobs == nil {
		return nil
	}
	if err := s.Jobs.EnqueueBuild(ctx, tx, tenantID); err != nil {
		return fmt.Errorf("enqueue build: %w", err)
	}
	return nil
}
