import { PRODUCT_SURFACE_CSS } from "@/app/control/_components/product-surface";
import { OPS_RETURN_PARAM, safeOpsReturnPath } from "@/app/_lib/ops/return-path";
import { OPS_CSS } from "../_components/ops-surface";

/**
 * The sign-in form at `/ops/enter`, as one complete HTML document.
 *
 * A string from a route handler rather than a page, because every page under
 * `/control/ops` sits inside the ops layout and the layout's first act is to
 * 404 anyone without a session, which is everyone who needs this form. The
 * same product surface and ops stylesheet the gated pages draw from are
 * inlined here, so it looks like the rest of the back house.
 *
 * Plain HTML POST, no client JavaScript. The form posts the passphrase in the
 * request body to the same path; nothing about sign-in ever rides in a URL.
 *
 * The page is identical whether or not `OPS_TOKEN` is configured, and the
 * failure line is identical for every failure reason (gate.ts property 2).
 */

/** The password field. The name predates ADR-0029 and is kept so a cached form still posts. */
export const PASSPHRASE_FIELD = "passphrase";

/**
 * The operator's email, ADR-0029 Deploy A. Filled in, sign-in is email plus
 * that operator's own password (write-capable). Left blank, the password field
 * is the shared `OPS_TOKEN` key (read-only), until Deploy B removes it.
 */
export const EMAIL_FIELD = "email";

/**
 * The operator display name, ADR-0022 decision 3. No longer on the form:
 * ADR-0029 makes email the sign-in key. The route still honors a posted value
 * until Deploy B deletes display-name sign-in, so an operator who has not run
 * `set-email` yet is not locked out by a cached page.
 */
export const OPERATOR_FIELD = "operator";

export const SIGN_IN_FAILED_LINE = "That sign-in did not work.";

/**
 * Fixed wait before any failed sign-in answers, the same for every failure
 * reason, including "no token configured" and the failure cap. `OPS_TOKEN` is
 * a passphrase Brendan remembers, not a generated secret, so its length alone
 * is not the guessing bound. The bound is this delay, which slows a guesser
 * working one request at a time, together with INV-28 clause 4's cap of 100
 * passphrase comparisons in any rolling 24 hours for the whole deployment
 * (`gate-state.ts`): each attempt reserves a counter row before its body is
 * read and is compared only if a recount stays within the cap, which holds
 * however many requests run at once.
 */
export const SIGN_IN_FAILURE_DELAY_MS = 400;

/** The form is an email and a password (at most 254 and 128 characters,
 * urlencoded); a body larger than this is not it. */
export const SIGN_IN_MAX_BODY_BYTES = 4096;

/** The field that carries the page to return to after sign-in (issue #195). */
export const RETURN_FIELD = OPS_RETURN_PARAM;

/**
 * The form. `returnPath`, when it is a safe `/ops` path, rides in a hidden
 * field so a successful POST lands back on the page the operator asked for
 * (issue #195). It is re-checked here, so an unsafe value never reaches the
 * page, and escaped, though a safe path holds no character that needs it.
 */
export function renderSignInForm(opts: { failed: boolean; returnPath?: string | null }): string {
  const failure = opts.failed ? `\n<p class="np-error ops-enter-error" role="alert">${SIGN_IN_FAILED_LINE}</p>` : "";
  const safe = safeOpsReturnPath(opts.returnPath ?? null);
  const carried = safe === null ? "" : `\n<input type="hidden" name="${RETURN_FIELD}" value="${escapeAttribute(safe)}">`;
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<meta name="referrer" content="no-referrer">
<title>CustomerReady back house</title>
<style>${PRODUCT_SURFACE_CSS}${OPS_CSS}</style>
</head><body><div class="np"><main class="ops ops-enter">
<div class="ops-head"><h1>Back house</h1></div>
<p class="ops-note">Sign in with your operator email and password. The session lasts 12 hours. To use the shared read-only key, leave the email blank and type the key as the password.</p>${failure}
<form method="post" action="/ops/enter">${carried}
<div class="np-field"><label for="${EMAIL_FIELD}">Email</label>
<input class="np-input" id="${EMAIL_FIELD}" name="${EMAIL_FIELD}" type="email" autocomplete="username" autocapitalize="off" spellcheck="false" maxlength="254" autofocus></div>
<div class="np-field"><label for="${PASSPHRASE_FIELD}">Password</label>
<input class="np-input" id="${PASSPHRASE_FIELD}" name="${PASSPHRASE_FIELD}" type="password" autocomplete="current-password" autocapitalize="off" spellcheck="false" required></div>
<button type="submit" class="np-btn np-btn-primary np-btn-block">Sign in</button>
</form>
</main></div></body></html>`;
}

function escapeAttribute(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
