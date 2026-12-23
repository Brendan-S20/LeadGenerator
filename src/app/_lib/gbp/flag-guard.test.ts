import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { GBP_ENABLED } from "./flag";
import { growthPlan } from "@/app/_lib/gbp/testing";

/**
 * Keeper review item 5 (PR #147): only tests may pass `enabled`. Every gbp
 * entry point takes `enabled?: boolean` so a test can drive it with the flag
 * off in code; production must always fall through to `GBP_ENABLED`, which
 * is false. This scans every non-test source file.
 */

const SRC = join(process.cwd(), "src");
const ENTRY_POINTS =
  /\b(syncProfile|previewProfileSync|runDriftCheck|approveDriftItem|dismissDriftItem|syncReviews|liveProofFeed|recordInviteSent|recordOwnerInvite|pollManagerInvitations|disconnectManager|retryManagerRemovals|managerAccessOf|ownerManagerView|opsManagerView|ownerProfileSyncView|approveOwnerProfileSync|runGrowthReviewSync)\b/;
/** Files that define the entry points (and their deps types), not call them. */
const DEFINITIONS = new Set(["app/_lib/gbp/sync.ts", "app/_lib/gbp/drift.ts", "app/_lib/gbp/drift-decide.ts", "app/_lib/gbp/feed.ts", "app/_lib/gbp/manager.ts", "app/_lib/gbp/views.ts", "app/_lib/gbp/live-proof.ts", "app/_lib/gbp/profile-panel.ts", "app/_lib/gbp/review-refresh.ts"]);
/**
 * The only shapes `enabled` may take inside a definition: an optional field,
 * a fallback to the flag, or disconnect's deps removing it, since an owner
 * can always take access back (INV-5).
 */
const ALLOWED_IN_DEFINITION = [
  /readonly enabled\?: boolean;/,
  /enabled\?: boolean;/,
  /\(deps\.enabled \?\? gbpOn\((slug|tenantSlug|args\.tenantSlug|args\.connection\.tenantSlug|connection\.tenantSlug|i\.tenantSlug)\)\)/,
  /\(deps\.enabled \?\? gbpAnyOn\(\)\)/,
  /\(args\.enabled \?\? gbpOn\(args\.connection\?\.tenantSlug \?\? ""\)\)/,
  /const on = deps\.enabled \?\? (gbpOn\(slug\)|gbpAnyOn\(\));/,
  /\(slug\) => deps\.enabled \?\? gbpOn\(slug\)\)\.catch/,
  /\(i\) => deps\.enabled \?\? gbpOn\(i\.tenantSlug\)\)/,
  /const allowed = \(slug: string\) => deps\.enabled \?\? gbpOn\(slug\);/,
  /enabled: on,/,
  /deps: \{ enabled\?: boolean; store\?: GbpStore \| null; now\?: Date \} = \{\}/,
  /Omit<PollDeps, "enabled" \| "businessNameOf" \| "planOf">/,
  /deps: \{ enabled\?: boolean; store: GbpStore \| null(; now\?: Date)? \}/,
];

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      if (name === "node_modules" || name === "__fixtures__") continue;
      sourceFiles(path, out);
    } else if (/\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name) && !/\.data\.ts$/.test(name)) {
      out.push(path);
    }
  }
  return out;
}

