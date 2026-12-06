import { PACK_IDS } from "@/lib/industry/packs";
import { describe, expect, it } from "vitest";
import { BusinessFacts } from "@/lib/schemas/site";
import { OWNER_GALLERY_MAX_PAIRS } from "@/lib/providers/db/owner-gallery";
import { REAL_OWNER_LINK_CONDITIONS, realOwnerConditionsMet } from "@/app/_lib/photos/copy";
import { addOwnerPair, captionOwnerPair, moveOwnerPair, ownerGalleryAvailable, ownerGalleryView, removeOwnerPair } from "./store";
import { galleryWorld } from "./testing";

const SLUG = "test-roofing";
const FACTS = BusinessFacts.parse({
  tenantId: "00000000-0000-4000-8000-0000000000aa",
  legalName: "Test Roofing LLC",
  displayName: "Test Roofing",
  phone: "(517) 555-0100",
  city: "Okemos",
  services: [{ name: "Roof replacement" }],
});
const GROWTH = { state: "active" as const, tier: "growth" as const };
const NOW = new Date("2026-10-29T12:00:00.000Z");

function setup() {
  const world = galleryWorld();
  const ctx = { facts: FACTS, packId: "trades_replacement" as const, tables: world.tables, store: world.store, now: NOW };
  const add = (before: string, after: string, caption = "Tear-off and new roof in Okemos", sub: Parameters<typeof addOwnerPair>[1] = GROWTH) =>
    addOwnerPair(SLUG, sub, { beforeMediaId: before, afterMediaId: after, caption, setBy: "acct_test" }, ctx);
  return { world, ctx, add };
}

describe("owner gallery: who has it (issue #66)", () => {
  it("Growth and Command on an active or past-due plan; never Foundation, an unpaid claim or a canceled plan", () => {
    expect(ownerGalleryAvailable({ state: "active", tier: "growth" })).toBe(true);
    expect(ownerGalleryAvailable({ state: "past_due", tier: "command" })).toBe(true);
    expect(ownerGalleryAvailable({ state: "active", tier: "foundation" })).toBe(false);
    expect(ownerGalleryAvailable({ state: "claimed", tier: "growth" })).toBe(false);
    expect(ownerGalleryAvailable({ state: "canceled", tier: "growth" })).toBe(false);
  });

  it("a Foundation owner cannot add a pair, and nothing is written", async () => {
    const { world, add } = setup();
    const b = world.photo(SLUG, "job1_before");
    const a = world.photo(SLUG, "job1_after");
    expect(await add(b, a, undefined, { state: "active", tier: "foundation" })).toEqual({ ok: false, reason: "unavailable" });
    expect(await world.store.list(SLUG)).toEqual([]);
  });

  it("every pack asks for a before and after (issue #307), so every pack on Growth has the gallery; no pack or Foundation has none", async () => {
    const { world } = setup();
    for (const pack of PACK_IDS) expect(await ownerGalleryView(SLUG, GROWTH, pack, world.tables, world.store), pack).not.toBeNull();
    expect(await ownerGalleryView(SLUG, GROWTH, null, world.tables, world.store)).toBeNull();
    expect(await ownerGalleryView(SLUG, { state: "active", tier: "foundation" }, "trades_replacement", world.tables, world.store)).toBeNull();
  });
});

