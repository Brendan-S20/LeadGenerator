import type { ReactNode } from "react";
import {
  ACCOUNT_SIGN_IN_BUTTON,
  ACCOUNT_SIGN_IN_INTRO,
  ACCOUNT_SIGN_IN_LABEL,
  accountLinkReplyLine,
} from "@/app/_lib/accounts/copy";

/**
 * Signed-out /account (issue #85): the heading, the way back in, and after a
 * request the one reply every address gets. `error` is the page's existing
 * error line, unchanged.
 */
export function SignedOutView({
  linkSent,
  error,
  action,
}: {
  linkSent: boolean;
  error: ReactNode;
  action: (formData: FormData) => Promise<void>;
}) {
  return (
    <>
      <p className="np-eyebrow">CustomerReady</p>
      <h1 className="np-h1">Not signed in</h1>
      <p className="np-body">{ACCOUNT_SIGN_IN_INTRO}</p>
      {error}
      {linkSent ? (
        <p className="np-body link-sent" aria-live="polite">
          {accountLinkReplyLine()}
        </p>
      ) : null}
      <form className="sign-in-form np-card" action={action}>
        <div className="np-field">
          <label htmlFor="email">{ACCOUNT_SIGN_IN_LABEL}</label>
          <input id="email" name="email" type="email" autoComplete="email" required placeholder="you@yourbusiness.com" className="np-input" />
        </div>
        <button type="submit" className="np-btn np-btn-primary np-btn-block">
          {ACCOUNT_SIGN_IN_BUTTON}
        </button>
      </form>
    </>
  );
}

export const SIGN_IN_CSS = `
.link-sent{margin:16px 0 0;padding:12px 14px;border:1.5px solid var(--np-accent);border-radius:var(--np-radius-m);background:var(--np-surface-alt)}
.sign-in-form{margin-top:20px}
`;
