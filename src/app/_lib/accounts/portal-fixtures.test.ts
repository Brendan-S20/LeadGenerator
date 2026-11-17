import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { fixtureSignInAllowed, LIVE_ENV_NAMES, PORTAL_FIXTURES } from "./portal-fixtures";

/** Issue #172: the local fixture sign-in opens only under a local, files-mode `next dev`. */

const LOCAL = { NODE_ENV: "development", DATA_BACKEND: "files" };

describe("fixtureSignInAllowed", () => {
  it("allows a local files-mode next dev with no hosted variable", () => {
    expect(fixtureSignInAllowed(LOCAL)).toBe(true);
  });

  it("refuses production, test and an unset NODE_ENV", () => {
    expect(fixtureSignInAllowed({ ...LOCAL, NODE_ENV: "production" })).toBe(false);
    expect(fixtureSignInAllowed({ ...LOCAL, NODE_ENV: "test" })).toBe(false);
    expect(fixtureSignInAllowed({ DATA_BACKEND: "files" })).toBe(false);
  });

  it("refuses unless the files backend is named explicitly", () => {
    expect(fixtureSignInAllowed({ NODE_ENV: "development" })).toBe(false);
    expect(fixtureSignInAllowed({ ...LOCAL, DATA_BACKEND: "postgres" })).toBe(false);
  });

  it.each(LIVE_ENV_NAMES)("refuses with %s present", (name) => {
    expect(fixtureSignInAllowed({ ...LOCAL, [name]: "set" })).toBe(false);
  });

  it("signs in only as the two fixture slugs, with addresses that receive nothing", () => {
    for (const f of Object.values(PORTAL_FIXTURES)) {
      expect(f.slug).toMatch(/^fixture-portal-/);
      expect(f.email).toMatch(/@example\.invalid$/);
    }
  });
});

describe("the route", () => {
  it("answers 404 under vitest, whatever it is asked", async () => {
    const { GET } = await import("@/app/control/account/fixture-sign-in/route");
    for (const as of ["pending", "clear", "vandenberg-roofing", ""]) {
      const res = await GET(new NextRequest(`http://localhost/account/fixture-sign-in?as=${as}`));
      expect(res.status).toBe(404);
      expect(res.headers.getSetCookie()).toEqual([]);
    }
  });
});