describe("GBP_ENABLED cannot be bypassed outside tests (keeper item 5)", () => {
  it("the flag is false in code", () => {
    expect(GBP_ENABLED).toBe(false);
  });

  it("no production file that calls a gbp entry point passes `enabled`", () => {
    const offenders: string[] = [];
    for (const file of sourceFiles(SRC)) {
      const rel = relative(SRC, file).split("\\").join("/");
      if (DEFINITIONS.has(rel) || rel === "app/_lib/gbp/testing.ts") continue;
      const text = readFileSync(file, "utf8");
      if (ENTRY_POINTS.test(text) && /\benabled\s*:/.test(text)) offenders.push(rel);
    }
    expect(offenders).toEqual([]);
  });

  it("each definition only reads `enabled` as an optional field that falls back to the flag", () => {
    for (const rel of DEFINITIONS) {
      const text = readFileSync(join(SRC, rel), "utf8");
      const uses = text.split("\n").filter((line) => /\benabled\b/.test(line) && !/^\s*(\*|\/\/)/.test(line));
      expect(uses.length, rel).toBeGreaterThan(0);
      for (const line of uses) {
        expect(ALLOWED_IN_DEFINITION.some((re) => re.test(line)), `${rel}: ${line.trim()}`).toBe(true);
      }
    }
  });

  it("the guard bites: a planted production call with enabled: true is caught", () => {
    const planted = 'import { syncProfile } from "./sync";\nawait syncProfile(args, { enabled: true, store, gbp });\n';
    expect(ENTRY_POINTS.test(planted) && /\benabled\s*:/.test(planted)).toBe(true);
  });

  /**
   * Keeper follow-up 1, carried into the manager model: `adapters` swaps the
   * Google adapters the manager flow calls. A production caller passing one
   * could stand in a permissive fake for the real checks, so it is tests-only
   * like `enabled`, the definition may only fall back to the live adapters,
   * and the flag is tested before an adapter is ever built.
   */
  it("no production file that calls a gbp entry point passes adapters", () => {
    const offenders: string[] = [];
    for (const file of sourceFiles(SRC)) {
      const rel = relative(SRC, file).split("\\").join("/");
      if (DEFINITIONS.has(rel) || rel === "app/_lib/gbp/testing.ts") continue;
      const text = readFileSync(file, "utf8");
      if (ENTRY_POINTS.test(text) && /\badapters\s*:/.test(text)) offenders.push(rel);
    }
    expect(offenders).toEqual([]);
  });

  it("manager.ts only reads adapters as a fallback to the live adapters, after the flag check", () => {
    const text = readFileSync(join(SRC, "app/_lib/gbp/manager.ts"), "utf8");
    const code = text.split("\n").filter((l) => !/^\s*(\*|\/\/|\/\*\*)/.test(l));
    const uses = code.filter((l) => /\bdeps\.adapters\b|adapters\?:/.test(l));
    expect(uses.length).toBeGreaterThan(0);
    for (const line of uses) {
      expect(/readonly adapters\?: \(\) => ManagerAdapters;/.test(line) || /= lazyAdapters\(deps\.adapters\);/.test(line), line.trim()).toBe(true);
    }
    expect(text).toMatch(/\(built \?\?= \(make \?\? liveManagerAdapters\)\(\)\)/);
    const body = text.slice(text.indexOf("export async function pollManagerInvitations"));
    const flag = body.indexOf("(deps.enabled ?? gbpAnyOn())");
    expect(flag).toBeGreaterThan(-1);
    expect(flag).toBeLessThan(body.indexOf("lazyAdapters(deps.adapters)"));
  });

  it("the adapters guard bites: a planted production call is caught", () => {
    const planted = 'import { pollManagerInvitations } from "./manager";\nawait pollManagerInvitations({ store, adapters: () => permissive, businessNameOf });\n';
    expect(ENTRY_POINTS.test(planted) && /\badapters\s*:/.test(planted)).toBe(true);
  });

  it("with the flag off, a swapped adapter is never built or called", async () => {
    const { pollManagerInvitations, recordInviteSent } = await import("./manager");
    const { memoryGbpStore } = await import("./store");
    const { SLUG, namesOf } = await import("./testing");
    let built = 0;
    const adapters = () => {
      built++;
      throw new Error("must not be built while GBP_ENABLED is false");
    };
    const store = memoryGbpStore();
    expect(await recordInviteSent({ tenantSlug: SLUG, invitedBy: "owner:acct_owner", classes: ["profile_info"], allowDraftCopy: true }, { store })).toEqual({ ok: false, reason: "disabled" });
    expect(await pollManagerInvitations({ store, adapters, businessNameOf: namesOf(), planOf: growthPlan })).toEqual({ status: "disabled" });
    expect(built).toBe(0);
  });
});
