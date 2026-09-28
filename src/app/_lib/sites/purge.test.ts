import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { claimOwnerIfUnowned } from "@/app/_lib/accounts/claim-owner";
import { TEST_BACKEND } from "@/app/_lib/testing/store-backend";
import { fakeDb } from "@/lib/providers/db";
import type { Db } from "@/lib/providers/db/types";
import {
  PURGE_RETENTION_DAYS,
  PreviewPurgeUnavailableError,
  PurgeOptionsError,
  purgeBlockers,
  runPreviewPurge,
  type PreviewPurgeTable,
  type PurgeEvidence,
} from "./purge";
import { NOW, PROTECTED, assertGuardHolds, makeFilesFixture, snapshot, writeProspect, writeSubscription, type FilesFixture } from "./purge-guard.suite";

// INV-10 and ADR-0014 condition 2, files mode and the entry point. The
// database half is purge.pg.test.ts.

const files = (fx: FilesFixture) => ({ backend: "files" as const, filesRoots: fx.roots, now: () => NOW });

describe("purgeBlockers, the TypeScript mirror of tenant_purge_blockers", () => {
  const base: PurgeEvidence = { tenantStatus: "preview", customDomain: null, ownerOnTenant: false, subscription: null };

  it("an unclaimed preview with no subscription has no blocker", () => {
    expect(purgeBlockers(base)).toEqual([]);
  });

  it("names every protected state with 0019's labels", () => {
    expect(purgeBlockers({ ...base, tenantStatus: "paused" })).toEqual(["status:paused"]);
    expect(purgeBlockers({ ...base, tenantStatus: "live" })).toEqual(["status:live"]);
    expect(purgeBlockers({ ...base, customDomain: "example.com" })).toEqual(["custom_domain"]);
    expect(purgeBlockers({ ...base, ownerOnTenant: true })).toEqual(["owner"]);
    const sub = {
      state: "active" as const,
      accountId: "acct_1",
      ownerEmail: null,
      claimedAt: null,
      receipts: 1,
      processedEventKeys: 0,
      activeSessionId: null,
      startedAt: null,
      publishedAt: null,
    };
    expect(purgeBlockers({ ...base, subscription: sub })).toEqual(["subscription:active", "claim", "billing_history"]);
  });

  it("the retention window is INV-10's 90 days", () => {
    expect(PURGE_RETENTION_DAYS).toBe(90);
  });
});

describe("files mode", () => {
  let fx: FilesFixture;
  beforeEach(() => {
    fx = makeFilesFixture();
  });
  afterEach(() => fx.cleanup());

  it("is a dry run by default and a dry run writes nothing", async () => {
    writeProspect(fx, "expired-one", 120);
    writeProspect(fx, "expired-two", 95, false);
    writeProspect(fx, "young-one", 30);
    writeSubscription(fx, "claimed-one", { state: "claimed", ownerEmail: "o@example.com" });
    writeProspect(fx, "claimed-one", 120);
    const before = snapshot(fx.dir);

    const report = await runPreviewPurge({}, files(fx));

    expect(report.mode).toBe("dry_run");
    expect(report.rows.map((r) => [r.slug, r.outcome])).toEqual([
      ["expired-one", "would_purge"],
      ["expired-two", "would_purge"],
    ]);
    expect(snapshot(fx.dir)).toEqual(before);
    expect(existsSync(fx.roots.purgesRoot)).toBe(false);
  });

  it("anything but execute: true exactly is a dry run", async () => {
    writeProspect(fx, "expired-one", 120);
    const before = snapshot(fx.dir);
    for (const execute of ["true", 1, "yes", null] as unknown[]) {
      const report = await runPreviewPurge({ execute: execute as boolean }, files(fx));
      expect(report.mode).toBe("dry_run");
    }
    expect(snapshot(fx.dir)).toEqual(before);
  });

  it("execute purges an expired unclaimed preview, writes one audit record naming it by hash, and touches nothing else", async () => {
    writeProspect(fx, "expired-one", 120);
    writeProspect(fx, "young-one", 89);
    writeSubscription(fx, "expired-one", { state: "none", receipts: [], processedEventKeys: [] });
    const suppression = snapshot(fx.suppressionRoot);

    const report = await runPreviewPurge({ execute: true }, files(fx));

    expect(report.mode).toBe("execute");
    expect(report.counts).toEqual({ would_purge: 0, purged: 1, skipped: 0, failed: 0 });
    expect(existsSync(join(fx.roots.prospectsRoot, "expired-one"))).toBe(false);
    expect(existsSync(join(fx.roots.sitesRoot, "expired-one"))).toBe(false);
    expect(existsSync(join(fx.roots.prospectsRoot, "young-one"))).toBe(true);
    expect(existsSync(join(fx.roots.sitesRoot, "young-one"))).toBe(true);
    // The empty subscription record and the suppression tree are not the purge's.
    expect(existsSync(join(fx.roots.subscriptionsRoot, "expired-one.json"))).toBe(true);
    expect(snapshot(fx.suppressionRoot)).toEqual(suppression);

    const audits = readdirSync(fx.roots.purgesRoot);
    expect(audits).toHaveLength(1);
    const audit = JSON.parse(readFileSync(join(fx.roots.purgesRoot, audits[0]!), "utf8")) as Record<string, unknown>;
    expect(audit.slugSha256).toBe(createHash("sha256").update("expired-one").digest("hex"));
    expect(audit.retentionDays).toBe(90);
    expect(audit.sitesDeleted).toBe(1);
    expect(JSON.stringify(audit)).not.toContain("expired-one");
  });

  it("the guard refuses every protected state the files backend can see, under execute", async () => {
    await assertGuardHolds(fx);
  });

  it("claimed, subscribed and canceled tenants are not even candidates; claim or billing evidence under none is skipped by name", async () => {
    for (const c of PROTECTED) {
      writeProspect(fx, c.slug, 120);
      writeSubscription(fx, c.slug, c.record);
    }
    const report = await runPreviewPurge({ limit: 500 }, files(fx));
    const bySlug = new Map(report.rows.map((r) => [r.slug, r]));
    for (const slug of ["p-claimed", "p-active", "p-past-due", "p-canceled"]) expect(bySlug.has(slug), slug).toBe(false);
    for (const c of PROTECTED.filter((p) => p.slug.startsWith("p-none-") || p.slug === "p-unreadable")) {
      expect(bySlug.get(c.slug)?.outcome, c.slug).toBe("skipped");
      expect(bySlug.get(c.slug)?.reasons, c.slug).toContain(c.label);
    }
  });

  it("honours the limit, oldest window first", async () => {
    writeProspect(fx, "b-older", 200);
    writeProspect(fx, "a-newer", 100);
    const report = await runPreviewPurge({ limit: 1 }, files(fx));
    expect(report.rows.map((r) => r.slug)).toEqual(["b-older"]);
  });
});

