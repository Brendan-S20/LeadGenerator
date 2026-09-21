/**
 * Builds an absolute origin from the request's own `Host` header rather than
 * a hardcoded production domain, so a magic link mailed from a local dev
 * server points at `http://localhost:3000` and one mailed from production
 * points at the control domain. Same reasoning as `middleware.ts`'s
 * `sameHostUrl`: a link built from the wrong host is the same failure class
 * as a stale tenant mapping.
 */
export function originFromHeaders(h: { get(name: string): string | null }): string {
  const host = h.get("host") ?? "localhost:3000";
  const forwardedProto = h.get("x-forwarded-proto");
  const proto = forwardedProto === "https" || forwardedProto === "http" ? forwardedProto : "https";
  return `${proto}://${host}`;
}
