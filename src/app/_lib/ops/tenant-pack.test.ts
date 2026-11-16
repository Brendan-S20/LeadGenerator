import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { PACK_IDS } from "@/lib/industry/packs";
import { INTAKE_TRADES, packForTrade } from "@/app/_lib/intake/schema";
import type { StoredIntake } from "@/app/_lib/intake/store";
import { listProspectSlugs, loadProspect, loadProspectVertical, saveProspect } from "@/app/_lib/sites/store";
import { isPackId, mintEligibility, mintPhotoLink, type TenantFacts } from "@/app/_lib/photos/link";
import { storeTenantFacts } from "@/app/_lib/photos/wiring";
import { fixedRandom, photoWorld } from "@/app/_lib/photos/testing";
import { TEST_BACKEND, useStoreBackend } from "@/app/_lib/testing/store-backend";
import { opsCsrfToken } from "./csrf";
import { OPS_SESSION_COOKIE } from "./gate";
import { installOpsAccounts, inMemoryOpsAccounts, type OpsAuditEntry, type ResolvedOpsSession } from "./accounts-db";
import { createProspectFromIntake, defaultIntakeProspectDeps, factsFromIntake, type IntakeProspectDeps } from "./intake-prospect";
import { applyIntakeWrite, defaultIntakeWriteDeps } from "./intake-write";

/**
 * Issue #221: a prospect made on /ops records its industry pack
 * (`tenants.vertical`) from the request's trade, through the one map
 * (`INTAKE_TRADES`), so the photo link no longer refuses it as `no_pack`.
 * The real prospect store runs (files under `npm test`, the fake Db under
 * `DATA_BACKEND=postgres`); only the request reader and the claim are stubbed.
 */

useStoreBackend();

const SECRET = "z".repeat(40);
const COOKIE = "a-session-cookie-value";
const GATE: ResolvedOpsSession = {
  session: { id: "sess-1", operatorId: "op-1", createdAt: "2026-10-23T00:00:00.000Z", expiresAt: "2026-10-24T00:00:00.000Z", revokedAt: null },
  operator: { id: "op-1", displayName: "Dana Ops", secretScrypt: "x", createdAt: "2026-10-23T00:00:00.000Z", disabledAt: null },
};

const REQUEST = {
  id: "2b8f3c1e-0000-4000-8000-000000000221",
  error: null,
  submittedAt: "2026-11-16T14:00:00.000Z",
  businessName: "Quarrel Creek Roofing",
  trade: "roofing",
  website: null,
  ownerName: "Pat Example",
  email: "pat@quarrel.example",
  phone: "6165550199",
  acceptsTexts: false,
  city: "Grand Rapids",
  state: "MI",
  towns: ["Wyoming"],
  services: ["Roof replacement"],
  hours: null,
  emergency: null,
  license: "2101999999",
  notes: null,
  consentEmail: true,
} as StoredIntake;

const SLUG = "quarrel-creek-roofing";
const ENV_DIRS = ["NORTHLIGHT_PROSPECTS_DIR", "NORTHLIGHT_SITES_DIR"] as const;
const savedDirs = Object.fromEntries(ENV_DIRS.map((k) => [k, process.env[k]]));
let dir: string;
let rows: StoredIntake[];
let audit: OpsAuditEntry[];

function deps(): IntakeProspectDeps {
  return { ...defaultIntakeProspectDeps(), reader: { listForOps: async () => rows } };
}

/** The store's own tenant facts (the mint's production read of the pack), with the claim stubbed. */
function claimedStoreTenant(): TenantFacts {
  return { ...storeTenantFacts(TEST_BACKEND), subscription: async () => ({ state: "active", accountId: "acct_quarrelquarrelquarrel" }) };
}

/** Photo tables over a small world that knows the new slug's tenant id. */
async function tablesFor(slug: string) {
  const world = photoWorld();
  const record = await loadProspect(slug);
  world.tenants.set(slug, { tenantId: record!.facts.tenantId, accountId: "acct_quarrelquarrelquarrel", state: "active", pack: null, business: "Quarrel Creek Roofing" });
  return world.tables;
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "northlight-pack-"));
  process.env.NORTHLIGHT_PROSPECTS_DIR = join(dir, "prospects");
  process.env.NORTHLIGHT_SITES_DIR = join(dir, "sites");
  process.env.OPS_SESSION_SIGNING_SECRET = SECRET;
  rows = [REQUEST];
  audit = [];
  installOpsAccounts({ ...inMemoryOpsAccounts(), appendAudit: async (e) => void audit.push(e) });
});

