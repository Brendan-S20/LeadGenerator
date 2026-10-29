import { describe, expect, it } from "vitest";
import { ownerVariantPath } from "@/lib/providers/storage/paths";
import { resolveOwnerGalleryThumbnail } from "./thumbnail";
import { galleryWorld } from "./testing";

/** Issue #66: the owner sees only their own approved, live photos, by session slug. */

const WEBP = new Uint8Array([...Buffer.from("RIFF"), 0, 0, 0, 0, ...Buffer.from("WEBP"), 1, 2, 3]);

function setup() {
  const world = galleryWorld();
  const reads: string[] = [];
  const bytes = {
    async read({ path }: { tenantId: string; path: string }) {
      reads.push(path);
      return { contentType: "image/webp", bytes: WEBP };
    },
  };
  return { world, reads, deps: { tables: world.tables, bytes } };
}

describe("resolveOwnerGalleryThumbnail", () => {
  it("serves the 640 WebP of the session's own approved photo", async () => {
    const { world, reads, deps } = setup();
    const mine = world.photo("mine", "job1_before");
    const out = await resolveOwnerGalleryThumbnail("mine", mine, deps as never);
    expect(out.kind).toBe("ok");
    const row = await world.tables.ownerMedia.getById("mine", mine);
    expect(reads).toEqual([ownerVariantPath(row!.storagePath, 640, "webp")]);
  });

  it("refuses another tenant's photo, a pending, withdrawn or revoked one, and a malformed id, before any read", async () => {
    const { world, reads, deps } = setup();
    const theirs = world.photo("theirs", "job1_before");
    const pending = world.photo("mine", "job1_before", { status: "pending" });
    const withdrawn = world.photo("mine", "job1_after");
    world.withdraw(withdrawn);
    const revoked = world.photo("mine", "job2_after");
    world.revoke(revoked);
    for (const id of [theirs, pending, withdrawn, revoked, "../../etc", "x"]) {
      expect((await resolveOwnerGalleryThumbnail("mine", id, deps as never)).kind, id).toBe("not_found");
    }
    expect(reads).toEqual([]);
  });

  it("a storage failure is unavailable, never a leak", async () => {
    const { world, deps } = setup();
    const mine = world.photo("mine", "job1_before");
    const failing = { ...deps, bytes: { read: async () => Promise.reject(new Error("bucket down")) } };
    expect(await resolveOwnerGalleryThumbnail("mine", mine, failing as never)).toEqual({ kind: "unavailable" });
  });
});
