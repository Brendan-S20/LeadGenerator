import { describe, expect, it } from "vitest";
import { readySamples } from "@/app/control/samples/_lib/build";
import { loadSampleFixture } from "@/lib/pipeline/fixture-samples";
import { THEME_IDS } from "@/lib/design/themes";
import { holdClock, renderSite } from "./html";

/**
 * Issue #332: a visitor on a sample page reads a broken clock in the body: "Phones
 * answered 7" and then "a.m. to 9 p.m.", or "before 6" and then "p.m.", or
 * a contact lead that ends "to 5:30" and starts the next line "p.m."
 * The headline clock is already held. This keeps each clock word whole in
 * body prose. The promise-row value stays a normal space. The words and the
 * prices stay as stored. Shop-hour tables stay "7 am", which is the ruled format.
 */

function page(slug: string, activePath: string, themeId: string = THEME_IDS[0]): string {
  const s = loadSampleFixture(slug);
  return renderSite({
    facts: s.facts,
    plan: { ...s.plan, theme: themeId as (typeof THEME_IDS)[number] },
    pages: s.pages,
    activePath,
    siteUrl: "https://preview.invalid",
    ...(s.proof ? { proof: s.proof } : {}),
  });
}

function h1(html: string): string {
  return html.match(/<h1>([^<]*)<\/h1>/)?.[1] ?? "";
}

describe("body copy keeps a clock word whole", () => {
  it("joins the number to a.m. or p.m., including the minute of 5:30, and still allows a break at to", () => {
    expect(holdClock("Phones answered 7 a.m. to 9 p.m.")).toBe("Phones answered 7\u00a0a.m. to 9\u00a0p.m.");
    expect(holdClock("Call us on weekdays from 7:30 a.m. to 5:30 p.m., or Saturday from 8 a.m. to noon.")).toBe(
      "Call us on weekdays from 7:30\u00a0a.m. to 5:30\u00a0p.m., or Saturday from 8\u00a0a.m. to noon.",
    );
    expect(holdClock("A typical house runs $9,500 to $17,000.")).toBe("A typical house runs $9,500 to $17,000.");
    expect(holdClock("Phones answered 7\u00a0a.m. to 9\u00a0p.m.")).toBe("Phones answered 7\u00a0a.m. to 9\u00a0p.m.");
  });

  it("holds the home-page hours sentences and the price line, keeps the headline clock, and leaves the promise row as normal spaces", () => {
    const tessaloma = page("tessaloma-plumbing", "/");
    const halvernook = page("halvernook-heating-cooling", "/");
    expect(tessaloma).toContain("<p>Emergency calls only. Phones answered 6\u00a0a.m. to 10\u00a0p.m.</p>");
    expect(tessaloma).toContain("<p>$89 on weekdays before 6\u00a0p.m. and $160 in the evening or on Sunday. That covers the first half hour.</p>");
    const served = readySamples().find((s) => s.slug === "tessaloma-plumbing")!.pages["/"] as string;
    expect(served).toContain('<span class="p-includes">$89 on weekdays before 6\u00a0p.m. and $160 in the evening or on Sunday</span>');
    expect(halvernook).toContain("<p>No-heat calls only. Phones answered 7\u00a0a.m. to 9\u00a0p.m.</p>");
    expect(halvernook).toContain("<p>Yes, for no-heat calls. We answer the phone from 7\u00a0a.m. to 9\u00a0p.m., seven days a week.</p>");
    expect(h1(tessaloma)).toBe("Water on the floor? We answer from 6\u00a0a.m. to 10\u00a0p.m.");
    expect(h1(halvernook)).toBe("No heat? We answer from 7\u00a0a.m. to 9\u00a0p.m.");
    expect(tessaloma).toContain("<strong>6 a.m. to 10 p.m.</strong>");
    expect(halvernook).toContain("<strong>7 a.m. to 9 p.m.</strong>");
  });

  it("holds the Cobbanridge contact lead, on every theme", () => {
    const lead = "Call us on weekdays from 7:30\u00a0a.m. to 5:30\u00a0p.m., or Saturday from 8\u00a0a.m. to noon.";
    for (const themeId of THEME_IDS) {
      const html = page("cobbanridge-roofing", "/contact", themeId);
      expect(html, themeId).toContain(`<p class="lead">${lead}</p>`);
      expect(h1(html)).toBe("Ask for an estimate");
    }
  });
});
