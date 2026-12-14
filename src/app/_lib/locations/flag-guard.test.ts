import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { GBP_ENABLED } from "@/app/_lib/gbp/flag";
import { REVIEW_REPLIES_LIVE } from "@/app/_lib/review-replies/flag";
import { SMS_TEXT_BACK_LIVE } from "@/app/_lib/sms/flag";
import { GROWTH_SMS_ALERTS_LIVE } from "@/app/_lib/growth-sms/flag";
import { CALL_TRACKING_LIVE } from "@/app/_lib/call-tracking/flag";
import { LOCATIONS_LIVE } from "./flag";

/**
 * Issue #71, dark: LOCATIONS_LIVE is false, no production file passes a test
 * override to an entry point, /account reads the view only behind the flag,
 * and only the postgres store (over 0044, applied Nov 9, 2026) touches the
 * location tables, reached only through the flag-checked entry points.
 */

const ROOT = process.cwd();
const SRC = join(ROOT, "src");
/** A call to an entry point whose arguments (up to the statement's end) pass `enabled`, `store` or `now`. */
const OVERRIDE_CALL = /\b(?:ownerLocationsView|saveSecondLocation|saveMainProfileId|serveLocationPage)\([^;]*\b(?:enabled|store|now)\s*:/;

function files(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      if (name === "node_modules" || name === "__fixtures__") continue;
      files(path, out);
    } else if (/\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name)) {
      out.push(path);
    }
  }
  return out;
}

describe("locations stay dark", () => {
  it("every switch is off in code", () => {
    expect(LOCATIONS_LIVE).toBe(false);
    expect(GBP_ENABLED).toBe(false);
    expect(REVIEW_REPLIES_LIVE).toBe(false);
    expect(SMS_TEXT_BACK_LIVE).toBe(false);
    expect(GROWTH_SMS_ALERTS_LIVE).toBe(false);
    expect(CALL_TRACKING_LIVE).toBe(false);
  });

  it("no production caller passes an override", () => {
    const offenders: string[] = [];
    for (const file of files(SRC)) {
      const rel = relative(SRC, file).split("\\").join("/");
      if (rel.startsWith("app/_lib/locations/")) continue;
      const text = readFileSync(file, "utf8");
      if (OVERRIDE_CALL.test(text) || /setLocationsStoreForTests|setLocationServeDepsForTests/.test(text)) offenders.push(rel);
    }
    expect(offenders).toEqual([]);
  });

  it("/account reads the view only behind LOCATIONS_LIVE, and both actions check it first", () => {
    const page = readFileSync(join(SRC, "app/control/account/page.tsx"), "utf8");
    expect(page).toMatch(/const locationsView = LOCATIONS_LIVE \? await ownerLocationsView\(/);
    expect(page.match(/ownerLocationsView\(/g)).toHaveLength(1);
    const actions = readFileSync(join(SRC, "app/control/account/locations-actions.ts"), "utf8");
    expect(actions.match(/if \(!LOCATIONS_LIVE\) back\("off"\);/g)).toHaveLength(2);
  });

  it("only the postgres store touches the location tables, and only flag-checked entry points reach it", () => {
    const store = readFileSync(join(SRC, "app/_lib/locations/store.ts"), "utf8");
    expect(store).toMatch(/selectDataBackend\(\) === "postgres" \? databaseStore\(\)/);
    const tableUsers: string[] = [];
    const storeUsers: string[] = [];
    const pgUsers: string[] = [];
    for (const file of files(SRC)) {
      const rel = relative(SRC, file).split("\\").join("/");
      const text = readFileSync(file, "utf8");
      if (/from\((?:"business_locations"|"location_events"|BUSINESS_LOCATIONS_TABLE|LOCATION_EVENTS_TABLE)\)/.test(text)) tableUsers.push(rel);
      if (/\blocationsStore\b/.test(text) && rel !== "app/_lib/locations/store.ts") storeUsers.push(rel);
      if (/\bpostgresLocationsStore\b/.test(text) && rel !== "app/_lib/locations/store-postgres.ts") pgUsers.push(rel);
    }
    expect(tableUsers).toEqual(["app/_lib/locations/store-postgres.ts"]);
    expect(storeUsers.sort()).toEqual(["app/_lib/locations/owner.ts", "app/_lib/locations/period.ts", "app/_lib/locations/serve.ts"]);
    expect(readFileSync(join(SRC, "app/_lib/locations/period.ts"), "utf8")).toMatch(/LOCATIONS_LIVE \? extraLocationsFrom\(locationsStore\(\)\)/);
    expect(pgUsers).toEqual(["app/_lib/locations/store.ts"]);
  });

  it("the public location step checks LOCATIONS_LIVE before any read, and the tenant route passes no deps", () => {
    const serve = readFileSync(join(SRC, "app/_lib/locations/serve.ts"), "utf8");
    const body = serve.slice(serve.indexOf("export async function serveLocationPage("));
    expect(body.split("\n")[1]).toMatch(/^\s*if \(!deps\.enabled\) return null;$/);
    expect(serve).toMatch(/enabled: LOCATIONS_LIVE,/);
    expect(serve).not.toMatch(/from\("(?:gbp_connections|business_locations)"\)|@\/app\/_lib\/gbp/);
    const route = readFileSync(join(SRC, "app/site/[[...path]]/route.ts"), "utf8");
    expect(route.match(/serveLocationPage\([^)]*\)/g)).toEqual(["serveLocationPage(slug, activePath, home)"]);
  });

  it("no env file sets the flag", () => {
    for (const name of readdirSync(ROOT).filter((f) => f.startsWith(".env"))) {
      expect(readFileSync(join(ROOT, name), "utf8"), name).not.toMatch(/LOCATIONS_LIVE/);
    }
  });
});
