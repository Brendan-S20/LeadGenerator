import { DIRECTORY_DOMAIN } from "@/app/_lib/directory/brand";

/**
 * Custom domain host rules (ADR-0030). Pure and edge-safe: the middleware and
 * the owner's domain form both use these, so a host the form would refuse can
 * never be one the middleware serves.
 *
 * A stored domain is always the apex form: lowercase ASCII (punycode for
 * internationalized names), no port, no trailing dot, no `www.` prefix, at
 * least two labels, and never one of our own domains or a subdomain of them.
 */

const LABEL = /^(?!-)[a-z0-9-]{1,63}(?<!-)$/;
const IPV4 = /^\d{1,3}(?:\.\d{1,3}){3}$/;

/** Domains we serve ourselves, the directory's included (issue #125). A custom domain may not equal or sit under any of them. */
export function ownDomains(env: Readonly<Record<string, string | undefined>> = process.env): string[] {
  const control = env.CONTROL_DOMAIN?.trim().toLowerCase() || "customerready.app";
  const root = env.TENANT_ROOT_DOMAIN?.trim().toLowerCase() || "customerready.app";
  return [...new Set([control, root, DIRECTORY_DOMAIN, "vercel.app", "localhost"])];
}

/**
 * The host a request arrived on, cut to the form we compare with stored
 * domains: lowercase, port removed, one trailing dot removed. Returns null for
 * anything that is not a plain DNS name (IP literals, brackets, empty labels,
 * non-ASCII, over-long names).
 */
export function normalizeRequestHost(raw: string | null | undefined): string | null {
  if (typeof raw !== "string") return null;
  let host = raw.trim().toLowerCase();
  if (host.startsWith("[")) return null;
  const colon = host.indexOf(":");
  if (colon !== -1) {
    const port = host.slice(colon + 1);
    if (!/^\d{1,5}$/.test(port)) return null;
    host = host.slice(0, colon);
  }
  if (host.endsWith(".")) host = host.slice(0, -1);
  if (host.length < 1 || host.length > 253) return null;
  if (IPV4.test(host)) return null;
  const labels = host.split(".");
  if (labels.length < 2) return null;
  if (!labels.every((l) => LABEL.test(l))) return null;
  if (!/[a-z]/.test(labels[labels.length - 1] as string)) return null;
  return host;
}

/** Whether a normalized host is one of ours or under one of ours. */
export function isOwnDomain(host: string, env: Readonly<Record<string, string | undefined>> = process.env): boolean {
  return ownDomains(env).some((d) => host === d || host.endsWith(`.${d}`));
}

/** The apex a request host maps to, and whether it arrived on the www name. */
export function splitWww(host: string): { apex: string; www: boolean } {
  if (host.startsWith("www.") && host.split(".").length >= 3) return { apex: host.slice(4), www: true };
  return { apex: host, www: false };
}

export type OwnerDomainResult = { ok: true; domain: string } | { ok: false; reason: "invalid" | "unavailable" };

/**
 * What an owner typed into the domain form, as the apex we would store.
 * Accepts `Example.com`, `www.example.com`, `https://example.com/` and
 * `example.com.`; refuses paths with content, IPs, single labels, non-ASCII
 * that is not already punycode, and our own domains. Our own domains read as
 * "unavailable", the same answer a domain held by another tenant gets, so the
 * form cannot be used to learn which domains are claimed.
 */
export function ownerDomainInput(raw: string, env: Readonly<Record<string, string | undefined>> = process.env): OwnerDomainResult {
  let s = raw.trim();
  if (s.length === 0 || s.length > 300) return { ok: false, reason: "invalid" };
  s = s.replace(/^https?:\/\//i, "");
  const slash = s.indexOf("/");
  if (slash !== -1) {
    if (s.slice(slash).replace(/\/+$/, "") !== "") return { ok: false, reason: "invalid" };
    s = s.slice(0, slash);
  }
  if (s.includes(":") || s.includes("@")) return { ok: false, reason: "invalid" };
  const host = normalizeRequestHost(s);
  if (host === null) return { ok: false, reason: "invalid" };
  const { apex } = splitWww(host);
  if (apex.split(".").length < 2) return { ok: false, reason: "invalid" };
  if (isOwnDomain(apex, env)) return { ok: false, reason: "unavailable" };
  return { ok: true, domain: apex };
}
