import { describe, expect, it } from "vitest";
import { BusinessFacts } from "@/lib/schemas/site";
import type { SubscriptionRecord } from "@/app/_lib/billing/store";
import type { GalleryServeDeps } from "@/app/_lib/owner-gallery/serve";
import { addOwnerPair, removeOwnerPair } from "@/app/_lib/owner-gallery/store";
import { galleryWorld } from "@/app/_lib/owner-gallery/testing";
import { listOpsGalleryPairs } from "./owner-gallery";

/**
 * Issue #66: /ops/gallery's read. Every stored pair across tenants, with
 * "showing" taken from the serve path itself and a reason for the rest.
 * Fixtures only: synthetic photo rows, no upload, no send.
 */

const FACTS = BusinessFacts.parse({
  tenantId: "00000000-0000-4000-8000-0000000000aa",
  legalName: "Test Roofing LLC",
  displayName: "Test Roofing",
  phone: "(517) 555-0100",
  city: "Okemos",
  services: [{ name: "Roof replacement" }],
});
const NOW = new Date("2026-10-29T12:00:00.000Z");
const GROWTH = { state: "active" as const, tier: "growth" as const };

async function setup() {
  const world = galleryWorld();
  const tiers = new Map<string, Pick<SubscriptionRecord, "state" | "tier">>([
    ["alpha-roofing", GROWTH],
    ["bravo-roofing", GROWTH],
  ]);
  const deps: GalleryServeDeps = {
    store: () => world.store,
    tables: () => world.tables,
    subscription: async (slug) => tiers.get(slug) ?? { state: "active", tier: "foundation" },
    record: async () => ({ facts: FACTS, packId: "trades_replacement" }),
  };
  const ctx = { facts: FACTS, packId: "trades_replacement" as const, tables: world.tables, store: world.store, now: NOW };
  const pair = async (slug: string, job: number, caption: string) => {
    const before = world.photo(slug, `job${job}_before`);
    const after = world.photo(slug, `job${job}_after`);
    expect(await addOwnerPair(slug, GROWTH, { beforeMediaId: before, afterMediaId: after, caption, setBy: "acct_test" }, ctx)).toEqual({ ok: true });
    return { before, after };
  };
  return { world, deps, tiers, pair };
}

describe("listOpsGalleryPairs", () => {
  it("lists two pairs from a Growth owner as showing, by tenant and then the owner's order", async () => {
    const { deps, pair } = await setup();
    await pair("bravo-roofing", 1, "Storm damage, two slopes replaced");
    await pair("alpha-roofing", 1, "Tear-off and new roof in Okemos");
    await pair("alpha-roofing", 2, "Cedar shake to architectural shingle");
    const rows = await listOpsGalleryPairs(NOW, deps);
    expect(rows.map((r) => [r.pair.slug, r.pair.caption, r.status])).toEqual([
      ["alpha-roofing", "Tear-off and new roof in Okemos", "showing"],
      ["alpha-roofing", "Cedar shake to architectural shingle", "showing"],
      ["bravo-roofing", "Storm damage, two slopes replaced", "showing"],
    ]);
  });

  it("a pair the owner removed is gone from the list", async () => {
    const { world, deps, pair } = await setup();
    await pair("alpha-roofing", 1, "Tear-off and new roof in Okemos");
    await pair("alpha-roofing", 2, "Cedar shake to architectural shingle");
    const first = (await world.store.list("alpha-roofing"))[0]!;
    expect(await removeOwnerPair("alpha-roofing", first.id, world.store)).toEqual({ ok: true });
    expect((await listOpsGalleryPairs(NOW, deps)).map((r) => r.pair.caption)).toEqual(["Cedar shake to architectural shingle"]);
  });

  it("marks a withdrawn or revoked photo, and a plan with no gallery, as not shown with the reason", async () => {
    const { world, deps, tiers, pair } = await setup();
    const one = await pair("alpha-roofing", 1, "Tear-off and new roof in Okemos");
    const two = await pair("alpha-roofing", 2, "Cedar shake to architectural shingle");
    await pair("alpha-roofing", 3, "Storm damage, two slopes replaced");
    await pair("bravo-roofing", 1, "Full tear off in Haslett");
    world.withdraw(one.after);
    world.revoke(two.before);
    tiers.set("bravo-roofing", { state: "active", tier: "foundation" });
    expect((await listOpsGalleryPairs(NOW, deps)).map((r) => [r.pair.slug, r.status])).toEqual([
      ["alpha-roofing", "photo_off"],
      ["alpha-roofing", "photo_off"],
      ["alpha-roofing", "showing"],
      ["bravo-roofing", "plan"],
    ]);
  });

  it("marks a caption the record no longer supports", async () => {
    const { deps, pair } = await setup();
    await pair("alpha-roofing", 1, "Tear-off and new roof in Okemos");
    // A caption written past the save check, as a later fact edit could leave one.
    const rows = await deps.store().list("alpha-roofing");
    await deps.store().setCaption("alpha-roofing", rows[0]!.id, "Best roofer in Michigan, licensed and insured", { setBy: "acct_test", at: NOW });
    expect((await listOpsGalleryPairs(NOW, deps)).map((r) => r.status)).toEqual(["caption"]);
  });

  it("marks a tenant with no confirmed record as pack", async () => {
    const { deps, pair } = await setup();
    await pair("alpha-roofing", 1, "Tear-off and new roof in Okemos");
    expect((await listOpsGalleryPairs(NOW, { ...deps, record: async () => null })).map((r) => r.status)).toEqual(["pack"]);
  });

  it("lists nothing when no owner has a pair", async () => {
    const { deps } = await setup();
    expect(await listOpsGalleryPairs(NOW, deps)).toEqual([]);
  });
});