describe("owner gallery: what a pair may hold", () => {
  it("pairs an approved before with an approved after, in the order added", async () => {
    const { world, add } = setup();
    const [b1, a1, b2, a2] = ["job1_before", "job1_after", "job2_before", "job2_after"].map((s) => world.photo(SLUG, s));
    expect(await add(b1!, a1!, "Tear-off and new roof in Okemos")).toEqual({ ok: true });
    expect(await add(b2!, a2!, "Storm damage, two slopes replaced")).toEqual({ ok: true });
    const pairs = await world.store.list(SLUG);
    expect(pairs.map((p) => [p.beforeMediaId, p.afterMediaId, p.caption])).toEqual([
      [b1, a1, "Tear-off and new roof in Okemos"],
      [b2, a2, "Storm damage, two slopes replaced"],
    ]);
  });

  it("refuses a photo that is pending, withdrawn, revoked, another tenant's, or sent for another slot", async () => {
    const { world, add } = setup();
    const after = world.photo(SLUG, "job1_after");
    const pending = world.photo(SLUG, "job1_before", { status: "pending" });
    const withdrawn = world.photo(SLUG, "job2_before");
    world.withdraw(withdrawn);
    const revoked = world.photo(SLUG, "job3_before");
    world.revoke(revoked);
    const theirs = world.photo("other-roofing", "job1_before");
    const crew = world.photo(SLUG, "crew");
    const swapped = world.photo(SLUG, "job2_after");
    for (const before of [pending, withdrawn, revoked, theirs, crew, swapped, "not-an-id"]) {
      expect(await add(before, after), before).toEqual({ ok: false, reason: "photos" });
    }
    expect(await world.store.list(SLUG)).toEqual([]);
  });

  it("refuses two halves that do not sit side by side: one wide, one tall, or one too small", async () => {
    const { world, add } = setup();
    const wide = world.photo(SLUG, "job1_before", { width: 2000, height: 1500 });
    const tall = world.photo(SLUG, "job1_after", { width: 1500, height: 2000 });
    const small = world.photo(SLUG, "job2_after", { width: 900, height: 720 });
    expect(await add(wide, tall)).toEqual({ ok: false, reason: "mismatch" });
    expect(await add(wide, small)).toEqual({ ok: false, reason: "mismatch" });
  });

  it("puts a photo in one pair at most", async () => {
    const { world, add } = setup();
    const b = world.photo(SLUG, "job1_before");
    const a1 = world.photo(SLUG, "job1_after");
    const a2 = world.photo(SLUG, "job2_after");
    expect(await add(b, a1)).toEqual({ ok: true });
    expect(await add(b, a2)).toEqual({ ok: false, reason: "taken" });
  });

  it(`stops at ${OWNER_GALLERY_MAX_PAIRS} pairs`, async () => {
    const { world, add } = setup();
    for (let i = 0; i < OWNER_GALLERY_MAX_PAIRS; i++) {
      expect(await add(world.photo(SLUG, "job1_before"), world.photo(SLUG, "job1_after"))).toEqual({ ok: true });
    }
    expect(await add(world.photo(SLUG, "job1_before"), world.photo(SLUG, "job1_after"))).toEqual({ ok: false, reason: "full" });
  });

  it("refuses a caption with a claim the record does not carry, with the reasons, and writes nothing", async () => {
    const { world, add } = setup();
    const b = world.photo(SLUG, "job1_before");
    const a = world.photo(SLUG, "job1_after");
    expect(await add(b, a, "Best roof in Okemos, $9,800, lifetime warranty")).toEqual({ ok: false, reason: "claims", reasons: ["phrase", "price", "record"] });
    expect(await add(b, a, " ")).toEqual({ ok: false, reason: "length" });
    expect(await world.store.list(SLUG)).toEqual([]);
  });
});

