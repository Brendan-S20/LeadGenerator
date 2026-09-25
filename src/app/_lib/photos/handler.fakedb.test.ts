import { describe, expect, it } from "vitest";
import { fakeDb } from "@/lib/providers/db";
import { fakeOwnerBytesStore } from "@/lib/providers/storage";
import { handlePhotoLinkRequest } from "./handler";
import { mintPhotoLink, type TenantFacts } from "./link";
import { photoTablesFrom } from "./tables";
import { ACCOUNT_A, ACCOUNT_B, fixedRandom, formPost, gpsJpeg, linkRequest, stepPost, syntheticImage } from "./testing";
import type { UploadDeps } from "./upload";

// The same boundary over the db provider's own `fakeDb` photo tables rather
// than this directory's state model: the handler must behave the same over
// either, since `fakeDb` is what the provider holds to postgres parity.

async function setup() {
  const now = new Date("2026-09-25T12:00:00.000Z");
  const db = fakeDb({
    now: () => now,
    seed: {
      tenants: [
        { slug: "alpha-roofing", businessName: "Alpha Roofing", vertical: "trades_replacement" },
        { slug: "beta-plumbing", businessName: "Beta Plumbing", vertical: "trades_emergency" },
      ],
      accounts: [
        { id: ACCOUNT_A, email: "a@example.test" },
        { id: ACCOUNT_B, email: "b@example.test" },
      ],
    },
  });
  const accounts: Record<string, string> = { "alpha-roofing": ACCOUNT_A, "beta-plumbing": ACCOUNT_B };
  const tenant: TenantFacts = {
    async exists(slug) {
      return (await db.tenants.getBySlug(slug)) !== null;
    },
    async subscription(slug) {
      return { state: "active", accountId: accounts[slug] ?? null };
    },
    async pack(slug) {
      return (await db.tenants.getBySlug(slug))?.vertical ?? null;
    },
    async businessName(slug) {
      return (await db.tenants.getBySlug(slug))?.businessName ?? null;
    },
  };
  const bytes = fakeOwnerBytesStore();
  const tables = photoTablesFrom(db);
  const deps = (): UploadDeps => ({ tables, tenant, bytes: () => bytes, now: () => now });
  const tenantA = (await db.tenants.getBySlug("alpha-roofing"))?.id as string;
  return { db, tables, tenant, bytes, deps, now, tenantA };
}

describe("the boundary over fakeDb's photo tables", () => {
  it("mint, consent, a GPS photo in, I'm done, and the link is dead after", async () => {
    const w = await setup();
    const minted = await mintPhotoLink("alpha-roofing", { tables: w.tables, tenant: w.tenant, now: () => w.now, random: fixedRandom(3) });
    if (minted.kind !== "minted") throw new Error(minted.kind);
    const send = (req: Request) => handlePhotoLinkRequest(req, minted.token, w.deps);

    expect((await send(formPost(minted.token, "crew", await syntheticImage("jpeg")))).status).toBe(409);
    expect(w.bytes.puts).toBe(0);

    expect((await send(stepPost(minted.token, "agree"))).status).toBe(200);
    expect((await send(formPost(minted.token, "crew", await gpsJpeg()))).status).toBe(200);
    const rows = await w.tables.ownerMedia.listByRequest("alpha-roofing", minted.requestId);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ reviewStatus: "pending", license: "owner_upload", tenantId: w.tenantA, slot: "crew" });
    expect(rows[0]?.storagePath.startsWith(`owner-photos/${w.tenantA}/`)).toBe(true);
    expect(Buffer.from(w.bytes.get(rows[0]?.storagePath as string) as Uint8Array).includes("NL-TEST-DATUM")).toBe(false);

    expect((await send(stepPost(minted.token, "done", "&confirm=1"))).status).toBe(200);
    expect((await send(linkRequest(minted.token))).status).toBe(404);
    expect((await send(formPost(minted.token, "owner", await syntheticImage("jpeg", 1300, 900)))).status).toBe(404);
  });

  it("the slot cap holds, and B's link never sees or writes A's rows", async () => {
    const w = await setup();
    const a = await mintPhotoLink("alpha-roofing", { tables: w.tables, tenant: w.tenant, random: fixedRandom(4) });
    const b = await mintPhotoLink("beta-plumbing", { tables: w.tables, tenant: w.tenant, random: fixedRandom(5) });
    if (a.kind !== "minted" || b.kind !== "minted") throw new Error("mint");
    const sendA = (req: Request) => handlePhotoLinkRequest(req, a.token, w.deps);
    await sendA(stepPost(a.token, "agree"));
    for (let i = 0; i < 3; i += 1) expect((await sendA(formPost(a.token, "crew", await syntheticImage("jpeg", 1000 + i, 800)))).status).toBe(200);
    expect(await (await sendA(formPost(a.token, "crew", await syntheticImage("jpeg", 1010, 800)))).text()).toContain("the most it takes");
    expect(w.bytes.puts).toBe(3);
    expect(await w.tables.ownerMedia.listByRequest("beta-plumbing", a.requestId)).toEqual([]);
    expect(await w.tables.ownerMedia.countLive("beta-plumbing")).toBe(0);
  });
});
