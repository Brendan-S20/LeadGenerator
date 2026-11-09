import { describe, expect, it } from "vitest";
import { fakeDb, NORTH_ORG_NAME } from "./index";
import { OWNER_GALLERY_MAX_PAIRS } from "./owner-gallery";

/** `fakeDb().ownerGallery` holds 0041's rules, as the postgres table does. */

const AT = new Date("2026-10-29T12:00:00.000Z");
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const act = { setBy: "acct_test", at: AT };

async function db() {
  const d = fakeDb();
  const orgId = await d.organizations.getIdByName(NORTH_ORG_NAME);
  await d.tenants.insert({ orgId: orgId!, slug: "one" });
  await d.tenants.insert({ orgId: orgId!, slug: "two" });
  return d;
}

describe("fakeDb ownerGallery (0041)", () => {
  it("appends in order, keyed by tenant, and an unknown slug lists nothing", async () => {
    const d = await db();
    await d.ownerGallery.add("one", { beforeMediaId: id(1), afterMediaId: id(2), caption: "First job", ...act });
    await d.ownerGallery.add("one", { beforeMediaId: id(3), afterMediaId: id(4), caption: "Second job", ...act });
    expect((await d.ownerGallery.list("one")).map((p) => [p.caption, p.position, p.slug])).toEqual([
      ["First job", 0, "one"],
      ["Second job", 1, "one"],
    ]);
    expect(await d.ownerGallery.list("two")).toEqual([]);
    expect(await d.ownerGallery.list("nobody")).toEqual([]);
    await expect(d.ownerGallery.add("nobody", { beforeMediaId: id(5), afterMediaId: id(6), caption: "x", ...act })).rejects.toMatchObject({ kind: "not_found" });
  });

  it("refuses a photo in two pairs, the same photo twice, a bad caption, and a pair past the cap", async () => {
    const d = await db();
    await d.ownerGallery.add("one", { beforeMediaId: id(1), afterMediaId: id(2), caption: "First job", ...act });
    await expect(d.ownerGallery.add("one", { beforeMediaId: id(2), afterMediaId: id(9), caption: "x", ...act })).rejects.toMatchObject({ kind: "conflict" });
    await expect(d.ownerGallery.add("one", { beforeMediaId: id(7), afterMediaId: id(7), caption: "x", ...act })).rejects.toMatchObject({ kind: "invalid_request" });
    await expect(d.ownerGallery.add("one", { beforeMediaId: id(7), afterMediaId: id(8), caption: "a\nb", ...act })).rejects.toMatchObject({ kind: "invalid_request" });
    // The other tenant may use the same ids: the rule is per tenant.
    await d.ownerGallery.add("two", { beforeMediaId: id(1), afterMediaId: id(2), caption: "Their job", ...act });
    for (let n = 1; n < OWNER_GALLERY_MAX_PAIRS; n++) {
      await d.ownerGallery.add("one", { beforeMediaId: id(100 + n), afterMediaId: id(200 + n), caption: `Job ${n}`, ...act });
    }
    await expect(d.ownerGallery.add("one", { beforeMediaId: id(300), afterMediaId: id(301), caption: "x", ...act })).rejects.toMatchObject({ kind: "conflict" });
  });

  it("recaptions, reorders and removes only this tenant's pairs", async () => {
    const d = await db();
    const a = await d.ownerGallery.add("one", { beforeMediaId: id(1), afterMediaId: id(2), caption: "A", ...act });
    const b = await d.ownerGallery.add("one", { beforeMediaId: id(3), afterMediaId: id(4), caption: "B", ...act });
    expect(await d.ownerGallery.setCaption("two", a.id, "theirs", act)).toBeNull();
    expect((await d.ownerGallery.setCaption("one", a.id, "A2", act))?.caption).toBe("A2");
    expect(await d.ownerGallery.setOrder("one", [b.id], act)).toBe(false);
    expect(await d.ownerGallery.setOrder("one", [b.id, b.id], act)).toBe(false);
    expect(await d.ownerGallery.setOrder("one", [b.id, a.id], act)).toBe(true);
    expect((await d.ownerGallery.list("one")).map((p) => p.caption)).toEqual(["B", "A2"]);
    expect(await d.ownerGallery.remove("two", a.id)).toBe(false);
    expect(await d.ownerGallery.remove("one", a.id)).toBe(true);
    expect((await d.ownerGallery.list("one")).map((p) => p.caption)).toEqual(["B"]);
  });

  it("listForOps reads every tenant's pairs, by slug and then the owner's order", async () => {
    const d = await db();
    await d.ownerGallery.add("two", { beforeMediaId: id(1), afterMediaId: id(2), caption: "Their job", ...act });
    const a = await d.ownerGallery.add("one", { beforeMediaId: id(1), afterMediaId: id(2), caption: "First job", ...act });
    const b = await d.ownerGallery.add("one", { beforeMediaId: id(3), afterMediaId: id(4), caption: "Second job", ...act });
    await d.ownerGallery.setOrder("one", [b.id, a.id], act);
    expect((await d.ownerGallery.listForOps()).map((p) => [p.slug, p.caption])).toEqual([
      ["one", "Second job"],
      ["one", "First job"],
      ["two", "Their job"],
    ]);
    await d.ownerGallery.remove("one", a.id);
    expect((await d.ownerGallery.listForOps()).map((p) => p.caption)).toEqual(["Second job", "Their job"]);
  });
});
