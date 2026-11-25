import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { BusinessFacts } from "@/lib/schemas/site";
import { fakeDb, type FakeDb } from "@/lib/providers/db";
import {
  beginGeneration,
  saveProspect,
  writeFailure,
  writeStoredSite,
  type GenerationRecord,
} from "@/app/_lib/sites/store";
import { emptySubscription, overwriteSubscription, type SubscriptionRecord } from "@/app/_lib/billing/store";
import { writeInterestRecord, type InterestRecord } from "@/app/api/interest/store";
import { writeOutbox, type EmailMessage } from "@/lib/providers/email";
import { setStoreDbForTests, storeDb } from "@/app/_lib/data-backend";
import { ensureTenant, TEST_BACKEND } from "@/app/_lib/testing/store-backend";
import type { OpsRoots } from "./roots";

/**
 * Fixture builders for the back house's tests. Not a test file itself, so it
 * never runs on its own; same pattern as `confirm/testing.ts`.
 *
 * Every store is written through its own writer: `saveProspect`,
 * `writeStoredSite`, `writeFailure`, `beginGeneration`, `saveSubscription`,
 * `writeInterestRecord` and `writeOutbox`. That is the point of this module
 * rather than a folder of hand written JSON. A console test that builds its
 * own layout proves only that the console can read the console's idea of the
 * layout; going through the real writers means a change to either side
 * breaks the test, which is what a reader-over-someone-else's-store needs.
 *
 * Both backends (ADR-0017). The fixture follows `DATA_BACKEND` for the run:
 * in files mode it is a temp directory, in postgres mode it is also a fresh
 * in-memory `fakeDb()` installed for the stores, removed by `cleanup`. The
 * helpers are async because the stores are. Two helpers write what a writer
 * would refuse, on purpose, to test the console's error rows: `writeProspect`
 * with `raw`, and `writeEmptyProspectDir`.
 */

export interface OpsFixture {
  roots: OpsRoots;
  dir: string;
  /** The fake the stores are reading in postgres mode; null in files mode. */
  db: FakeDb | null;
  cleanup: () => void;
}

