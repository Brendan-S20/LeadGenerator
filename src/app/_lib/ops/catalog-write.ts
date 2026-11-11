import { NextResponse, type NextRequest } from "next/server";
import { refusalBody } from "@/app/_lib/preview-gate";
import { loadProspect } from "@/app/_lib/sites/store";
import { applyCatalogOp, catalogPath, isCatalogOp } from "@/app/_lib/shop/catalog-dispatch";
import type { SaveDeps } from "@/app/_lib/shop/catalog";
import { appCatalogPhotos, appCatalogStore } from "@/app/_lib/shop/catalog-wiring";
import { shopEnabled } from "@/app/_lib/shop/flag";
import { writeOpsAudit, type OpsAuditEntry, type ResolvedOpsSession } from "./accounts-db";
import { isSameOrigin, verifyOpsCsrf } from "./csrf";
import { OPS_SESSION_COOKIE } from "./gate";
import { originOf } from "./session-cookie";
import { recordOpsAudit, thrownKind, withAuditFlag } from "./write-audit";

/**
 * The operator's catalog writes on /ops (issue #175, item 4: onboarding help).
 * The same acts the owner has on /account/shop, through the same dispatcher
 * and rules (`applyCatalogOp`): save a product, hide or show, sold out or
 * available, reorder, remove, and the category acts.
 *
 * Every refusal before the write is the ops 404: SHOP_ENABLED off, a cross
 * origin post, a bad CSRF token, an unknown op, a malformed slug or a slug
 * with no prospect record. A write that reached the store writes one
 * `ops_audit` row naming the operator, the op, the tenant and the result; a
 * refusal by the catalog's own rules (a bad price, a duplicate SKU) writes
 * nothing and so records nothing. The tenant is the form's slug, which is
 * only an identifier: every act is keyed by it, so it can reach no other
 * tenant's rows.
 */

const SLUG = /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/;
/** A 12 by 12 grid with every field filled stays well under this. */
const MAX_BODY_BYTES = 65_536;

export function catalogWriteRefusal(): NextResponse {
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

export interface CatalogWriteDeps {
  readonly deps: () => SaveDeps;
  readonly tenantExists: (slug: string) => Promise<boolean>;
  readonly enabled: () => boolean;
  /** The ops_audit write, always through `recordOpsAudit`. */
  readonly audit: (entry: OpsAuditEntry) => Promise<void>;
}

const defaultWriteDeps: CatalogWriteDeps = {
  deps: () => ({ store: appCatalogStore(), photos: appCatalogPhotos() }),
  tenantExists: async (slug) => (await loadProspect(slug)) !== null,
  enabled: () => shopEnabled(),
  audit: (entry) => writeOpsAudit(entry),
};

export async function applyCatalogWrite(req: NextRequest, gate: ResolvedOpsSession, wiring: CatalogWriteDeps = defaultWriteDeps): Promise<Response> {
  if (!wiring.enabled()) return catalogWriteRefusal();
  // CSRF, both halves, before a field is read: origin, then the session token.
  if (!isSameOrigin(req)) return catalogWriteRefusal();
  const cookieValue = req.cookies.get(OPS_SESSION_COOKIE)?.value ?? "";
  const body = await readForm(req);
  if (body === null) return catalogWriteRefusal();
  if (!verifyOpsCsrf(cookieValue, body.get("csrf"))) return catalogWriteRefusal();

  const op = body.get("op");
  const slug = body.get("slug") ?? "";
  if (!isCatalogOp(op) || !SLUG.test(slug)) return catalogWriteRefusal();
  if (!(await wiring.tenantExists(slug))) return catalogWriteRefusal();

  const base = `/ops/shop/catalog/${slug}`;
  const entry = { operatorId: gate.operator.id, action: `catalog.${op}`, target: slug } as const;
  try {
    // The flag was read once, above; the acts below run under that answer.
    const outcome = await applyCatalogOp(slug, op, body, `operator:${gate.operator.id}`, { ...wiring.deps(), enabled: true });
    const path = catalogPath(base, outcome);
    if (!outcome.ok) return seeOther(req, path);
    const audited = await recordOpsAudit({ ...entry, detail: { result: outcome.code, product: outcome.productId } }, wiring.audit);
    return seeOther(req, withAuditFlag(path, audited));
  } catch (err) {
    const audited = await recordOpsAudit({ ...entry, detail: { result: "threw", error: thrownKind(err) } }, wiring.audit);
    return seeOther(req, withAuditFlag(`${base}?catalog=unavailable`, audited));
  }
}
