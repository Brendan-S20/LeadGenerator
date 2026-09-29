/**
 * The absolute origin a link mailed to a customer (a magic link, a receipt's
 * site link, a portal return URL) is built against.
 *
 * The request's own `Host` header is attacker controlled. A link built from
 * whatever it says would let anyone who can make this app send a customer an
 * email (the claim form does exactly that) choose the host the customer's
 * sign-in link points at, and collect the credential. Security review
 * 2026-09-28, L7. So:
 *
 *   - In production (`VERCEL_ENV=production`) the header is not read at all:
 *     every link is `https://<CONTROL_DOMAIN>`.
 *   - Elsewhere the header is used only when its hostname is exactly one of
 *     the control hosts this deployment answers for: `CONTROL_DOMAIN`,
 *     `localhost` or `127.0.0.1` (dev, optional numeric port), or this
 *     deployment's own Vercel addresses as Vercel reports them (`VERCEL_URL`,
 *     `VERCEL_BRANCH_URL`, `VERCEL_PROJECT_PRODUCTION_URL`). Not a suffix
 *     match: `evil.vercel.app` is not ours.
 *   - A header carrying userinfo (`@`), a path, a query, whitespace, or
 *     anything else outside that exact set falls back to
 *     `https://<CONTROL_DOMAIN>`, never to the header.
 *
 * The scheme is https except on localhost, where `x-forwarded-proto: http`
 * (what `next dev` sends) is honored so a dev link opens.
 */

export type OriginEnv = Readonly<Record<string, string | undefined>>;

/**
 * The product's control host when `CONTROL_DOMAIN` is unset or malformed: the
 * bare domain, not an `app.` subdomain (Brendan, 2026-09-29, docs/12). A
 * missing env var must never point a mailed link at a host we do not serve.
 */
export const DEFAULT_CONTROL_DOMAIN = "customerready.app";

/** `host` or `host:port`, lowercase letters, digits, dots and hyphens only. */
const HOST_HEADER = /^([a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?)(?::([0-9]{1,5}))?$/;

const LOOPBACK = new Set(["localhost", "127.0.0.1"]);

export function controlDomainOf(env: OriginEnv = process.env): string {
  const raw = env.CONTROL_DOMAIN?.trim().toLowerCase();
  return raw && HOST_HEADER.test(raw) && !raw.includes(":") ? raw : DEFAULT_CONTROL_DOMAIN;
}

/** The exact hostnames (no port) this deployment's control app answers on. */
export function controlHostSet(env: OriginEnv = process.env): ReadonlySet<string> {
  const hosts = new Set<string>([controlDomainOf(env), ...LOOPBACK]);
  for (const key of ["VERCEL_URL", "VERCEL_BRANCH_URL", "VERCEL_PROJECT_PRODUCTION_URL"] as const) {
    const value = env[key]?.trim().toLowerCase();
    if (value && HOST_HEADER.test(value) && !value.includes(":")) hosts.add(value);
  }
  return hosts;
}

export function originFromHeaders(h: { get(name: string): string | null }, env: OriginEnv = process.env): string {
  const fallback = `https://${controlDomainOf(env)}`;
  if (env.VERCEL_ENV === "production") return fallback;

  const raw = (h.get("host") ?? "").trim().toLowerCase();
  const match = HOST_HEADER.exec(raw);
  if (!match) return fallback;
  const hostname = match[1] as string;
  const port = match[2];
  if (!controlHostSet(env).has(hostname)) return fallback;

  const loopback = LOOPBACK.has(hostname);
  // A port only means something on a dev loopback host; a control or Vercel
  // hostname with a port is not a shape this deployment serves.
  if (port !== undefined && !loopback) return fallback;

  const proto = loopback && h.get("x-forwarded-proto") === "http" ? "http" : "https";
  return `${proto}://${raw}`;
}
