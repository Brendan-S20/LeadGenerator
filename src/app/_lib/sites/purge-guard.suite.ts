import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { expect } from "vitest";
import { runPreviewPurge } from "./purge";
import type { FilesPurgeRoots } from "./purge-files";

/**
 * Shared test body for the files-mode purge guard (ADR-0014 condition 2,
 * INV-10). Not a test file: imported by `purge.test.ts`, which expects it to
 * pass, and by `purge-guard.mutation.test.ts`, which removes the guard and
 * expects it to fail.
 */

export const NOW = new Date("2026-12-31T12:00:00.000Z");
const DAY_MS = 24 * 60 * 60 * 1000;

export interface FilesFixture {
  readonly dir: string;
  readonly roots: FilesPurgeRoots;
  /** A sibling tree standing in for the suppression store: the purge must never touch it. */
  readonly suppressionRoot: string;
  cleanup(): void;
}

export function makeFilesFixture(): FilesFixture {
  const dir = mkdtempSync(join(tmpdir(), "nl-purge-"));
  const roots: FilesPurgeRoots = {
    prospectsRoot: join(dir, "prospects"),
    sitesRoot: join(dir, "sites"),
    subscriptionsRoot: join(dir, "subscriptions"),
    purgesRoot: join(dir, "purges"),
  };
  const suppressionRoot = join(dir, "suppression");
  mkdirSync(suppressionRoot, { recursive: true });
  writeFileSync(join(suppressionRoot, "event-1.json"), JSON.stringify({ email: "gone@example.com", reason: "unsubscribe" }));
  return { dir, roots, suppressionRoot, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

/** A prospect record whose retention clock started `ageDays` before NOW, with a stored site. */
export function writeProspect(fx: FilesFixture, slug: string, ageDays: number, withSite = true): void {
  const pdir = join(fx.roots.prospectsRoot, slug);
  mkdirSync(pdir, { recursive: true });
  const facts = join(pdir, "facts.json");
  writeFileSync(facts, JSON.stringify({ displayName: slug }));
  const at = new Date(NOW.getTime() - ageDays * DAY_MS);
  utimesSync(facts, at, at);
  if (withSite) {
    const sdir = join(fx.roots.sitesRoot, slug);
    mkdirSync(sdir, { recursive: true });
    writeFileSync(join(sdir, "pages.json"), JSON.stringify({ "/": "<html></html>" }));
    writeFileSync(join(sdir, "generation.json"), JSON.stringify({ channel: "fixture-replay" }));
  }
}

export function writeSubscription(fx: FilesFixture, slug: string, record: Record<string, unknown> | string): void {
  mkdirSync(fx.roots.subscriptionsRoot, { recursive: true });
  const body = typeof record === "string" ? record : JSON.stringify({ slug, ...record });
  writeFileSync(join(fx.roots.subscriptionsRoot, `${slug}.json`), body);
}

/** Every file under the fixture, with its bytes, so "writes nothing" is a comparison, not a hope. */
export function snapshot(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (d: string) => {
    if (!existsSync(d)) return;
    for (const name of readdirSync(d)) {
      const p = join(d, name);
      if (statSync(p).isDirectory()) walk(p);
      else out[relative(dir, p)] = readFileSync(p, "utf8");
    }
  };
  walk(dir);
  return out;
}

const EMPTY_SUB = {
  state: "none",
  ownerEmail: null,
  accountId: null,
  claimedAt: null,
  tier: null,
  startedAt: null,
  billingAnchorDay: null,
  currentPeriodEnd: null,
  canceledAt: null,
  publishedAt: null,
  activeSessionId: null,
  processedEventKeys: [],
  receipts: [],
};

/**
 * Every protected shape the files backend can see, each on an expired
 * prospect that would otherwise go. Label is the blocker the guard must name.
 */
export const PROTECTED: readonly { slug: string; record: Record<string, unknown> | string; label: string }[] = [
  { slug: "p-claimed", record: { ...EMPTY_SUB, state: "claimed", ownerEmail: "o@example.com", claimedAt: "2026-09-01T00:00:00.000Z" }, label: "subscription:claimed" },
  { slug: "p-active", record: { ...EMPTY_SUB, state: "active", startedAt: "2026-09-01T00:00:00.000Z" }, label: "subscription:active" },
  { slug: "p-past-due", record: { ...EMPTY_SUB, state: "past_due", startedAt: "2026-09-01T00:00:00.000Z" }, label: "subscription:past_due" },
  { slug: "p-canceled", record: { ...EMPTY_SUB, state: "canceled", canceledAt: "2026-10-01T00:00:00.000Z" }, label: "subscription:canceled" },
  { slug: "p-none-owner", record: { ...EMPTY_SUB, ownerEmail: "o@example.com" }, label: "claim" },
  { slug: "p-none-account", record: { ...EMPTY_SUB, accountId: "acct_0123456789abcdef01234567" }, label: "claim" },
  { slug: "p-none-receipt", record: { ...EMPTY_SUB, receipts: [{ key: "k", type: "invoice.paid" }] }, label: "billing_history" },
  { slug: "p-none-events", record: { ...EMPTY_SUB, processedEventKeys: ["checkout.completed:cs_test_1:x"] }, label: "billing_history" },
  { slug: "p-none-session", record: { ...EMPTY_SUB, activeSessionId: "cs_live_1" }, label: "billing_history" },
  { slug: "p-unreadable", record: "{ not json", label: "subscription_unreadable" },
];

/**
 * Seeds every protected case plus one ordinary expired prospect, runs an
 * EXECUTE purge, and asserts the guard held: each protected tenant's
 * directories are intact and none is reported purged, while the ordinary one
 * goes. Throws (a failed expect) if the guard did not hold.
 */
export async function assertGuardHolds(fx: FilesFixture): Promise<void> {
  for (const c of PROTECTED) {
    writeProspect(fx, c.slug, 120);
    writeSubscription(fx, c.slug, c.record);
  }
  writeProspect(fx, "ordinary-expired", 120);

  const report = await runPreviewPurge({ execute: true, limit: 500 }, { backend: "files", filesRoots: fx.roots, now: () => NOW });

  for (const c of PROTECTED) {
    expect(existsSync(join(fx.roots.prospectsRoot, c.slug)), `${c.slug} prospect kept`).toBe(true);
    expect(existsSync(join(fx.roots.sitesRoot, c.slug)), `${c.slug} site kept`).toBe(true);
    const row = report.rows.find((r) => r.slug === c.slug);
    expect(row?.outcome ?? "not_a_candidate", `${c.slug} never purged`).not.toBe("purged");
    if (row) expect(row.reasons, c.slug).toContain(c.label);
  }
  expect(existsSync(join(fx.roots.prospectsRoot, "ordinary-expired"))).toBe(false);
  expect(report.rows.find((r) => r.slug === "ordinary-expired")?.outcome).toBe("purged");
}
