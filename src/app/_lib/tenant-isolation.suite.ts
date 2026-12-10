import { describe, expect, it, vi } from "vitest";
import { facts } from "@/app/_lib/ops/testing";
import { loadProspect, readFailure, readStoredSite, saveProspect, writeFailure, writeStoredSite, beginGeneration, isGenerating } from "@/app/_lib/sites/store";
import { emptySubscription, loadSubscription, overwriteSubscription } from "@/app/_lib/billing/store";
import { getOrCreateAccount } from "@/app/_lib/accounts/store";
import { createSession, readSession } from "@/app/_lib/accounts/session";
import type { Db } from "@/lib/providers/db";
import { resolveServableVariant } from "@/app/_lib/media/serve";
import { placeStockPhoto } from "@/app/_lib/media/stock-store";
import { stockTablesFrom } from "@/app/_lib/media/stock-tables";
import { approvedLibraryPhoto } from "@/app/_lib/media/testing";
import { ensureTenant } from "@/app/_lib/testing/store-backend";
import { fakeOwnerBytesStore } from "@/lib/providers/storage";
import { handlePhotoLinkRequest } from "@/app/_lib/photos/handler";
import { mintPhotoLink, type TenantFacts } from "@/app/_lib/photos/link";
import { ownerMasterPath, photoTablesFrom } from "@/app/_lib/photos/tables";
import { approvePhotos } from "@/app/_lib/photos/review";
import { fixedRandom, formPost, photoWorld, sendOwnerPhotos, stepPost, syntheticImage } from "@/app/_lib/photos/testing";
import { MediaPath } from "@/app/_lib/media/serve";
import { photoLinkDigest } from "@/app/_lib/photos/token";

const photoLinkDigestOf = (token: string): string => photoLinkDigest(token) as string;

/**
 * The application-level tenant isolation case ADR-0017 adds to the tenant
 * isolation test. With accounts outside Supabase Auth, the service-role key
 * backs every store and RLS does not arbitrate the request path; isolation
 * rests on every tenant-scoped store call being keyed by its slug. So: a
 * store call for slug A never returns slug B's rows, whatever B holds.
 *
 * Not a test file: run by `tenant-isolation.test.ts` (files, or the fake under
 * DATA_BACKEND=postgres) and `tenant-isolation.pg.test.ts` (scratch Postgres).
 * The caller installs the backing before each test.
 */

const A = "alpha-roofing";
const B = "bravo-roofing";

const generation = {
  channel: "fixture-replay",
  costUsd: 0.01,
  ms: 5,
  startedAt: "2026-09-21T00:00:00.000Z",
  finishedAt: "2026-09-21T00:00:00.005Z",
  qa: { passed: true, metrics: { words: 10, readingGrade: 5, sections: 1 }, findings: [] },
};

// Real file and image work per test (up to ~0.6s idle); the 5s default fails on a loaded machine (#559).
const ISOLATION_TIMEOUTS = { testTimeout: 60_000, hookTimeout: 30_000 } as const;

