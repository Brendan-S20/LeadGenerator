import { PRODUCT_SURFACE_CSS } from "@/app/control/_components/product-surface";
import {
  UNSUBSCRIBE_ADDRESS_PARAM,
  UNSUBSCRIBE_PATH,
  UNSUBSCRIBE_TOKEN_PARAM,
} from "@/lib/providers/outbound";

/**
 * The four pages the unsubscribe endpoint can return. Plain server-built HTML
 * because a Route Handler renders no layout; the product surface stylesheet is
 * inlined here so the page carries the control plane's palette anyway.
 *
 * Copy is minimal on purpose (INV-25, 16 CFR 316.5; INV-27's spirit): no
 * marketing, no reason form, no "are you sure", no retention offer, nothing
 * standing between the recipient and the opt-out. None of these pages names
 * the address or says whether it was on any list of ours.
 */

function page(title: string, body: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<meta name="referrer" content="no-referrer">
<title>${title}</title>
<style>${PRODUCT_SURFACE_CSS}</style>
</head>
<body>
<div class="np"><main class="np-section"><div class="np-container-narrow">
${body}
</div></main></div>
</body>
</html>
`;
}

/** Only characters a base64url address or a token can contain get echoed. */
const URL_SAFE = /^[A-Za-z0-9_.-]{1,700}$/;

function echo(value: string | null): string {
  return value !== null && URL_SAFE.test(value) ? value : "";
}

/**
 * The GET page: one line and one button. The two link parameters go back in
 * hidden fields only if they pass the url-safe charset gate, so nothing a
 * visitor typed into the query string is ever echoed into the markup as
 * anything but those characters. GET never decodes or verifies them, so the
 * page is the same whether or not the link is valid: verification, and any
 * hint about it, happens on POST only.
 */
export function confirmPage(params: URLSearchParams): string {
  return page(
    "Unsubscribe",
    `<h1 class="np-h1">Unsubscribe from CustomerReady email</h1>
<form method="post" action="${UNSUBSCRIBE_PATH}" style="margin-top:24px">
<input type="hidden" name="${UNSUBSCRIBE_ADDRESS_PARAM}" value="${echo(params.get(UNSUBSCRIBE_ADDRESS_PARAM))}">
<input type="hidden" name="${UNSUBSCRIBE_TOKEN_PARAM}" value="${echo(params.get(UNSUBSCRIBE_TOKEN_PARAM))}">
<button type="submit" class="np-btn np-btn-primary">Unsubscribe</button>
</form>`,
  );
}

export function donePage(): string {
  return page(
    "Unsubscribed",
    `<h1 class="np-h1">You are unsubscribed.</h1>
<p class="np-lead" style="margin-top:12px">CustomerReady will not email this address again.</p>`,
  );
}

/** Invalid, tampered, missing or unverifiable token. Says nothing about any
 * address, and offers the reply path INV-25 keeps open. */
export function invalidPage(): string {
  return page(
    "Unsubscribe",
    `<h1 class="np-h1">This link did not work.</h1>
<p class="np-lead" style="margin-top:12px">Reply to the email you received and ask to be removed.</p>`,
  );
}

/** The store could not record the request. Never phrased as success. */
export function failedPage(): string {
  return page(
    "Unsubscribe",
    `<h1 class="np-h1">Nothing was recorded.</h1>
<p class="np-lead" style="margin-top:12px">Something went wrong on our side. Try the link again, or reply to the email you received and ask to be removed.</p>`,
  );
}
