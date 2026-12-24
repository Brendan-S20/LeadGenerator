import type { ReactElement } from "react";
import {
  AUTO_APPROVED,
  BLOG_LINK,
  BUTTON_APPROVE,
  BUTTON_RETRY,
  BUTTON_SAVE,
  BUTTON_SCHEDULE,
  BUTTON_SKIP,
  CHANNEL_LABEL,
  COMPOSER_HEADING,
  COMPOSER_INTRO,
  COMPOSER_MESSAGES,
  CONNECT_LINK,
  CONSENT_BUTTON_OFF,
  CONSENT_BUTTON_ON,
  CONSENT_CHECKBOX,
  CONSENT_HEADING,
  CONSENT_ON_LINE,
  DRAFTS_EMPTY,
  DRAFTS_HEADING,
  HISTORY_EMPTY,
  HISTORY_HEADING,
  INSTAGRAM_PHOTO_LINE,
  MODE_HEADING,
  MODE_HELP,
  MODE_LABEL,
  MODE_LAST_CHANGED,
  MODE_NEEDS_CONSENT,
  MODE_SAVE,
  NO_CHANNELS_LINE,
  PHOTO_LABEL,
  PHOTO_NONE,
  POST_FAILURE_LINES,
  POST_VIOLATION_LINES,
  POSTS_CONSENT_WORDING,
  QUEUED_HEADING,
  RETRYABLE_FAILURES,
  SCHEDULE_HELP,
  SCHEDULE_LABEL,
  SCHEDULED_FOR,
  SOURCE_LABEL,
  STATUS_LABEL,
  TEXT_LABEL,
  VIEW_POST,
} from "@/app/_lib/social/post-copy";
import type { ComposerPostView, ComposerView } from "@/app/_lib/social/posts";
import { SOCIAL_BACK, SOCIAL_UNAVAILABLE_LINE } from "@/app/_lib/social/copy";
import { isPostViolation, type PostViolation } from "@/lib/social/post-rules";
import { POSTING_MODES } from "@/lib/social/posting-mode";
import { instantLabel } from "@/lib/social/zoned-time";
import { ACCOUNT_CSS } from "../../view";
import { SOCIAL_CSS } from "../view";

type Action = (formData: FormData) => void | Promise<void>;

export interface ComposerPhoto {
  readonly mediaId: string;
  readonly alt: string;
}

export interface ComposerActions {
  readonly post: Action;
  readonly mode: Action;
  readonly allow: Action;
  readonly stop: Action;
}

/** The line for `?posts=`, from fixed copy only, with the reasons from `?why=` when they are known codes. */
export function composerMessage(code: string | undefined, why: string | undefined): { tone: "ok" | "error"; line: string; reasons: PostViolation[] } | undefined {
  if (!code || !Object.prototype.hasOwnProperty.call(COMPOSER_MESSAGES, code)) return undefined;
  const m = COMPOSER_MESSAGES[code]!;
  return { ...m, reasons: (why ?? "").split(",").filter(isPostViolation).slice(0, 11) };
}

export const COMPOSER_CSS = `
.cmp-card{margin:20px 0}
.cmp-card .np-h2{margin:0 0 8px}
.cmp-wording{margin:0 0 12px;padding:12px 14px;border-left:3px solid var(--np-line);background:var(--np-surface-alt);font-size:15px}
.cmp-check{display:flex;gap:10px;align-items:flex-start;margin:0 0 12px}
.cmp-check input{width:22px;height:22px;margin:2px 0 0;flex:none}
.cmp-modes{border:0;margin:0 0 12px;padding:0;display:grid;gap:10px}
.cmp-mode{display:grid;grid-template-columns:22px 1fr;gap:4px 10px;padding:12px 14px;border:1.5px solid var(--np-line);border-radius:var(--np-radius-s);cursor:pointer}
.cmp-mode input{width:20px;height:20px;margin:2px 0 0}
.cmp-mode strong{overflow-wrap:anywhere}
.cmp-mode .social-note{grid-column:2;margin:0}
.cmp-mode:has(input:checked){border-color:var(--np-ink)}
.cmp-list{list-style:none;margin:0;padding:0;display:grid;gap:16px}
.cmp-post{padding:14px;border:1px solid var(--np-line);border-radius:var(--np-radius-s);scroll-margin-top:16px}
.cmp-head{display:flex;flex-wrap:wrap;gap:6px 10px;align-items:center;margin:0 0 10px}
.cmp-chan{font-weight:800}
.cmp-tag{font-size:13px;padding:2px 8px;border:1px solid var(--np-line);border-radius:999px;color:var(--np-ink-muted)}
.cmp-tag-failed{border-color:var(--np-danger);color:var(--np-ink)}
.cmp-post textarea.np-input{min-height:150px;resize:vertical;width:100%;box-sizing:border-box;font:inherit;line-height:1.5}
.cmp-post select.np-input{appearance:auto;max-width:100%}
.cmp-link{margin:0 0 10px;font-size:14px;color:var(--np-ink-muted);overflow-wrap:anywhere}
.cmp-why{margin:0 0 12px;padding:10px 12px 10px 30px;border:1px solid var(--np-danger);border-radius:var(--np-radius-s);font-size:14px}
.cmp-why li{margin:2px 0}
.cmp-row{display:flex;flex-wrap:wrap;gap:10px;align-items:flex-end;margin:12px 0 0}
.cmp-row .np-field{margin:0;flex:1 1 220px}
.cmp-row input[type=datetime-local]{min-height:44px;max-width:100%;box-sizing:border-box}
.cmp-post button{min-height:44px}
.cmp-text{white-space:pre-wrap;overflow-wrap:anywhere;margin:0 0 8px}
.cmp-hist{display:grid;gap:4px}
.cmp-hist a{min-height:44px;display:inline-flex;align-items:center}
.cmp-photo-thumb{width:96px;height:96px;object-fit:cover;border-radius:4px;border:1px solid var(--np-line);display:block;margin:0 0 10px}
.vh{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
@media (max-width:640px){
  .cmp-row{flex-direction:column;align-items:stretch}
  .cmp-row .np-field{flex:none}
  .cmp-row .np-btn{width:100%;text-align:center}
}
`;