export function defineTenantIsolationSuite(
  label: string,
  roots: () => { prospectsRoot: string; sitesRoot: string; subscriptionsRoot: string },
  /** The `Db` holding the stock tables: the store's in postgres mode (fake or scratch), a fresh fake in files mode, where the library does not exist. */
  stockDb: () => Db,
): void {
  vi.setConfig(ISOLATION_TIMEOUTS);
  describe(`tenant isolation at the store layer (${label}): slug A never reads slug B`, () => {
    async function seedB(): Promise<void> {
      const r = roots();
      await saveProspect({ slug: B, facts: facts({ displayName: "Bravo Roofing", email: "owner@bravo.example" }) }, r);
      await writeStoredSite(B, { pages: { "/": "<html>bravo</html>" }, generation }, r);
      await saveProspect({ slug: `${B}-failed`, facts: facts({ displayName: "Bravo Failed" }) }, r);
      await writeFailure(`${B}-failed`, { error: "bravo's error", at: "2026-09-21T00:00:00.000Z" }, r);
      await overwriteSubscription(
        { ...emptySubscription(B), state: "claimed", ownerEmail: "owner@bravo.example", claimedAt: "2026-09-21T00:00:00.000Z" },
        { subscriptionsRoot: r.subscriptionsRoot },
      );
    }

    it("prospect, site, failure and generating reads for A see none of B", async () => {
      await seedB();
      const r = roots();
      expect(await loadProspect(A, r)).toBeNull();
      expect(await readStoredSite(A, r)).toBeNull();
      expect(await readFailure(A, r)).toBeNull();
      expect(await isGenerating(A, r)).toBe(false);

      await saveProspect({ slug: A, facts: facts({ displayName: "Alpha Roofing" }) }, r);
      await beginGeneration(B, { channel: "configured", startedAt: "2026-09-21T00:00:00.000Z" }, r);
      expect((await loadProspect(A, r))?.facts.displayName).toBe("Alpha Roofing");
      expect(await readStoredSite(A, r)).toBeNull();
      expect(await isGenerating(A, r)).toBe(false);

      await writeStoredSite(A, { pages: { "/": "<html>alpha</html>" }, generation }, r);
      expect((await readStoredSite(A, r))?.pages).toEqual({ "/": "<html>alpha</html>" });
      expect((await readStoredSite(B, r))?.pages).toEqual({ "/": "<html>bravo</html>" });
    });

    it("a subscription read for A is A's own or empty, never B's", async () => {
      await seedB();
      const r = roots();
      await saveProspect({ slug: A, facts: facts({ displayName: "Alpha Roofing" }) }, r);
      expect(await loadSubscription(A, { subscriptionsRoot: r.subscriptionsRoot })).toEqual(emptySubscription(A));
      await overwriteSubscription({ ...emptySubscription(A), state: "claimed", ownerEmail: "owner@alpha.example" }, { subscriptionsRoot: r.subscriptionsRoot });
      expect((await loadSubscription(A, { subscriptionsRoot: r.subscriptionsRoot })).ownerEmail).toBe("owner@alpha.example");
      expect((await loadSubscription(B, { subscriptionsRoot: r.subscriptionsRoot })).ownerEmail).toBe("owner@bravo.example");
    });

    it("a session carries the one tenant it was created for", async () => {
      await seedB();
      const r = roots();
      await saveProspect({ slug: A, facts: facts({ displayName: "Alpha Roofing" }) }, r);
      const owner = await getOrCreateAccount("owner@bravo.example");
      const session = await createSession({ accountId: owner.id, email: owner.email, slug: B });
      const read = await readSession(session.id);
      expect(read?.slug).toBe(B);
      expect(read?.slug).not.toBe(A);
    });

    it("stock media: listBySlug for A never returns B's rows, and A's host cannot resolve B's media id to bytes", async () => {
      const db = stockDb();
      const tables = stockTablesFrom(db);
      await ensureTenant(A, db);
      await ensureTenant(B, db);
      const shared = "5b0a7c1e-2d3f-4a5b-8c6d-7e8f9a0b1c2d";
      const onlyB = "0a0a7c1e-2d3f-4a5b-8c6d-7e8f9a0b1c2d";
      await approvedLibraryPhoto(tables, shared);
      await approvedLibraryPhoto(tables, onlyB, { subjectId: "sunrise-clouds", altText: "Clouds lit by a sunrise." });
      const env = { NODE_ENV: "production" };

      // B holds two rows, A none yet.
      const b1 = (await placeStockPhoto(B, shared, { tables, env })).media;
      const b2 = (await placeStockPhoto(B, onlyB, { tables, env })).media;
      expect(await tables.stockMedia.listBySlug(A)).toEqual([]);

      // A places the same library photo: its own row, a different media id.
      const a1 = (await placeStockPhoto(A, shared, { tables, env })).media;
      expect(a1.id).not.toBe(b1.id);
      const aRows = await tables.stockMedia.listBySlug(A);
      expect(aRows.map((r) => r.id)).toEqual([a1.id]);
      expect(aRows.every((r) => r.slug === A)).toBe(true);
      const bRows = await tables.stockMedia.listBySlug(B);
      expect(bRows.map((r) => r.id).sort()).toEqual([b1.id, b2.id].sort());
      expect(bRows.every((r) => r.slug === B)).toBe(true);

      // The /_media resolver keys on the host's slug: B's ids never reach a read on A's host.
      const reads: string[] = [];
      const bytes = {
        read: async (path: string) => {
          reads.push(path);
          return null;
        },
      };
      for (const id of [b1.id, b2.id]) {
        expect(await resolveServableVariant(A, { mediaId: id, width: 1280, format: "webp" }, { tables, bytes })).toEqual({ kind: "not_found" });
      }
      expect(reads).toEqual([]);
      // A's own id does reach the store, so the refusal above is the tenant key.
      await resolveServableVariant(A, { mediaId: a1.id, width: 1280, format: "webp" }, { tables, bytes });
      expect(reads).toEqual([`stock-photos/${shared}/1280.webp`]);
    });

    it("owner photo links: every photo namespace keyed by A misses B's link, grant and photo, and B's link writes only under B", async () => {
      const db = stockDb();
      await ensureTenant(A, db);
      await ensureTenant(B, db);
      await db.tenants.updatePreview(B, { businessName: "Bravo Roofing", vertical: "trades_replacement" });
      const accounts: Record<string, string> = { [A]: "acct_isolation00000000000000a", [B]: "acct_isolation00000000000000b" };
      for (const id of Object.values(accounts)) await db.accounts.insert({ id, email: `${id}@example.test` });
      const tenantA = (await db.tenants.getBySlug(A))?.id as string;
      const tenantB = (await db.tenants.getBySlug(B))?.id as string;
      const tables = photoTablesFrom(db);
      const tenant: TenantFacts = {
        exists: async (slug) => (await db.tenants.getBySlug(slug)) !== null,
        subscription: async (slug) => ({ state: "active", accountId: accounts[slug] ?? null }),
        pack: async (slug) => (await db.tenants.getBySlug(slug))?.vertical ?? null,
        businessName: async (slug) => (await db.tenants.getBySlug(slug))?.businessName ?? null,
      };
      const bytes = fakeOwnerBytesStore();

      const minted = await mintPhotoLink(B, { tables, tenant, random: fixedRandom(11) });
      if (minted.kind !== "minted") throw new Error(minted.kind);
      const send = (req: Request) => handlePhotoLinkRequest(req, minted.token, () => ({ tables, tenant, bytes: () => bytes }));
      expect((await send(stepPost(minted.token, "agree"))).status).toBe(200);
      expect((await send(formPost(minted.token, "crew", await syntheticImage("jpeg", 1200, 900, 70)))).status).toBe(200);
      const [photo] = await tables.ownerMedia.listByRequest(B, minted.requestId);
      if (!photo) throw new Error("B's photo did not land");
      expect(photo.tenantId).toBe(tenantB);
      expect([...bytes.objects.keys()].every((k) => k.startsWith(`owner-photos/${tenantB}/`))).toBe(true);

      // Keyed by A, nothing of B's is found, and nothing of B's moves.
      expect(await tables.sitePhotoGrants.getById(A, photo.consentGrantId)).toBeNull();
      expect(await tables.ownerMedia.getById(A, photo.id)).toBeNull();
      expect(await tables.ownerMedia.findByContentSha256(A, photo.contentSha256)).toBeNull();
      expect(await tables.ownerMedia.listByRequest(A, minted.requestId)).toEqual([]);
      expect(await tables.ownerMedia.countLive(A)).toBe(0);
      const at = "2026-09-25T12:00:00.000Z";
      await expect(tables.photoRequests.markDone(A, minted.requestId, at)).rejects.toThrow();
      await expect(tables.photoRequests.attachGrant(A, minted.requestId, photo.consentGrantId)).rejects.toThrow();
      await expect(tables.ownerMedia.markWithdrawn(A, photo.id, { withdrawnBy: "Op Erator", at })).rejects.toThrow();
      expect(await tables.photoRequests.revokeOpen(A, at)).toEqual({ revoked: 0 });
      await expect(
        tables.ownerMedia.insertPending(A, {
          id: "9a9a9a9a-9a9a-4a9a-8a9a-9a9a9a9a9a9a",
          slot: "crew",
          storagePath: ownerMasterPath(tenantA, "9a9a9a9a-9a9a-4a9a-8a9a-9a9a9a9a9a9a"),
          altText: "A crew",
          consentGrantId: photo.consentGrantId,
          photoRequestId: minted.requestId,
          width: 1200,
          height: 900,
          bytes: 1000,
          contentSha256: "a".repeat(64),
          clientUploadId: null,
        }),
      ).rejects.toThrow();
      expect(await tables.ownerMedia.countLive(A)).toBe(0);
      expect((await tables.ownerMedia.getById(B, photo.id))?.reviewStatus).toBe("pending");
      expect((await tables.photoRequests.getByTokenSha256(photoLinkDigestOf(minted.token)))?.completedAt).toBeNull();
    });

    it("owner photo review (slice B): approve, reject, the site_photos ledger and the owner /_media path keyed by A never reach B", async () => {
      // Over the photo state: the db provider does not carry the review
      // tables yet (photos/review-tables.ts, the join point). When it does,
      // this case moves onto stockDb() with the rest.
      const world = photoWorld();
      const a = await sendOwnerPhotos(world, "alpha-roofing", ["crew"]);
      const b = await sendOwnerPhotos(world, "beta-plumbing", ["crew"]);
      const deps = { tables: world.tables, review: world.review, bytes: world.bytes, now: () => world.now };
      const at = world.now.toISOString();

      // A's approve and reject cannot move B's photo, and never touch its bytes.
      expect(await approvePhotos("alpha-roofing", [b.ids.crew!], "Op Erator", deps)).toMatchObject({ moved: [], missing: [b.ids.crew] });
      await expect(world.review.ownerReview.approve("alpha-roofing", b.ids.crew!, { reviewedBy: "Op Erator", at })).rejects.toThrow();
      await expect(world.review.ownerReview.reject("alpha-roofing", b.ids.crew!, { reviewedBy: "Op Erator", at })).rejects.toThrow();
      const rowB = world.state.media.find((m) => m.id === b.ids.crew)!;
      expect(rowB.reviewStatus).toBe("pending");
      expect(world.bytes.get(rowB.storagePath)).not.toBeNull();

      await approvePhotos("beta-plumbing", [b.ids.crew!], "Op Erator", deps);
      await approvePhotos("alpha-roofing", [a.ids.crew!], "Op Erator", deps);
      expect((await world.review.ownerReview.listByStatus("alpha-roofing", "approved")).map((r) => r.id)).toEqual([a.ids.crew]);

      // The ledger: A cannot write on B's grant, read B's rows, or stamp them.
      await expect(
        world.review.siteActions.insert("alpha-roofing", {
          id: "7a7a7a7a-7a7a-4a7a-8a7a-7a7a7a7a7a7a",
          consentGrantId: b.grantId,
          action: "site_photos.promote",
          target: null,
          payload: {},
          performedAt: at,
        }),
      ).rejects.toThrow();
      const rowOfB = await world.review.siteActions.insert("beta-plumbing", {
        id: "7b7b7b7b-7b7b-4b7b-8b7b-7b7b7b7b7b7b",
        consentGrantId: b.grantId,
        action: "site_photos.promote",
        target: null,
        payload: {},
        performedAt: at,
      });
      expect(await world.review.siteActions.listBySlug("alpha-roofing")).toEqual([]);
      await expect(world.review.siteActions.markNotified("alpha-roofing", rowOfB.id, at)).rejects.toThrow();
      expect((await world.review.siteActions.listBySlug("beta-plumbing"))[0]?.notifiedAt).toBeNull();

      // The serve path: B's approved photo is not found from A's host key.
      const owner = { owner: { tables: world.tables, bytes: world.bytes } };
      const path = MediaPath.parse({ mediaId: b.ids.crew, file: "640.webp" });
      expect((await resolveServableVariant("alpha-roofing", path, owner)).kind).toBe("not_found");
      expect((await resolveServableVariant("beta-plumbing", path, owner)).kind).toBe("ok");
    });
  });
}