afterEach(() => {
  installOpsAccounts(null);
  rmSync(dir, { recursive: true, force: true });
  for (const k of ENV_DIRS) {
    if (savedDirs[k] === undefined) delete process.env[k];
    else process.env[k] = savedDirs[k];
  }
  delete process.env.OPS_SESSION_SIGNING_SECRET;
});

describe("the one trade-to-pack map", () => {
  it("maps every intake trade to one of our pack ids, and nothing else to any", () => {
    for (const t of INTAKE_TRADES) expect(isPackId(packForTrade(t.id) as string)).toBe(true);
    for (const bad of ["dentistry", "law", "", "Roofing", null, undefined]) expect(packForTrade(bad)).toBeNull();
    expect(PACK_IDS).toContain(packForTrade("roofing"));
  });
});

describe("a new prospect from /ops records its pack", () => {
  it("is created with a non-null, valid vertical from the trade", async () => {
    expect(await createProspectFromIntake(REQUEST.id, deps())).toEqual({ kind: "created", slug: SLUG, pack: "trades_replacement" });
    const vertical = await loadProspectVertical(SLUG);
    expect(vertical).toBe("trades_replacement");
    expect(isPackId(vertical!)).toBe(true);
    expect((await loadProspect(SLUG))?.vertical).toBe("trades_replacement");
  });

  it("can get a photo link once claimed: the mint no longer refuses it as no_pack", async () => {
    await createProspectFromIntake(REQUEST.id, deps());
    const tenant = claimedStoreTenant();
    expect(await mintEligibility(SLUG, tenant)).toEqual({ kind: "eligible", accountId: "acct_quarrelquarrelquarrel", pack: "trades_replacement" });
    const minted = await mintPhotoLink(SLUG, { tables: await tablesFor(SLUG), tenant, random: fixedRandom(7) });
    expect(minted.kind).toBe("minted");
  });

  it("the control: the same business saved the pre-#221 way, with no pack, is refused as no_pack", async () => {
    await saveProspect({ slug: SLUG, facts: factsFromIntake(REQUEST, "00000000-0000-4000-8000-000000000221") });
    expect(await loadProspectVertical(SLUG)).toBeNull();
    expect(await mintEligibility(SLUG, claimedStoreTenant())).toEqual({ kind: "no_pack" });
  });

  it("a second click on a prospect made before #221 records the missing pack, audited", async () => {
    await createProspectFromIntake(REQUEST.id, deps());
    // Simulate the pre-#221 state: the record exists with no pack.
    if (TEST_BACKEND === "files") rmSync(join(dir, "prospects", SLUG, "vertical.json"));
    else await (await import("@/app/_lib/data-backend")).storeDb().tenants.updatePreview(SLUG, { vertical: null });
    expect(await loadProspectVertical(SLUG)).toBeNull();

    const res = await applyIntakeWrite(createReq(), GATE, { ...defaultIntakeWriteDeps(), prospect: deps(), cookie: () => COOKIE });
    expect(res.headers.get("location")).toBe(`http://localhost:3000/ops/prospects/${SLUG}?intake=existing`);
    expect(await loadProspectVertical(SLUG)).toBe("trades_replacement");
    expect(audit).toEqual([{ operatorId: "op-1", action: "prospect.set_pack", target: SLUG, detail: { pack: "trades_replacement", from: null, via: "create_prospect", request: REQUEST.id } }]);
  });
});

describe("an unmappable trade is refused clearly", () => {
  it("refuses with no_pack and writes no prospect", async () => {
    rows = [{ ...REQUEST, trade: "dentistry" as StoredIntake["trade"] }];
    expect(await createProspectFromIntake(REQUEST.id, deps())).toEqual({ kind: "refused", reason: "no_pack" });
    expect(await listProspectSlugs()).toEqual([]);
  });

  it("the console redirects to the requests page with create=no_pack and audits nothing", async () => {
    rows = [{ ...REQUEST, trade: "dentistry" as StoredIntake["trade"] }];
    const res = await applyIntakeWrite(createReq(), GATE, { ...defaultIntakeWriteDeps(), prospect: deps(), cookie: () => COOKIE });
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("http://localhost:3000/ops/requests?create=no_pack");
    expect(await listProspectSlugs()).toEqual([]);
    expect(audit).toEqual([]);
  });
});

function createReq(): NextRequest {
  return new NextRequest("http://localhost/control/ops/intake/act", {
    method: "POST",
    headers: {
      host: "localhost:3000",
      origin: "http://localhost:3000",
      "content-type": "application/x-www-form-urlencoded",
      cookie: `${OPS_SESSION_COOKIE}=${COOKIE}`,
    },
    body: new URLSearchParams({ action: "create_prospect", request: REQUEST.id, csrf: opsCsrfToken(COOKIE, { OPS_SESSION_SIGNING_SECRET: SECRET }) as string }).toString(),
  });
}