function when(at: Date, tz: string): string {
  return instantLabel(at, tz);
}

/**
 * /account/social/posts (issue #180): permission to post, the approve or
 * auto-post choice, the drafts waiting for the owner, what is queued, and
 * the post history with links and failures. Ids appear only as form values
 * and anchors; no token, no Meta id.
 */
export function ComposerPage({
  view,
  photos,
  thumb,
  timeZone,
  actions,
  message,
}: {
  view: ComposerView;
  photos: readonly ComposerPhoto[];
  thumb: (mediaId: string) => string;
  timeZone: string;
  actions: ComposerActions;
  message?: ReturnType<typeof composerMessage>;
}): ReactElement {
  return (
    <main className="account np-container-narrow">
      <style>{ACCOUNT_CSS}</style>
      <style>{SOCIAL_CSS}</style>
      <style>{COMPOSER_CSS}</style>
      <header>
        <a href="/account" className="np-eyebrow">
          CustomerReady
        </a>
        <h1 className="np-h1">{COMPOSER_HEADING}</h1>
      </header>
      {message ? (
        <div className={`social-msg social-msg-${message.tone}`} role={message.tone === "error" ? "alert" : "status"}>
          <p>{message.line}</p>
          {message.reasons.length ? (
            <ul>
              {message.reasons.map((r) => (
                <li key={r}>{POST_VIOLATION_LINES[r]}</li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
      <p className="np-body">{COMPOSER_INTRO}</p>
      {view.kind !== "ready" ? <p className="social-note">{SOCIAL_UNAVAILABLE_LINE}</p> : <Ready view={view} photos={photos} thumb={thumb} timeZone={timeZone} actions={actions} />}
      <p className="social-links">
        <a href="/account/social" className="np-btn np-btn-ghost">
          {CONNECT_LINK}
        </a>{" "}
        <a href="/account" className="np-btn np-btn-ghost">
          {SOCIAL_BACK}
        </a>
      </p>
    </main>
  );
}

function Ready({ view, photos, thumb, timeZone, actions }: { view: Extract<ComposerView, { kind: "ready" }>; photos: readonly ComposerPhoto[]; thumb: (id: string) => string; timeZone: string; actions: ComposerActions }) {
  return (
    <>
      <section className="np-card cmp-card" id="consent" aria-labelledby="consent-h">
        <h2 className="np-h2" id="consent-h">
          {CONSENT_HEADING}
        </h2>
        {view.consent ? (
          <>
            <p className="social-status" role="status" data-posts-consent="on">
              {CONSENT_ON_LINE}
            </p>
            <form action={actions.stop}>
              <button type="submit" className="np-btn np-btn-ghost" data-posts-stop="">
                {CONSENT_BUTTON_OFF}
              </button>
            </form>
          </>
        ) : (
          <form action={actions.allow}>
            <p className="cmp-wording">{POSTS_CONSENT_WORDING}</p>
            <label className="cmp-check">
              <input type="checkbox" name="agree" value="yes" />
              <span>{CONSENT_CHECKBOX}</span>
            </label>
            <button type="submit" className="np-btn np-btn-primary" data-posts-allow="">
              {CONSENT_BUTTON_ON}
            </button>
          </form>
        )}
      </section>

      <section className="np-card cmp-card" id="mode" aria-labelledby="mode-h">
        <h2 className="np-h2" id="mode-h">
          {MODE_HEADING}
        </h2>
        <form action={actions.mode}>
          <fieldset className="cmp-modes">
            <legend className="vh">{MODE_HEADING}</legend>
            {POSTING_MODES.map((m) => (
              <label className="cmp-mode" key={m}>
                <input type="radio" name="mode" value={m} defaultChecked={view.mode.mode === m} disabled={m === "auto" && !view.consent && view.mode.mode !== "auto"} data-mode={m} />
                <strong>{MODE_LABEL[m]}</strong>
                <span className="social-note">{MODE_HELP[m]}</span>
              </label>
            ))}
          </fieldset>
          {!view.consent ? <p className="social-note">{MODE_NEEDS_CONSENT}</p> : null}
          {view.mode.changedAt ? <p className="social-note" data-mode-changed="">{MODE_LAST_CHANGED.replace("{date}", when(view.mode.changedAt, timeZone))}</p> : null}
          <button type="submit" className="np-btn np-btn-primary" data-mode-save="">
            {MODE_SAVE}
          </button>
        </form>
      </section>

      <section className="np-card cmp-card" id="drafts" aria-labelledby="drafts-h">
        <h2 className="np-h2" id="drafts-h">
          {DRAFTS_HEADING}
        </h2>
        {view.channels.length === 0 ? <p className="social-note">{NO_CHANNELS_LINE}</p> : null}
        {view.drafts.length === 0 ? (
          <p className="social-note">{DRAFTS_EMPTY}</p>
        ) : (
          <ul className="cmp-list">
            {view.drafts.map((p) => (
              <Draft key={p.id} post={p} photos={photos} thumb={thumb} action={actions.post} approvable={view.approvable} />
            ))}
          </ul>
        )}
        <p className="social-links">
          <a href="/account/blog">{BLOG_LINK}</a>
        </p>
      </section>

      {view.queued.length > 0 ? (
        <section className="np-card cmp-card" id="queued" aria-labelledby="queued-h">
          <h2 className="np-h2" id="queued-h">
            {QUEUED_HEADING}
          </h2>
          <ul className="cmp-list">
            {view.queued.map((p) => (
              <li className="cmp-post" id={`post-${p.id}`} key={p.id} data-post={p.status}>
                <Head post={p} />
                <p className="cmp-text">{p.text}</p>
                <p className="social-note">
                  {p.scheduledFor ? SCHEDULED_FOR.replace("{date}", when(p.scheduledFor, timeZone)) : null}
                  {p.scheduledFor && p.approvalKind === "auto" ? " " : null}
                  {p.approvalKind === "auto" ? AUTO_APPROVED : null}
                </p>
                {p.status === "approved" ? (
                  <form action={actions.post} className="cmp-row">
                    <input type="hidden" name="id" value={p.id} />
                    <button type="submit" name="op" value="skip" className="np-btn np-btn-ghost" data-post-skip="">
                      {BUTTON_SKIP}
                    </button>
                  </form>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section className="np-card cmp-card" id="history" aria-labelledby="history-h">
        <h2 className="np-h2" id="history-h">
          {HISTORY_HEADING}
        </h2>
        {view.history.length === 0 ? (
          <p className="social-note">{HISTORY_EMPTY}</p>
        ) : (
          <ul className="cmp-list">
            {view.history.map((p) => (
              <li className="cmp-post cmp-hist" id={`post-${p.id}`} key={p.id} data-post={p.status}>
                <Head post={p} />
                <p className="cmp-text">{p.text}</p>
                {p.status === "published" ? (
                  <p className="social-note">
                    {p.publishedAt ? when(p.publishedAt, timeZone) : null}
                    {p.externalUrl ? (
                      <>
                        {" "}
                        <a href={p.externalUrl} target="_blank" rel="noopener noreferrer" data-post-link="">
                          {VIEW_POST}
                          <span className="vh"> on {CHANNEL_LABEL[p.channel]}</span>
                        </a>
                      </>
                    ) : null}
                  </p>
                ) : null}
                {p.status === "failed" && p.failure ? (
                  <>
                    <p className="social-note" role="note" data-post-failure={p.failure}>
                      {POST_FAILURE_LINES[p.failure]}
                    </p>
                    {view.approvable && RETRYABLE_FAILURES.includes(p.failure) ? (
                      <form action={actions.post} className="cmp-row">
                        <input type="hidden" name="id" value={p.id} />
                        <button type="submit" name="op" value="retry" className="np-btn np-btn-primary" data-post-retry="">
                          {BUTTON_RETRY}
                        </button>
                      </form>
                    ) : null}
                  </>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}

/**
 * Posting switched off, for an owner whose permission is still live: the
 * turn-off control and nothing else (no posting, no connecting, no drafts).
 */
export function StopPostingPage({ stop, message }: { stop: Action; message?: ReturnType<typeof composerMessage> }): ReactElement {
  return (
    <main className="account np-container-narrow">
      <style>{ACCOUNT_CSS}</style>
      <style>{SOCIAL_CSS}</style>
      <style>{COMPOSER_CSS}</style>
      <header>
        <a href="/account" className="np-eyebrow">
          CustomerReady
        </a>
        <h1 className="np-h1">{COMPOSER_HEADING}</h1>
      </header>
      {message ? (
        <div className={`social-msg social-msg-${message.tone}`} role={message.tone === "error" ? "alert" : "status"}>
          <p>{message.line}</p>
        </div>
      ) : null}
      <section className="np-card cmp-card" id="consent" aria-labelledby="consent-h">
        <h2 className="np-h2" id="consent-h">
          {CONSENT_HEADING}
        </h2>
        <form action={stop}>
          <button type="submit" className="np-btn np-btn-ghost" data-posts-stop="">
            {CONSENT_BUTTON_OFF}
          </button>
        </form>
      </section>
      <p className="social-links">
        <a href="/account" className="np-btn np-btn-ghost">
          {SOCIAL_BACK}
        </a>
      </p>
    </main>
  );
}

function Head({ post }: { post: ComposerPostView }) {
  return (
    <p className="cmp-head">
      <span className="cmp-chan">{CHANNEL_LABEL[post.channel]}</span>
      <span className="cmp-tag">{SOURCE_LABEL[post.source]}</span>
      <span className={`cmp-tag${post.status === "failed" ? " cmp-tag-failed" : ""}`} data-post-status={post.status}>
        {STATUS_LABEL[post.status]}
      </span>
    </p>
  );
}

function Draft({ post, photos, thumb, action, approvable }: { post: ComposerPostView; photos: readonly ComposerPhoto[]; thumb: (id: string) => string; action: Action; approvable: boolean }) {
  const needsPhoto = approvable && post.channel === "instagram" && !post.photoMediaId;
  const blocked = post.violations.length > 0;
  const textId = `text-${post.id}`;
  const photoId = `photo-${post.id}`;
  const atId = `at-${post.id}`;
  return (
    <li className="cmp-post" id={`post-${post.id}`} data-post="drafted" data-channel={post.channel}>
      <Head post={post} />
      <form action={action}>
        <input type="hidden" name="id" value={post.id} />
        <div className="np-field">
          <label htmlFor={textId}>{TEXT_LABEL}</label>
          <textarea id={textId} className="np-input" name="text" defaultValue={post.text} maxLength={10000} />
        </div>
        {post.linkUrl ? <p className="cmp-link">{post.linkUrl}</p> : null}
        <div className="np-field">
          <label htmlFor={photoId}>{PHOTO_LABEL}</label>
          {post.photoMediaId ? <img className="cmp-photo-thumb" src={thumb(post.photoMediaId)} alt="" width={96} height={96} /> : null}
          <select id={photoId} className="np-input" name="photo" defaultValue={post.photoMediaId ?? ""}>
            <option value="">{PHOTO_NONE}</option>
            {photos.map((ph) => (
              <option key={ph.mediaId} value={ph.mediaId}>
                {ph.alt || ph.mediaId.slice(0, 8)}
              </option>
            ))}
          </select>
        </div>
        {needsPhoto ? <p className="social-note" data-post-needs-photo="">{INSTAGRAM_PHOTO_LINE}</p> : null}
        {blocked ? (
          <ul className="cmp-why" data-post-violations={post.violations.join(",")}>
            {post.violations.map((v) => (
              <li key={v}>{POST_VIOLATION_LINES[v]}</li>
            ))}
          </ul>
        ) : null}
        <div className="cmp-row">
          <button type="submit" name="op" value="save" className="np-btn np-btn-ghost" data-post-save="">
            {BUTTON_SAVE}
          </button>
          {approvable ? (
            <button type="submit" name="op" value="approve" className="np-btn np-btn-primary" data-post-approve="">
              {BUTTON_APPROVE}
            </button>
          ) : null}
          <button type="submit" name="op" value="skip" className="np-btn np-btn-ghost" data-post-skip="">
            {BUTTON_SKIP}
          </button>
        </div>
        {approvable ? (
          <div className="cmp-row">
            <div className="np-field">
              <label htmlFor={atId}>{SCHEDULE_LABEL}</label>
              <input id={atId} className="np-input" type="datetime-local" name="at" />
              <span className="social-note">{SCHEDULE_HELP}</span>
            </div>
            <button type="submit" name="op" value="schedule" className="np-btn np-btn-ghost" data-post-schedule="">
              {BUTTON_SCHEDULE}
            </button>
          </div>
        ) : null}
      </form>
    </li>
  );
}
