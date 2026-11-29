import { describe, expect, it } from "vitest";
import { loadSampleFixture } from "@/lib/pipeline/fixture-samples";
import { THEME_IDS } from "@/lib/design/themes";
import { holdClock, renderSite } from "./html";

/**
 * Issue #330: the Tessaloma hero headline breaks after the hour. At a column
 * about 420–530px wide a visitor reads "answer from 6" and then "a.m. to 10
 * p.m." The proof-row wrap is #326. This only keeps each clock word whole
 * inside the h1. The words and the prices stay as stored.
 */

function home(slug: string, themeId: string = THEME_IDS[0]): string {
  const s = loadSampleFixture(slug);
  return renderSite({
    facts: s.facts,
    plan: { ...s.plan, theme: themeId as (typeof THEME_IDS)[number] },
    pages: s.pages,
    activePath: "/",
    siteUrl: "https://preview.invalid",
    ...(s.proof ? { proof: s.proof } : {}),
  });
}

function h1(html: string): string {
  return html.match(/<h1>([^<]*)<\/h1>/)?.[1] ?? "";
}

describe("hero headline keeps a clock word whole", () => {
  it("joins the number to a.m. or p.m. and still allows a break at to", () => {
    expect(holdClock("We answer from 6 a.m. to 10 p.m.")).toBe("We answer from 6\u00a0a.m. to 10\u00a0p.m.");
    expect(holdClock("A new shingle roof")).toBe("A new shingle roof");
  });

  it("holds the Tessaloma and Halvernook home headlines, on every theme", () => {
    const expected: Record<string, string> = {
      "tessaloma-plumbing": "Water on the floor? We answer from 6\u00a0a.m. to 10\u00a0p.m.",
      "halvernook-heating-cooling": "No heat? We answer from 7\u00a0a.m. to 9\u00a0p.m.",
    };
    for (const [slug, heading] of Object.entries(expected)) {
      for (const themeId of THEME_IDS) {
        expect(h1(home(slug, themeId)), `${slug} ${themeId}`).toBe(heading);
      }
    }
  });

  it("leaves the Tessaloma proof value and a clock-free headline alone", () => {
    const tessaloma = home("tessaloma-plumbing");
    expect(tessaloma).toContain("<strong>6 a.m. to 10 p.m.</strong>");
    expect(h1(home("cobbanridge-roofing"))).toBe("A new shingle roof, with the price range up front");
  });
});
