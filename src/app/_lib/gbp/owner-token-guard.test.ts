import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Compliance finding 4 on PR #147, closed by the manager model (Brendan,
 * 2026-11-10): production code can no longer obtain or persist the signing
 * owner's own OAuth token, which carries owner powers over every location
 * that owner manages. The owner OAuth helpers stay in the adapter for
 * CustomerReady's own manager account, set up by hand outside the app; no
 * application file may call them.
 */

const SRC = join(process.cwd(), "src");
const APP = join(SRC, "app");
const OWNER_OAUTH = /\b(exchangeCode|authorizationUrl|encryptToken|decryptToken|readTokenKey|revokeToken)\b/;

function files(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) files(path, out);
    else if (/\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(path);
  }
  return out;
}

describe("no owner token in production (finding 4, INV-5)", () => {
  it("the owner-token connect path is gone", () => {
    expect(existsSync(join(APP, "_lib/gbp/connect.ts"))).toBe(false);
  });

  it("no application file calls the owner OAuth or token-encryption helpers", () => {
    const offenders = files(APP)
      .filter((f) => OWNER_OAUTH.test(readFileSync(f, "utf8")))
      .map((f) => relative(SRC, f));
    expect(offenders).toEqual([]);
  });

  it("a connection row has no token field", () => {
    const store = readFileSync(join(APP, "_lib/gbp/store.ts"), "utf8");
    const iface = store.slice(store.indexOf("export interface GbpConnection {"), store.indexOf("}", store.indexOf("export interface GbpConnection {")));
    expect(iface).not.toMatch(/token|scope/i);
    expect(iface).toMatch(/readonly inviteId: string;/);
  });

  it("the guard bites: a planted call is caught", () => {
    expect(OWNER_OAUTH.test('const t = await exchangeCode(oauth, code);')).toBe(true);
  });
});