export function makeOpsFixture(): OpsFixture {
  const dir = mkdtempSync(join(tmpdir(), "northlight-ops-"));
  const roots: OpsRoots = {
    prospectsRoot: join(dir, "prospects"),
    sitesRoot: join(dir, "sites"),
    subscriptionsRoot: join(dir, "subscriptions"),
    interestRoot: join(dir, "interest"),
    outboxRoot: join(dir, "outbox"),
  };
  const db = TEST_BACKEND === "postgres" ? fakeDb() : null;
  if (db) setStoreDbForTests(db);
  return {
    roots,
    dir,
    db,
    cleanup: () => {
      if (db) setStoreDbForTests(null);
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

export function facts(overrides: Partial<BusinessFacts> = {}): BusinessFacts {
  return {
    tenantId: "11111111-1111-4111-8111-111111111111",
    legalName: "Testbed Roofing LLC",
    displayName: "Testbed Roofing",
    city: "Ferndale",
    serviceArea: [],
    services: [],
    differentiators: [],
    licenses: [],
    certifications: [],
    ...overrides,
  } as BusinessFacts;
}

/**
 * Writes a prospect record through `saveProspect`. Pass `raw` to store
 * something unparseable on purpose, which is how the unreadable-record path is
 * tested: raw text in `facts.json` (files), or preview facts that fail the
 * schema (postgres, where a jsonb column cannot hold text that is not JSON).
 * `plan` records the industry pack: `plan.json` (files) or `tenants.vertical`.
 */
export async function writeProspect(
  roots: OpsRoots,
  slug: string,
  options: { facts?: BusinessFacts; raw?: string; plan?: unknown } = {},
): Promise<void> {
  if (TEST_BACKEND === "postgres") {
    if (options.raw !== undefined) {
      await ensureTenant(slug);
      await storeDb().tenants.updatePreview(slug, { previewFacts: { unparseable: options.raw } });
    } else {
      await saveProspect({ slug, facts: options.facts ?? facts() }, storeRootsOf(roots));
    }
    if (options.plan !== undefined) {
      const pack = (options.plan as { pack?: unknown }).pack;
      await storeDb().tenants.updatePreview(slug, { vertical: typeof pack === "string" ? pack : null });
    }
    return;
  }

  const dir = join(roots.prospectsRoot, slug);
  mkdirSync(dir, { recursive: true });
  if (options.raw !== undefined) {
    writeFileSync(join(dir, "facts.json"), options.raw, "utf8");
  } else {
    await saveProspect({ slug, facts: options.facts ?? facts() }, storeRootsOf(roots));
  }
  if (options.plan !== undefined) {
    writeFileSync(join(dir, "plan.json"), JSON.stringify(options.plan, null, 2), "utf8");
  }
}

/** A slug with no record behind it: a prospect directory with no `facts.json`
 * (files), or a tenants row with no preview facts (postgres). */
export async function writeEmptyProspectDir(roots: OpsRoots, slug: string): Promise<void> {
  if (TEST_BACKEND === "postgres") {
    await ensureTenant(slug);
    return;
  }
  mkdirSync(join(roots.prospectsRoot, slug), { recursive: true });
}

function storeRootsOf(roots: OpsRoots) {
  return { prospectsRoot: roots.prospectsRoot, sitesRoot: roots.sitesRoot };
}

export function generationRecord(overrides: Partial<GenerationRecord> = {}): GenerationRecord {
  return {
    channel: "handoff",
    costUsd: 0.0412,
    ms: 8123,
    startedAt: "2026-09-22T10:00:00.000Z",
    finishedAt: "2026-09-22T10:00:08.123Z",
    qa: { passed: true, metrics: { words: 640, readingGrade: 7.1, sections: 9 }, findings: [] },
    ...overrides,
  };
}

export async function writeSite(
  roots: OpsRoots,
  slug: string,
  options: { pages?: Record<string, string>; generation?: GenerationRecord } = {},
): Promise<void> {
  await ensureTenant(slug);
  await writeStoredSite(
    slug,
    {
      pages: options.pages ?? { "/": "<!doctype html><html lang=\"en\"></html>", "/services": "<!doctype html>" },
      generation: options.generation ?? generationRecord(),
    },
    storeRootsOf(roots),
  );
}

export async function writeSiteFailure(roots: OpsRoots, slug: string, error = "QA gate failed"): Promise<void> {
  await ensureTenant(slug);
  await writeFailure(slug, { error, at: "2026-09-22T10:00:08.123Z" }, storeRootsOf(roots));
}

/** A generation that started and has written neither outcome: the recorded
 * `generating` status (ADR-0017), not an inference from a half-written
 * directory. */
export async function writePartialSite(roots: OpsRoots, slug: string): Promise<void> {
  await ensureTenant(slug);
  await beginGeneration(slug, { channel: "handoff", startedAt: "2026-09-22T10:00:00.000Z" }, storeRootsOf(roots));
}

export async function writeSubscription(
  roots: OpsRoots,
  record: Partial<SubscriptionRecord> & { slug: string },
): Promise<void> {
  await ensureTenant(record.slug);
  if (TEST_BACKEND === "postgres" && record.accountId) {
    // subscriptions.account_id references accounts(id) in postgres mode.
    await storeDb().accounts.insert({ id: record.accountId, email: `${record.accountId}@accounts.test.invalid` });
  }
  await overwriteSubscription({ ...emptySubscription(record.slug), ...record }, { subscriptionsRoot: roots.subscriptionsRoot });
}

export async function writeInterest(roots: OpsRoots, record: InterestRecord): Promise<void> {
  await writeInterestRecord(record, { interestRoot: roots.interestRoot });
}

export function writeOutboxMessage(roots: OpsRoots, message: EmailMessage, sentAt: string, id: string): void {
  writeOutbox(message, { dir: roots.outboxRoot, now: () => new Date(sentAt), idFactory: () => id });
}
