import { describe, expect, it } from "vitest";
import { DISALLOWED_PATHS, MARKETING_ORIGIN } from "./_lib/crawl";
import robots from "./robots";

/** Issue #26: the control host's robots.txt. */
describe("robots.txt on the control host", () => {
  const out = robots();
  const rules = Array.isArray(out.rules) ? out.rules : [out.rules];

  it("one rule for every crawler: allow the site, disallow the private paths", () => {
    expect(rules).toHaveLength(1);
    expect(rules[0]).toEqual({
      userAgent: "*",
      allow: "/",
      disallow: ["/account", "/ops", "/checkout", "/claim", "/api", "/confirm/receipt"],
    });
    expect(DISALLOWED_PATHS).toEqual(["/account", "/ops", "/checkout", "/claim", "/api", "/confirm/receipt"]);
  });

  it("points at the sitemap on the product domain", () => {
    expect(MARKETING_ORIGIN).toBe("https://customerready.app");
    expect(out.sitemap).toBe("https://customerready.app/sitemap.xml");
  });

  it("SG5 and issue #43: nothing under the sample gallery is disallowed, so a crawler can read each noindex", () => {
    const disallow = rules.flatMap((r) => (Array.isArray(r.disallow) ? r.disallow : r.disallow ? [r.disallow] : []));
    for (const path of ["/samples", "/samples/kettlebrook-roofing", "/samples/kettlebrook-roofing/roof-repair"]) {
      expect(disallow.some((d) => path.startsWith(d)), path).toBe(false);
    }
  });

  it("the marketing pages are not caught by a disallow prefix", () => {
    for (const path of ["/", "/privacy", "/terms", "/start", "/samples", "/confirm", "/confirm/details"]) {
      expect(DISALLOWED_PATHS.some((d) => path.startsWith(d)), path).toBe(false);
    }
  });
});