describe.skipIf(TEST_BACKEND !== "files")("files mode, a real claim past the window (ADR-0014 condition 2 parity)", () => {
  let fx: FilesFixture;
  const KEYS = ["NORTHLIGHT_SUBSCRIPTIONS_DIR", "NORTHLIGHT_ACCOUNTS_DIR"] as const;
  const saved: Partial<Record<(typeof KEYS)[number], string | undefined>> = {};
  beforeEach(() => {
    fx = makeFilesFixture();
    for (const k of KEYS) saved[k] = process.env[k];
    process.env.NORTHLIGHT_SUBSCRIPTIONS_DIR = fx.roots.subscriptionsRoot;
    process.env.NORTHLIGHT_ACCOUNTS_DIR = join(fx.dir, "accounts");
  });
  afterEach(() => {
    for (const k of KEYS) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
    fx.cleanup();
  });

  it("the claim flow takes a would-purge preview out of the purge, even under execute", async () => {
    writeProspect(fx, "claimed-late", 200);
    expect((await runPreviewPurge({}, files(fx))).rows.map((r) => r.outcome)).toEqual(["would_purge"]);

    const result = await claimOwnerIfUnowned({ slug: "claimed-late", email: "owner@example.com", accountId: "acct_claimer" });
    expect(result.ok).toBe(true);

    const report = await runPreviewPurge({ execute: true }, files(fx));
    expect(report.rows).toEqual([]);
    expect(existsSync(join(fx.roots.prospectsRoot, "claimed-late"))).toBe(true);
    expect(existsSync(fx.roots.purgesRoot)).toBe(false);
  });
});

describe("the entry point", () => {
  it("refuses a limit outside 1 to 500", async () => {
    for (const limit of [0, 501, 1.5, -1]) {
      await expect(runPreviewPurge({ limit }, { backend: "files" })).rejects.toBeInstanceOf(PurgeOptionsError);
    }
  });

  it("postgres mode refuses when the db provider carries no previewPurge, and reads nothing", async () => {
    // Built without the member, whatever the provider carries today.
    const { previewPurge: _omitted, ...rest } = fakeDb() as Db & { previewPurge?: unknown };
    void _omitted;
    const db = rest as Db;
    await expect(runPreviewPurge({ execute: true }, { backend: "postgres", db: () => db })).rejects.toBeInstanceOf(
      PreviewPurgeUnavailableError,
    );
  });

  it("postgres mode hands the provider a dry run by default and execute only when asked", async () => {
    const calls: { execute: boolean; limit: number }[] = [];
    const previewPurge: PreviewPurgeTable = {
      run: async (args) => {
        calls.push(args);
        return [{ tenantId: "t1", slug: "old", purgeAfter: "2026-01-01T00:00:00.000Z", outcome: args.execute ? "purged" : "would_purge", reasons: [] }];
      },
    };
    const db = Object.assign(fakeDb(), { previewPurge }) as Db;
    const dry = await runPreviewPurge({}, { backend: "postgres", db: () => db });
    const real = await runPreviewPurge({ execute: true, limit: 3 }, { backend: "postgres", db: () => db });
    expect(calls).toEqual([
      { execute: false, limit: 25 },
      { execute: true, limit: 3 },
    ]);
    expect(dry.counts.would_purge).toBe(1);
    expect(real.counts.purged).toBe(1);
  });
});
