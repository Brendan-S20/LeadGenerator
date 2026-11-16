import { NextResponse, type NextRequest } from "next/server";
import { readTenantDomain, recheckTenantDomain, removeTenantDomain, type DomainActionResult, type DomainDeps } from "@/app/_lib/domains/owner";
import { refusalBody } from "@/app/_lib/preview-gate";
import type { ResolvedOpsSession } from "./accounts-db";
import { isSameOrigin, verifyOpsCsrf } from "./csrf";
import { opsDomainDeps } from "./domain-wiring";
import { OPS_SESSION_COOKIE } from "./gate";
import { originOf } from "./session-cookie";
import { recordOpsAudit, thrownKind, withAuditFlag } from "./write-audit";

/**
 * The operator's two domain writes on /ops (issue #100, ADR-0030 as amended,
 * INV-28 clause 5 amendment 2026-10-28):
 *
 *   check   Check again: the owner path's Vercel verify, config and cert read
 *           (`recheckTenantDomain`), in the owner's hourly bucket of 30.
 *   remove  Detach at Vercel, then drop the row (`removeTenantDomain` with
 *           `operator_remove`). The typed domain is the friction: a domain is
 *           the customer's own live property.
 *
 * Every refusal before the write is the ops 404. Each write that reached
 * Vercel writes one `tenant_domain_events` row (the shared function) and one
 * `ops_audit` row naming the operator. The slug comes from the form and is
 * only an identifier; the domain acted on is always the stored row's.
 */

export const DOMAIN_WRITE_ACTIONS = ["check", "remove"] as const;
export type DomainWriteAction = (typeof DOMAIN_WRITE_ACTIONS)[number];

/** What the redirect reports, as `?domain=<result>`. */
export type DomainWriteResult = "checked" | "removed" | "rate_limited" | "provider" | "none" | "unsupported" | "failed";

const SLUG = /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/;
const MAX_BODY_BYTES = 4096;

export function domainWriteRefusal(): NextResponse {
  return new NextResponse(refusalBody(), {
    status: 404,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store, private",
      "x-robots-tag": "noindex, nofollow",
    },
  });
}

function seeOther(req: NextRequest, path: string): NextResponse {
  const res = NextResponse.redirect(new URL(path, originOf(req)), 303);
  res.headers.set("cache-control", "no-store, private");
  res.headers.set("x-robots-tag", "noindex, nofollow");
  return res;
}

async function readForm(req: NextRequest): Promise<URLSearchParams | null> {
  const type = (req.headers.get("content-type") ?? "").toLowerCase();
  if (!type.startsWith("application/x-www-form-urlencoded")) return null;
  const declared = Number(req.headers.get("content-length") ?? "0");
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) return null;
  let text: string;
  try {
    text = await req.text();
  } catch {
    return null;
  }
  if (text.length > MAX_BODY_BYTES) return null;
  return new URLSearchParams(text);
}

function isAction(value: string): value is DomainWriteAction {
  return (DOMAIN_WRITE_ACTIONS as readonly string[]).includes(value);
}

/** Where the operator came from: the domains list or the tenant's own page. Nothing else. */
function backTo(from: string | null, slug: string): string {
  return from === "prospect" ? `/ops/prospects/${slug}` : "/ops/businesses/domains";
}

function resultOf(action: DomainWriteAction, r: DomainActionResult): DomainWriteResult {
  if (r.ok) return action === "check" ? "checked" : "removed";
  if (r.reason === "rate_limited" || r.reason === "provider" || r.reason === "none" || r.reason === "unsupported") return r.reason;
  return "failed";
}

/** The typed confirm, compared on the stored apex form. */
export function typedDomainMatches(typed: string | null, stored: string): boolean {
  return typeof typed === "string" && typed.trim().toLowerCase() === stored;
}

export async function applyDomainWrite(
  req: NextRequest,
  gate: ResolvedOpsSession,
  resolveDeps: () => DomainDeps = opsDomainDeps,
): Promise<Response> {
  // CSRF, both halves, before a field is read: origin, then the session token.
  if (!isSameOrigin(req)) return domainWriteRefusal();
  const cookieValue = req.cookies.get(OPS_SESSION_COOKIE)?.value ?? "";
  const body = await readForm(req);
  if (body === null) return domainWriteRefusal();
  if (!verifyOpsCsrf(cookieValue, body.get("csrf"))) return domainWriteRefusal();

  const action = body.get("action") ?? "";
  const slug = body.get("slug") ?? "";
  if (!isAction(action) || !SLUG.test(slug)) return domainWriteRefusal();
  const from = body.get("from");
  const back = backTo(from, slug);
  const deps = resolveDeps();

  const row = await readTenantDomain(slug, deps);
  if (row === "unsupported") return seeOther(req, `${back}?domain=unsupported#domain`);
  if (row === null) return seeOther(req, `${back}?domain=none#domain`);

  if (action === "remove" && !typedDomainMatches(body.get("typedDomain"), row.domain)) {
    return seeOther(req, `/ops/domains/confirm?slug=${slug}${from === "prospect" ? "&from=prospect" : ""}`);
  }

  const actor = `operator:${gate.operator.id}`;
  const entry = { operatorId: gate.operator.id, action: `domain.${action}`, target: slug } as const;
  let result: DomainActionResult;
  try {
    result = action === "check" ? await recheckTenantDomain(slug, actor, deps) : await removeTenantDomain(slug, actor, "operator_remove", deps);
  } catch (err) {
    // A store step threw after Vercel may have been called: audit it by class.
    const audited = await recordOpsAudit({ ...entry, detail: { host: row.domain, result: "threw", error: thrownKind(err) } });
    return seeOther(req, `${withAuditFlag(`${back}?domain=failed`, audited)}#domain`);
  }
  const outcome = resultOf(action, result);
  // Refused before Vercel (rate limit, row gone): nothing was written, so no row.
  if (outcome !== "checked" && outcome !== "removed" && outcome !== "provider") return seeOther(req, `${back}?domain=${outcome}#domain`);
  const audited = await recordOpsAudit({ ...entry, detail: { host: row.domain, result: outcome } });
  return seeOther(req, `${withAuditFlag(`${back}?domain=${outcome}`, audited)}#domain`);
}
