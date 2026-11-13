import type { ReactElement } from "react";
import { BLOG_TITLE_MAX, BLOG_BODY_MAX, type BlogPost } from "@/lib/providers/db/blog-posts";
import { dayLabel } from "@/lib/social/draft-text";
import {
  BLOG_EDIT_HEADING,
  BLOG_EMPTY,
  BLOG_FIELD_BODY,
  BLOG_FIELD_BODY_HELP,
  BLOG_FIELD_DATE,
  BLOG_FIELD_PHOTO,
  BLOG_FIELD_TITLE,
  BLOG_HEADING,
  BLOG_INTRO,
  BLOG_LIVE_FROM,
  BLOG_MESSAGES,
  BLOG_NEW_HEADING,
  BLOG_REMOVE,
  BLOG_SAVE,
  BLOG_VIEW,
  PHOTO_NONE,
} from "@/app/_lib/social/post-copy";
import { SOCIAL_BACK, SOCIAL_UNAVAILABLE_LINE } from "@/app/_lib/social/copy";
import { ACCOUNT_CSS } from "../view";
import { SOCIAL_CSS } from "../social/view";
import { COMPOSER_CSS, type ComposerPhoto } from "../social/posts/view";

type Action = (formData: FormData) => void | Promise<void>;

export function blogMessage(code: string | undefined): (typeof BLOG_MESSAGES)[string] | undefined {
  return code && Object.prototype.hasOwnProperty.call(BLOG_MESSAGES, code) ? BLOG_MESSAGES[code] : undefined;
}

export type BlogEditorView = { readonly kind: "unavailable" } | { readonly kind: "ready"; readonly posts: readonly BlogPost[]; readonly editing: BlogPost | null; readonly today: string };

const BLOG_EDITOR_CSS = `
.blog-ed textarea.np-input{min-height:240px}
.blog-ed input[type=date]{min-height:44px;max-width:100%;box-sizing:border-box}
.blog-list{list-style:none;margin:0;padding:0;display:grid;gap:10px}
.blog-row{display:flex;flex-wrap:wrap;gap:8px 14px;align-items:center;justify-content:space-between;padding:12px 14px;border:1px solid var(--np-line);border-radius:var(--np-radius-s)}
.blog-row strong{overflow-wrap:anywhere}
.blog-row form{margin:0}
.blog-row a,.blog-row button{min-height:44px;display:inline-flex;align-items:center}
`;

/** /account/blog (issue #180): the owner's posts and the editor for one. */
export function BlogEditorPage({ view, photos, saveAction, removeAction, message }: { view: BlogEditorView; photos: readonly ComposerPhoto[]; saveAction: Action; removeAction: Action; message?: ReturnType<typeof blogMessage> }): ReactElement {
  const editing = view.kind === "ready" ? view.editing : null;
  return (
    <main className="account np-container-narrow">
      <style>{ACCOUNT_CSS}</style>
      <style>{SOCIAL_CSS}</style>
      <style>{COMPOSER_CSS}</style>
      <style>{BLOG_EDITOR_CSS}</style>
      <header>
        <a href="/account" className="np-eyebrow">
          CustomerReady
        </a>
        <h1 className="np-h1">{BLOG_HEADING}</h1>
      </header>
      {message ? (
        <div className={`social-msg social-msg-${message.tone}`} role={message.tone === "error" ? "alert" : "status"}>
          <p>{message.line}</p>
        </div>
      ) : null}
      <p className="np-body">{BLOG_INTRO}</p>
      {view.kind !== "ready" ? (
        <p className="social-note">{SOCIAL_UNAVAILABLE_LINE}</p>
      ) : (
        <>
          <section className="np-card cmp-card blog-ed" aria-labelledby="blog-form-h">
            <h2 className="np-h2" id="blog-form-h">
              {editing ? BLOG_EDIT_HEADING : BLOG_NEW_HEADING}
            </h2>
            <form action={saveAction}>
              {editing ? <input type="hidden" name="id" value={editing.id} /> : null}
              <div className="np-field">
                <label htmlFor="blog-title">{BLOG_FIELD_TITLE}</label>
                <input id="blog-title" className="np-input" name="title" maxLength={BLOG_TITLE_MAX} defaultValue={editing?.title ?? ""} required />
              </div>
              <div className="np-field">
                <label htmlFor="blog-body">{BLOG_FIELD_BODY}</label>
                <textarea id="blog-body" className="np-input" name="body" maxLength={BLOG_BODY_MAX} defaultValue={editing?.body ?? ""} aria-describedby="blog-body-help" required />
                <span className="social-note" id="blog-body-help">
                  {BLOG_FIELD_BODY_HELP}
                </span>
              </div>
              <div className="cmp-row">
                <div className="np-field">
                  <label htmlFor="blog-photo">{BLOG_FIELD_PHOTO}</label>
                  <select id="blog-photo" className="np-input" name="photo" defaultValue={editing?.photoMediaId ?? ""}>
                    <option value="">{PHOTO_NONE}</option>
                    {photos.map((ph) => (
                      <option key={ph.mediaId} value={ph.mediaId}>
                        {ph.alt || ph.mediaId.slice(0, 8)}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="np-field">
                  <label htmlFor="blog-date">{BLOG_FIELD_DATE}</label>
                  <input id="blog-date" className="np-input" type="date" name="publishOn" defaultValue={editing?.publishOn ?? view.today} required />
                </div>
              </div>
              <div className="cmp-row">
                <button type="submit" className="np-btn np-btn-primary" data-blog-save="">
                  {BLOG_SAVE}
                </button>
              </div>
            </form>
          </section>
          <section className="np-card cmp-card" aria-labelledby="blog-list-h">
            <h2 className="np-h2" id="blog-list-h">
              {BLOG_HEADING}
            </h2>
            {view.posts.length === 0 ? (
              <p className="social-note">{BLOG_EMPTY}</p>
            ) : (
              <ul className="blog-list">
                {view.posts.map((p) => (
                  <li className="blog-row" key={p.id} data-blog-post={p.slug}>
                    <span>
                      <strong>{p.title}</strong>
                      <br />
                      <span className="social-note">{BLOG_LIVE_FROM.replace("{date}", `${dayLabel(p.publishOn)}, ${p.publishOn.slice(0, 4)}`)}</span>
                    </span>
                    <span className="social-actions">
                      <a href={`/account/blog?edit=${p.id}`}>
                        {BLOG_VIEW}
                        <span className="vh">: {p.title}</span>
                      </a>
                      <form action={removeAction}>
                        <input type="hidden" name="id" value={p.id} />
                        <button type="submit" className="np-btn np-btn-ghost">
                          {BLOG_REMOVE}
                        </button>
                      </form>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}
      <p className="social-links">
        <a href="/account/social/posts" className="np-btn np-btn-ghost">
          Social posts
        </a>{" "}
        <a href="/account" className="np-btn np-btn-ghost">
          {SOCIAL_BACK}
        </a>
      </p>
    </main>
  );
}
