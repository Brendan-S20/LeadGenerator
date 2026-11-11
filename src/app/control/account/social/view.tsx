import type { ReactElement } from "react";
import {
  FACEBOOK_BUSINESS_INTEGRATIONS_URL,
  SOCIAL_BACK,
  SOCIAL_BUTTON,
  SOCIAL_CHOOSE_BUTTON,
  SOCIAL_CHOOSE_HEADING,
  SOCIAL_CHOOSE_IG_LINE,
  SOCIAL_CHOOSE_INTRO,
  SOCIAL_CHOOSE_NO_IG_LINE,
  SOCIAL_DISCONNECT_BUTTON,
  SOCIAL_DISCONNECT_NOTE,
  SOCIAL_FACEBOOK_LABEL,
  SOCIAL_HEADING,
  SOCIAL_INSTAGRAM_LABEL,
  SOCIAL_INSTAGRAM_NONE_LINE,
  SOCIAL_INTRO,
  SOCIAL_MESSAGES,
  SOCIAL_POSTS_LINK,
  SOCIAL_SETTINGS_LINK,
  SOCIAL_STATUS_LABEL,
  SOCIAL_STATUS_LINE,
  SOCIAL_UNAVAILABLE_LINE,
} from "@/app/_lib/social/copy";
import type { OwnerSocialView } from "@/app/_lib/social/views";
import { ACCOUNT_CSS } from "../view";

type Action = (formData: FormData) => void | Promise<void>;

/** The line for `?social=`, from fixed copy only. */
export function socialMessage(value: string | undefined): (typeof SOCIAL_MESSAGES)[string] | undefined {
  return value && Object.prototype.hasOwnProperty.call(SOCIAL_MESSAGES, value) ? SOCIAL_MESSAGES[value] : undefined;
}

export const SOCIAL_CSS = `
.social-own{margin:24px 0}
.social-own .np-h2{margin:0 0 8px}
.social-note{margin:0 0 12px;font-size:14px;color:var(--np-ink-muted)}
.social-msg{margin:0 0 14px;padding:10px 12px;border-radius:var(--np-radius-s);border:1px solid var(--np-line)}
.social-msg p{margin:0}
.social-msg-ok{border-color:var(--np-accent)}
.social-msg-error{border-color:var(--np-danger)}
.social-status{margin:14px 0 6px;font-weight:800}
.social-accounts{display:grid;gap:10px;margin:0 0 14px;padding:0;list-style:none}
.social-account{display:grid;gap:2px;padding:12px 14px;border:1px solid var(--np-line);border-radius:var(--np-radius-s)}
.social-account-label{font-size:13px;color:var(--np-ink-muted)}
.social-account-name{font-weight:800;overflow-wrap:anywhere}
.social-choices{display:grid;gap:10px;margin:0 0 14px;padding:0;list-style:none}
.social-choice{display:flex;flex-wrap:wrap;gap:10px;align-items:center;justify-content:space-between;padding:12px 14px;border:1px solid var(--np-line);border-radius:var(--np-radius-s)}
.social-choice form{margin:0}
.social-actions{display:flex;flex-wrap:wrap;gap:12px;align-items:center;margin:12px 0 0}
.social-actions form{margin:0}
.social-own button,.social-own .np-btn{min-height:44px}
.social-links{margin:12px 0 0}
.social-links a{min-height:44px;display:inline-flex;align-items:center}
@media (max-width:640px){
  .social-actions{flex-direction:column;align-items:stretch}
  .social-actions .np-btn{text-align:center}
}
`;

/**
 * /account/social (issue #179): the connected Facebook Page and Instagram
 * account, the connect, reconnect and disconnect controls, and the Page
 * chooser when the owner manages more than one. Renders names and a status
 * word; never a token or an id.
 */
