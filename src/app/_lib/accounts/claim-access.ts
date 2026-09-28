import { loadProspect, type ProspectRecord } from "@/app/_lib/sites/store";
import { PREVIEW_QUERY_PARAM, PreviewTokenInput, verifyPreviewToken, type PreviewEnv } from "@/app/_lib/preview-token";

/**
 * The claim gate. Security review 2026-09-28, H1.
 *
 * `/claim/<slug>` shows a prospect's name, address, phone and description,
 * and its form starts a sign-in for that slug. Ungated it was an oracle for
 * walking business names (the same one ADR-0008 closed on the preview hosts)
 * and a way to aim sign-in mail at any prospect. So the claim page and its
 * server action admit exactly who the preview admits: the holder of that
 * slug's share token, verified the same way (`verifyPreviewToken`: slug
 * bound, expiring, constant time, fails closed with no secret).
 *
 * One refusal for every reason. An unknown slug, a missing token, a bad,
 * expired or other-slug token, and a malformed slug all answer
 * `{ ok: false }` with nothing else, and the page turns that into the same
 * 404 (ADR-0008 decision 1). The prospect is read only after the token
 * verifies, so an unknown slug and a known one cost the same on refusal.
 */

export type ClaimAccess = { ok: true; prospect: ProspectRecord } | { ok: false };

export async function checkClaimAccess(
  slug: string,
  token: string | null | undefined,
  opts: { now?: Date; env?: PreviewEnv; load?: (slug: string) => Promise<ProspectRecord | null> } = {},
): Promise<ClaimAccess> {
  if (typeof token !== "string" || token === "") return { ok: false };
  const verdict = await verifyPreviewToken(slug, token, { ...(opts.now ? { now: opts.now } : {}), ...(opts.env ? { env: opts.env } : {}) });
  if (!verdict.ok) return { ok: false };
  const prospect = await (opts.load ?? loadProspect)(slug);
  if (!prospect) return { ok: false };
  return { ok: true, prospect };
}

/** `/claim/<slug>?k=<token>` plus any extra query, the one way a claim path is built. */
export function claimPath(slug: string, token: string, extra: Readonly<Record<string, string>> = {}): string {
  const q = new URLSearchParams({ [PREVIEW_QUERY_PARAM]: token, ...extra });
  return `/claim/${encodeURIComponent(slug)}?${q.toString()}`;
}

/**
 * For the preview serve path (the tenant site route, which reads the preview
 * cookie the middleware already verified): rewrites the owner block's two
 * claim links in a rendered preview document so they carry the share token,
 * `href="<control>/claim/<slug>"` to `href="<control>/claim/<slug>?k=<token>"`
 * and the `#report` twin to `...?k=<token>#report`. Without it the preview's
 * "Claim This Site" lands on the claim gate's 404.
 *
 * The rendered HTML is stored (generate-on-request), so the token cannot be
 * baked in at render time; it is the visitor's own cookie, added per request.
 * Returns the document unchanged for a token that is not url safe, so nothing
 * but `[A-Za-z0-9_.-]` is ever written into an attribute. Only the exact
 * claim hrefs for this slug are touched.
 */
export function withClaimToken(html: string, slug: string, token: string | null | undefined): string {
  if (typeof token !== "string" || !PreviewTokenInput.safeParse(token).success) return html;
  const escapedSlug = encodeURIComponent(slug).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = new RegExp(`href="(https?://[a-z0-9.:-]+/claim/${escapedSlug})(#report)?"`, "g");
  return html.replace(pattern, (_m, base: string, fragment: string | undefined) => `href="${base}?${PREVIEW_QUERY_PARAM}=${token}${fragment ?? ""}"`);
}
