import { PRODUCT_SURFACE_CSS } from "@/app/control/_components/product-surface";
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

export const PASSPHRASE_FIELD = "passphrase";

/**
 * The optional operator display name. Left blank, sign-in is the shared
 * passphrase (read-only). Filled in with that operator's own passphrase, sign-in
 * is a named operator (write-capable), which is a postgres-mode feature and
 * cleanly refused elsewhere. ADR-0022 decision 3.
 */
export const OPERATOR_FIELD = "operator";

export const SIGN_IN_FAILED_LINE = "That passphrase did not work.";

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

/** The form is one password field; a body larger than this is not it. */
export const SIGN_IN_MAX_BODY_BYTES = 4096;

export function renderSignInForm(opts: { failed: boolean }): string {
  const failure = opts.failed ? `\n<p class="np-error ops-enter-error" role="alert">${SIGN_IN_FAILED_LINE}</p>` : "";
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<meta name="referrer" content="no-referrer">
<title>CustomerReady back house</title>
<style>${PRODUCT_SURFACE_CSS}${OPS_CSS}</style>
</head><body><div class="np"><main class="ops ops-enter">
<div class="ops-head"><h1>Back house</h1></div>
<p class="ops-note">Operator sign in. The session lasts 12 hours. Leave the name blank for read-only access.</p>${failure}
<form method="post" action="/ops/enter">
<div class="np-field"><label for="${OPERATOR_FIELD}">Operator name (optional)</label>
<input class="np-input" id="${OPERATOR_FIELD}" name="${OPERATOR_FIELD}" type="text" autocomplete="username" autocapitalize="off" spellcheck="false"></div>
<div class="np-field"><label for="${PASSPHRASE_FIELD}">Passphrase</label>
<input class="np-input" id="${PASSPHRASE_FIELD}" name="${PASSPHRASE_FIELD}" type="password" autocomplete="current-password" autocapitalize="off" spellcheck="false" required autofocus></div>
<button type="submit" class="np-btn np-btn-primary np-btn-block">Sign in</button>
</form>
</main></div></body></html>`;
}