describe("owner gallery: caption, order and remove", () => {
  it("recaptions through the same check, moves a pair up and down, and stays put at an end", async () => {
    const { world, ctx, add } = setup();
    for (const job of [1, 2, 3]) await add(world.photo(SLUG, `job${job}_before`), world.photo(SLUG, `job${job}_after`), `Job ${job} in Okemos`);
    const [p1, p2, p3] = await world.store.list(SLUG);
    expect(await captionOwnerPair(SLUG, GROWTH, { id: p2!.id, caption: "New roof, Haslett", setBy: "acct_test" }, ctx)).toEqual({ ok: true });
    expect(await captionOwnerPair(SLUG, GROWTH, { id: p2!.id, caption: "The best roof", setBy: "acct_test" }, ctx)).toMatchObject({ ok: false, reason: "claims" });
    expect(await moveOwnerPair(SLUG, GROWTH, { id: p3!.id, direction: "up", setBy: "acct_test" }, ctx)).toEqual({ ok: true });
    expect(await moveOwnerPair(SLUG, GROWTH, { id: p1!.id, direction: "up", setBy: "acct_test" }, ctx)).toEqual({ ok: true });
    expect((await world.store.list(SLUG)).map((p) => [p.id, p.caption])).toEqual([
      [p1!.id, "Job 1 in Okemos"],
      [p3!.id, "Job 3 in Okemos"],
      [p2!.id, "New roof, Haslett"],
    ]);
  });

  it("takes a pair off on any plan, and its photos are free to pair again", async () => {
    const { world, add } = setup();
    const b = world.photo(SLUG, "job1_before");
    const a = world.photo(SLUG, "job1_after");
    await add(b, a);
    const [pair] = await world.store.list(SLUG);
    // A downgrade leaves the pairs listed so the owner can still take them off.
    const foundation = { state: "active" as const, tier: "foundation" as const };
    const view = await ownerGalleryView(SLUG, foundation, "trades_replacement", world.tables, world.store);
    expect(view?.available).toBe(false);
    expect(view?.pairs).toHaveLength(1);
    expect(await removeOwnerPair(SLUG, pair!.id, world.store)).toEqual({ ok: true });
    expect(await removeOwnerPair(SLUG, pair!.id, world.store)).toEqual({ ok: false, reason: "not_found" });
    const after = await ownerGalleryView(SLUG, GROWTH, "trades_replacement", world.tables, world.store);
    expect(after?.befores.map((p) => p.mediaId)).toEqual([b]);
    expect(after?.afters.map((p) => p.mediaId)).toEqual([a]);
  });

  it("lists only approved, live, unpaired photos for pairing, by half", async () => {
    const { world, add } = setup();
    const b1 = world.photo(SLUG, "job1_before");
    const a1 = world.photo(SLUG, "job1_after");
    const b2 = world.photo(SLUG, "job2_before");
    world.photo(SLUG, "job2_after", { status: "pending" });
    const revoked = world.photo(SLUG, "job3_after");
    world.revoke(revoked);
    world.photo(SLUG, "crew");
    await add(b1, a1);
    const view = await ownerGalleryView(SLUG, GROWTH, "trades_replacement", world.tables, world.store);
    expect(view?.befores.map((p) => p.mediaId)).toEqual([b2]);
    expect(view?.afters).toEqual([]);
  });
});

describe("owner gallery: a pair off the site says why in /account (compliance review, findings 1 and 3)", () => {
  it("marks a pair whose photo was taken down, and one whose caption the record stopped supporting", async () => {
    const { world, add } = setup();
    const ids = ["job1_before", "job1_after", "job2_before", "job2_after", "job3_before", "job3_after"].map((s) => world.photo(SLUG, s));
    await add(ids[0]!, ids[1]!, "Job one in Okemos");
    await add(ids[2]!, ids[3]!, "Job two in Okemos");
    await add(ids[4]!, ids[5]!, "Job three in Okemos");
    world.withdraw(ids[1]!);
    const [, second] = await world.store.list(SLUG);
    await world.store.setCaption(SLUG, second!.id, "Lifetime warranty on this roof", { setBy: "acct_test", at: NOW });
    const view = await ownerGalleryView(SLUG, GROWTH, "trades_replacement", world.tables, world.store, FACTS, NOW);
    expect(view?.pairs.map((p) => [p.status, p.beforeShown, p.afterShown, p.reasons ?? null])).toEqual([
      ["photo_off", true, false, null],
      ["caption", true, true, ["record"]],
      ["showing", true, true, null],
    ]);
  });
});

describe("owner gallery: the real-owner gate follows the INV-14 conditions (#66)", () => {
  it("opens the photo link: U2 and U7 are met on the delivered link email (#66), and G1 is met by the gallery takedown ledger (#133)", async () => {
    expect(REAL_OWNER_LINK_CONDITIONS).toEqual({ u2WatchedReplyTo: true, u7RecommendedLinkEmail: true, g1GalleryTakedownLedger: true });
    const { world } = setup();
    const view = await ownerGalleryView(SLUG, GROWTH, "trades_replacement", world.tables, world.store);
    expect(view?.photoLinkOn).toBe(realOwnerConditionsMet());
    expect(view?.photoLinkOn).toBe(true);
  });
});
