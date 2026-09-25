import { describe, expect, it } from "vitest";
import { facts } from "@/app/_lib/ops/testing";
import { loadProspect, readFailure, readStoredSite, saveProspect, writeFailure, writeStoredSite, beginGeneration, isGenerating } from "@/app/_lib/sites/store";
import { emptySubscription, loadSubscription, saveSubscription } from "@/app/_lib/billing/store";
import { getOrCreateAccount } from "@/app/_lib/accounts/store";
import { createSession, readSession } from "@/app/_lib/accounts/session";
import type { Db } from "@/lib/providers/db";
import { resolveServableVariant } from "@/app/_lib/media/serve";
import { placeStockPhoto } from "@/app/_lib/media/stock-store";
import { stockTablesFrom } from "@/app/_lib/media/stock-tables";
import { approvedLibraryPhoto } from "@/app/_lib/media/testing";
import { ensureTenant } from "@/app/_lib/testing/store-backend";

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

export function defineTenantIsolationSuite(
  label: string,
  roots: () => { prospectsRoot: string; sitesRoot: string; subscriptionsRoot: string },
  /** The `Db` holding the stock tables: the store's in postgres mode (fake or scratch), a fresh fake in files mode, where the library does not exist. */
  stockDb: () => Db,
): void {
  describe(`tenant isolation at the store layer (${label}): slug A never reads slug B`, () => {
    async function seedB(): Promise<void> {
      const r = roots();
      await saveProspect({ slug: B, facts: facts({ displayName: "Bravo Roofing", email: "owner@bravo.example" }) }, r);
      await writeStoredSite(B, { pages: { "/": "<html>bravo</html>" }, generation }, r);
      await saveProspect({ slug: `${B}-failed`, facts: facts({ displayName: "Bravo Failed" }) }, r);
      await writeFailure(`${B}-failed`, { error: "bravo's error", at: "2026-09-21T00:00:00.000Z" }, r);
      await saveSubscription(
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
      await saveSubscription({ ...emptySubscription(A), state: "claimed", ownerEmail: "owner@alpha.example" }, { subscriptionsRoot: r.subscriptionsRoot });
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
  });
}