export function SocialAccountsView({
  view,
  connectAction,
  chooseAction,
  disconnectAction,
  message,
}: {
  view: OwnerSocialView;
  connectAction: Action;
  chooseAction: Action;
  disconnectAction: Action;
  message?: ReturnType<typeof socialMessage>;
}): ReactElement {
  return (
    <main className="account np-container-narrow">
      <style>{ACCOUNT_CSS}</style>
      <style>{SOCIAL_CSS}</style>
      <header>
        <a href="/account" className="np-eyebrow">
          CustomerReady
        </a>
        <h1 className="np-h1">{SOCIAL_HEADING}</h1>
      </header>
      <section className="social-own np-card" id="social" aria-labelledby="social-h">
        <h2 className="np-h2" id="social-h">
          {SOCIAL_FACEBOOK_LABEL} and {SOCIAL_INSTAGRAM_LABEL}
        </h2>
        {message ? (
          <div className={`social-msg social-msg-${message.tone}`} role={message.tone === "error" ? "alert" : "status"}>
            <p>{message.line}</p>
          </div>
        ) : null}
        <p className="np-body">{SOCIAL_INTRO}</p>
        {view.kind !== "ready" ? <p className="social-note">{SOCIAL_UNAVAILABLE_LINE}</p> : <Body view={view} connectAction={connectAction} chooseAction={chooseAction} disconnectAction={disconnectAction} />}
      </section>
      <p className="social-links">
        {view.kind === "ready" ? (
          <>
            <a href="/account/social/posts" className="np-btn np-btn-primary" data-social-posts-link="">
              {SOCIAL_POSTS_LINK}
            </a>{" "}
          </>
        ) : null}
        <a href="/account" className="np-btn np-btn-ghost">
          {SOCIAL_BACK}
        </a>
      </p>
    </main>
  );
}

function Body({ view, connectAction, chooseAction, disconnectAction }: { view: Extract<OwnerSocialView, { kind: "ready" }>; connectAction: Action; chooseAction: Action; disconnectAction: Action }) {
  const showChooser = view.choices.length > 0 && view.status !== "connected";
  // While a list of Pages waits, the only forward step is picking one.
  const button = showChooser ? null : SOCIAL_BUTTON[view.status];
  return (
    <>
      <p className="social-status" role="status" data-social-status={view.status}>
        {SOCIAL_STATUS_LABEL[view.status]}
      </p>
      <p className="social-note">{SOCIAL_STATUS_LINE[view.status]}</p>
      {view.facebook ? (
        <ul className="social-accounts">
          <li className="social-account" data-social-account="facebook">
            <span className="social-account-label">{SOCIAL_FACEBOOK_LABEL}</span>
            <span className="social-account-name">{view.facebook.name}</span>
          </li>
          <li className="social-account" data-social-account="instagram">
            <span className="social-account-label">{SOCIAL_INSTAGRAM_LABEL}</span>
            {view.instagram ? <span className="social-account-name">@{view.instagram.username}</span> : <span className="social-note">{SOCIAL_INSTAGRAM_NONE_LINE}</span>}
          </li>
        </ul>
      ) : null}
      {showChooser ? (
        <>
          <h3 className="np-h3">{SOCIAL_CHOOSE_HEADING}</h3>
          <p className="np-body">{SOCIAL_CHOOSE_INTRO}</p>
          <ul className="social-choices">
            {view.choices.map((c) => (
              <li className="social-choice" key={c.id}>
                <span>
                  <span className="social-account-name">{c.name}</span>
                  <br />
                  <span className="social-note">{c.igUsername ? SOCIAL_CHOOSE_IG_LINE.replace("{username}", c.igUsername) : SOCIAL_CHOOSE_NO_IG_LINE}</span>
                </span>
                <form action={chooseAction}>
                  <input type="hidden" name="choice" value={c.id} />
                  <button type="submit" className="np-btn np-btn-primary" data-social-choose="">
                    {SOCIAL_CHOOSE_BUTTON}
                  </button>
                </form>
              </li>
            ))}
          </ul>
        </>
      ) : null}
      <div className="social-actions">
        {button ? (
          <form action={connectAction}>
            <button type="submit" className="np-btn np-btn-primary" data-social-connect="">
              {button}
            </button>
          </form>
        ) : null}
        {view.status === "connected" || view.status === "reconnect_needed" ? (
          <form action={disconnectAction}>
            <button type="submit" className="np-btn np-btn-ghost" data-social-disconnect="">
              {SOCIAL_DISCONNECT_BUTTON}
            </button>
          </form>
        ) : null}
      </div>
      {view.status === "connected" || view.status === "reconnect_needed" ? (
        <p className="social-note social-links">
          {SOCIAL_DISCONNECT_NOTE}{" "}
          <a href={FACEBOOK_BUSINESS_INTEGRATIONS_URL} target="_blank" rel="noopener noreferrer">
            {SOCIAL_SETTINGS_LINK}
          </a>
        </p>
      ) : null}
    </>
  );
}
