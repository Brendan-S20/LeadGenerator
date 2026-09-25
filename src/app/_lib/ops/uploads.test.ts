import { describe, expect, it } from "vitest";
import { handlePhotoLinkRequest } from "@/app/_lib/photos/handler";
import { mintPhotoLink } from "@/app/_lib/photos/link";
import { fixedRandom, formPost, photoWorld, stepPost, syntheticImage } from "@/app/_lib/photos/testing";
import { loadPendingUploadsForOps } from "./uploads";
import { stateOwnerMediaOpsReads } from "./uploads-reads";

// /ops/uploads' loader: pending owner photos per tenant, metadata only.

describe("loadPendingUploadsForOps", () => {
  it("groups pending photos by tenant, carries no path, digest or grant, and leaves out withdrawn ones", async () => {
    const world = photoWorld();
    for (const [slug, fill, width] of [
      ["beta-plumbing", 2, 1300],
      ["alpha-roofing", 1, 1200],
    ] as const) {
      const minted = await mintPhotoLink(slug, { tables: world.tables, tenant: world.tenant, random: fixedRandom(fill) });
      if (minted.kind !== "minted") throw new Error(minted.kind);
      const send = (req: Request) => handlePhotoLinkRequest(req, minted.token, () => world.deps());
      await send(stepPost(minted.token, "agree"));
      const slot = slug === "alpha-roofing" ? "crew" : "truck";
      expect((await send(formPost(minted.token, slot, await syntheticImage("jpeg", width, 900)))).status).toBe(200);
    }
    await world.tables.ownerMedia.markWithdrawn("beta-plumbing", world.state.media[0]?.id as string, { withdrawnBy: "Op Erator", at: world.now.toISOString() });

    const view = await loadPendingUploadsForOps({ backend: "files", reads: stateOwnerMediaOpsReads(() => world.state) });
    if (view.state !== "ready") throw new Error(view.state);
    expect(view.total).toBe(1);
    expect(view.tenants.map((t) => t.slug)).toEqual(["alpha-roofing"]);
    const row = view.tenants[0]?.photos[0];
    expect(Object.keys(row ?? {}).sort()).toEqual(["bytes", "createdAt", "height", "mediaId", "photoRequestId", "reviewStatus", "slot", "slug", "width"]);
    expect(row).toMatchObject({ slot: "crew", width: 1200, height: 900, reviewStatus: "pending" });
  });

  it("says not wired when the database adapter carries no owner media reads", async () => {
    const { fakeDb } = await import("@/lib/providers/db");
    const { setStoreDbForTests } = await import("@/app/_lib/data-backend");
    const db = fakeDb() as unknown as Record<string, unknown>;
    const withoutOwner = { ...db, ownerMedia: undefined };
    setStoreDbForTests(withoutOwner as never);
    try {
      expect(await loadPendingUploadsForOps({ backend: "postgres" })).toEqual({ state: "not_wired" });
    } finally {
      setStoreDbForTests(null);
    }
  });
});
