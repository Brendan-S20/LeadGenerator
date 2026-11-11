import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { galleryWorld } from "@/app/_lib/owner-gallery/testing";
import { hoodieForm } from "@/app/_lib/shop/testing";
import { memoryCatalogStore, type CatalogStore } from "@/lib/providers/db/shop-catalog";
import type { OpsAuditEntry, ResolvedOpsSession } from "./accounts-db";
import { applyCatalogWrite, type CatalogWriteDeps } from "./catalog-write";
import { opsCsrfToken } from "./csrf";
import { OPS_SESSION_COOKIE } from "./gate";

/**
 * The operator's catalog writes (issue #175, item 4). The route's first
 * statement, `requireWriteOperator()`, is proven by the INV-28 scan; this
 * covers what `applyCatalogWrite` does after it: the flag, CSRF, the slug,
 * the write through the owner's own rules, and one ops_audit row per write.
 */

const SLUG = "alpha-apparel";
const COOKIE = "a-session-cookie-value";
const SECRET = "z".repeat(40);
const saved = process.env.OPS_SESSION_SIGNING_SECRET;

const GATE: ResolvedOpsSession = {
  session: { id: "sess-1", operatorId: "op-1", createdAt: "2026-11-10T00:00:00.000Z", expiresAt: "2026-11-11T00:00:00.000Z", revokedAt: null },
  operator: { id: "op-1", displayName: "Dana Ops", secretScrypt: "x", createdAt: "2026-11-10T00:00:00.000Z", disabledAt: null },
};

let store: CatalogStore;
let audit: OpsAuditEntry[];

function wiring(over: Partial<CatalogWriteDeps> = {}): CatalogWriteDeps {
  const world = galleryWorld();
  return {
    deps: () => ({ store, photos: world.tables }),
    tenantExists: async (slug) => slug === SLUG,
    enabled: () => true,
    audit: async (e) => {
      audit.push(e);
    },
    ...over,
  };
}

function req(fields: Record<string, string>, opts: { origin?: string; csrf?: string } = {}): NextRequest {
  const csrf = opts.csrf ?? (opsCsrfToken(COOKIE, { OPS_SESSION_SIGNING_SECRET: SECRET }) as string);
  return new NextRequest("http://localhost/control/ops/shop/catalog/act", {
    method: "POST",
    headers: {
      host: "localhost:3000",
      origin: opts.origin ?? "http://localhost:3000",
      "content-type": "application/x-www-form-urlencoded",
      cookie: `${OPS_SESSION_COOKIE}=${COOKIE}`,
    },
    body: new URLSearchParams({ ...fields, csrf }).toString(),
  });
}

function hoodieFields(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of hoodieForm().entries()) out[k] = String(v);
  return out;
}

beforeEach(() => {
  process.env.OPS_SESSION_SIGNING_SECRET = SECRET;
  store = memoryCatalogStore();
  audit = [];
});
afterEach(() => {
  if (saved === undefined) delete process.env.OPS_SESSION_SIGNING_SECRET;
  else process.env.OPS_SESSION_SIGNING_SECRET = saved;
});

describe("applyCatalogWrite", () => {
  it("saves the hoodie for the tenant, redirects to its editor, and writes one ops_audit row", async () => {
    const res = await applyCatalogWrite(req({ ...hoodieFields(), slug: SLUG }), GATE, wiring());
    expect(res.status).toBe(303);
    const [product] = (await store.catalog(SLUG)).products;
    expect(product?.variants).toHaveLength(12);
    expect(product?.updatedBy).toBe("operator:op-1");
    expect(res.headers.get("location")).toBe(`http://localhost:3000/ops/shop/catalog/${SLUG}/product/${product!.id}?catalog=created`);
    expect(audit).toEqual([{ operatorId: "op-1", action: "catalog.save", target: SLUG, detail: { result: "created", product: product!.id } }]);
  });

  it("a refusal by the catalog's rules writes nothing and records nothing", async () => {
    const res = await applyCatalogWrite(req({ ...hoodieFields(), price: "lots", slug: SLUG }), GATE, wiring());
    expect(res.headers.get("location")).toBe(`http://localhost:3000/ops/shop/catalog/${SLUG}/product/new?catalog=price`);
    expect((await store.catalog(SLUG)).products).toEqual([]);
    expect(audit).toEqual([]);
  });

  it("404 before any read: flag off, cross origin, bad CSRF, unknown op, bad or unknown slug", async () => {
    const cases: [NextRequest, CatalogWriteDeps][] = [
      [req({ ...hoodieFields(), slug: SLUG }), wiring({ enabled: () => false })],
      [req({ ...hoodieFields(), slug: SLUG }, { origin: "https://evil.example" }), wiring()],
      [req({ ...hoodieFields(), slug: SLUG }, { csrf: "forged" }), wiring()],
      [req({ ...hoodieFields(), op: "drop_all", slug: SLUG }), wiring()],
      [req({ ...hoodieFields(), slug: "Not A Slug" }), wiring()],
      [req({ ...hoodieFields(), slug: "bravo-apparel" }), wiring()],
    ];
    for (const [r, w] of cases) {
      const res = await applyCatalogWrite(r, GATE, w);
      expect(res.status).toBe(404);
    }
    expect(await store.summary()).toEqual([]);
    expect(audit).toEqual([]);
  });

  it("an audit write that fails still reports the outcome, flagged", async () => {
    const res = await applyCatalogWrite(
      req({ op: "category_save", name: "Hoodies", slug: SLUG }),
      GATE,
      wiring({
        audit: async () => {
          throw new Error("down");
        },
      }),
    );
    expect(res.headers.get("location")).toBe(`http://localhost:3000/ops/shop/catalog/${SLUG}?catalog=category_saved&audit=failed`);
    expect((await store.catalog(SLUG)).categories.map((c) => c.name)).toEqual(["Hoodies"]);
  });
});
