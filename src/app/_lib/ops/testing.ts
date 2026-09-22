import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { BusinessFacts } from "@/lib/schemas/site";
import { writeFailure, writeStoredSite, type GenerationRecord } from "@/app/_lib/sites/store";
import { emptySubscription, saveSubscription, type SubscriptionRecord } from "@/app/_lib/billing/store";
import { writeInterestRecord, type InterestRecord } from "@/app/api/interest/store";
import { writeOutbox, type EmailMessage } from "@/lib/providers/email";
import type { OpsRoots } from "./roots";

/**
 * Fixture builders for the back house's tests. Not a test file itself, so it
 * never runs on its own; same pattern as `confirm/testing.ts`.
 *
 * Every store that has a writer is written through that writer:
 * `writeStoredSite`, `writeFailure`, `saveSubscription`, `writeInterestRecord`
 * and `writeOutbox`. That is the point of this module rather than a folder of
 * hand written JSON. A console test that builds its own file layout proves
 * only that the console can read the console's idea of the layout; going
 * through the real writers means a change to either side breaks the test,
 * which is what a reader-over-someone-else's-store needs.
 *
 * The prospect store is the exception and has no writer at all: it is operator
 * input, read only from every code path in the app (see
 * `data/prospects/README.md`), so `writeProspect` composes its `facts.json`
 * here.
 */

export interface OpsFixture {
  roots: OpsRoots;
  dir: string;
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
  return { roots, dir, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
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

/** Writes `data/prospects/<slug>/facts.json`. Pass `raw` to write something
 * unparseable on purpose, which is how the unreadable-record path is tested. */
export function writeProspect(
  roots: OpsRoots,
  slug: string,
  options: { facts?: BusinessFacts; raw?: string; plan?: unknown } = {},
): void {
  const dir = join(roots.prospectsRoot, slug);
  mkdirSync(dir, { recursive: true });
  if (options.raw !== undefined) {
    writeFileSync(join(dir, "facts.json"), options.raw, "utf8");
  } else {
    writeFileSync(join(dir, "facts.json"), JSON.stringify(options.facts ?? facts(), null, 2), "utf8");
  }
  if (options.plan !== undefined) {
    writeFileSync(join(dir, "plan.json"), JSON.stringify(options.plan, null, 2), "utf8");
  }
}

/** A prospect directory with no `facts.json` in it, which the store treats as
 * not a record at all. */
export function writeEmptyProspectDir(roots: OpsRoots, slug: string): void {
  mkdirSync(join(roots.prospectsRoot, slug), { recursive: true });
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

export function writeSite(
  roots: OpsRoots,
  slug: string,
  options: { pages?: Record<string, string>; generation?: GenerationRecord } = {},
): void {
  writeStoredSite(
    slug,
    {
      pages: options.pages ?? { "/": "<!doctype html><html lang=\"en\"></html>", "/services": "<!doctype html>" },
      generation: options.generation ?? generationRecord(),
    },
    { prospectsRoot: roots.prospectsRoot, sitesRoot: roots.sitesRoot },
  );
}

export function writeSiteFailure(roots: OpsRoots, slug: string, error = "QA gate failed"): void {
  writeFailure(
    slug,
    { error, at: "2026-09-22T10:00:08.123Z" },
    { prospectsRoot: roots.prospectsRoot, sitesRoot: roots.sitesRoot },
  );
}

/** A site directory that exists with neither output file in it: what a
 * generation in progress looks like from outside the process. */
export function writePartialSite(roots: OpsRoots, slug: string): void {
  mkdirSync(join(roots.sitesRoot, slug), { recursive: true });
}

export function writeSubscription(roots: OpsRoots, record: Partial<SubscriptionRecord> & { slug: string }): void {
  saveSubscription({ ...emptySubscription(record.slug), ...record }, { subscriptionsRoot: roots.subscriptionsRoot });
}

export function writeInterest(roots: OpsRoots, record: InterestRecord): void {
  writeInterestRecord(record, { interestRoot: roots.interestRoot });
}

export function writeOutboxMessage(roots: OpsRoots, message: EmailMessage, sentAt: string, id: string): void {
  writeOutbox(message, { dir: roots.outboxRoot, now: () => new Date(sentAt), idFactory: () => id });
}
