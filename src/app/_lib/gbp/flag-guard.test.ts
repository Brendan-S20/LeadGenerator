import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { GBP_ENABLED } from "./flag";

/**
 * Keeper review item 5 (PR #147): only tests may pass `enabled`. Every gbp
 * entry point takes `enabled?: boolean` so a test can drive it with the flag
 * off in code; production must always fall through to `GBP_ENABLED`, which
 * is false. This scans every non-test source file.
 */

const SRC = join(process.cwd(), "src");
const ENTRY_POINTS = /\b(finishConnect|syncProfile|syncReviews|liveProofFeed)\b/;
/** Files that define the entry points (and their deps types), not call them. */
const DEFINITIONS = new Set(["app/_lib/gbp/connect.ts", "app/_lib/gbp/sync.ts", "app/_lib/gbp/feed.ts"]);
/**
 * The only shapes `enabled` may take inside a definition: an optional field,
 * a fallback to the flag, or `disconnect` removing it, since an owner can
 * always take access back (INV-5).
 */
const ALLOWED_IN_DEFINITION = [/readonly enabled\?: boolean;/, /enabled\?: boolean;/, /\(deps\.enabled \?\? GBP_ENABLED\)/, /\(args\.enabled \?\? GBP_ENABLED\)/, /Omit<ConnectDeps, "oauth" \| "enabled">/];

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
   * Keeper follow-up 1: `gbpFor` swaps the adapter finishConnect reads the
   * location and account with. A production caller passing one could stand in
   * a permissive adapter for the real check, so it is tests-only like
   * `enabled`, the definition may only fall back to the live adapter, and the
   * flag is tested before the adapter is ever built.
   */
  it("no production file that calls a gbp entry point passes gbpFor", () => {
    const offenders: string[] = [];
    for (const file of sourceFiles(SRC)) {
      const rel = relative(SRC, file).split("\\").join("/");
      if (DEFINITIONS.has(rel) || rel === "app/_lib/gbp/testing.ts") continue;
      const text = readFileSync(file, "utf8");
      if (ENTRY_POINTS.test(text) && /\bgbpFor\s*:/.test(text)) offenders.push(rel);
    }
    expect(offenders).toEqual([]);
  });

  it("connect.ts only reads gbpFor as a fallback to the live adapter, after the flag check", () => {
    const text = readFileSync(join(SRC, "app/_lib/gbp/connect.ts"), "utf8");
    const code = text.split("\n").filter((l) => !/^\s*(\*|\/\/|\/\*\*)/.test(l));
    const uses = code.filter((l) => /\bgbpFor\b/.test(l));
    expect(uses.length).toBeGreaterThan(0);
    for (const line of uses) {
      expect(/readonly gbpFor\?: \(accessToken: string\) => GbpProvider;/.test(line) || /\(deps\.gbpFor \?\? \(\(token: string\) => httpGbpProvider\(/.test(line), line.trim()).toBe(true);
    }
    const body = text.slice(text.indexOf("export async function finishConnect"));
    const flag = body.indexOf("(deps.enabled ?? GBP_ENABLED)");
    expect(flag).toBeGreaterThan(-1);
    expect(flag).toBeLessThan(body.indexOf("deps.gbpFor"));
  });

  it("the gbpFor guard bites: a planted production call is caught", () => {
    const planted = 'import { finishConnect } from "./connect";\nawait finishConnect(args, { store, oauth, tokenKey, gbpFor: () => permissive });\n';
    expect(ENTRY_POINTS.test(planted) && /\bgbpFor\s*:/.test(planted)).toBe(true);
  });

  it("with the flag off, a swapped adapter is never built or called", async () => {
    const { finishConnect } = await import("./connect");
    const { memoryGbpStore } = await import("./store");
    const { OAUTH, REF, SLUG, googleAuth, tokenKey } = await import("./testing");
    let built = 0;
    const auth = googleAuth();
    const result = await finishConnect(
      { tenantSlug: SLUG, grantedBy: "acct_owner", code: "4/code", ref: REF, classes: ["profile_info"], allowDraftCopy: true },
      {
        store: memoryGbpStore(),
        oauth: OAUTH,
        tokenKey: tokenKey(),
        fetchImpl: auth.fetchImpl,
        gbpFor: () => {
          built++;
          throw new Error("must not be built while GBP_ENABLED is false");
        },
      },
    );
    expect(result).toEqual({ ok: false, reason: "disabled" });
    expect(built).toBe(0);
    expect(auth.calls).toEqual([]);
  });
});
