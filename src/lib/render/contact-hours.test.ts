import { describe, expect, it } from "vitest";
import { loadSampleFixture } from "@/lib/pipeline/fixture-samples";
import { THEME_IDS } from "@/lib/design/themes";
import { renderSite } from "./html";

/**
 * Issue #314: two sample contact pages headed "Phone and hours" showed only
 * the shop clock, while the same page says the phone is answered longer.
 * The phone-answer window must sit beside the hours, and the shorter clock
 * must be named as shop hours, never presented alone as the phone hours.
 * Cobbanridge states no separate phone window, so its table stays bare.
 */

function contactHtml(slug: string, themeId: string = THEME_IDS[0]): string {
  const s = loadSampleFixture(slug);
  return renderSite({
    facts: s.facts,
    plan: { ...s.plan, theme: themeId as (typeof THEME_IDS)[number] },
    pages: s.pages,
    activePath: "/contact",
    siteUrl: "https://preview.invalid",
    ...(s.proof ? { proof: s.proof } : {}),
  });
}

/** The right-hand column of the contact grid: the hours and what sits with them. */
function hoursColumn(html: string): string {
  const grid = html.match(/<div class="contact-grid"><div>[\s\S]*?<\/div><div>([\s\S]*?)<\/div><\/div>/);
  expect(grid, "contact grid").not.toBeNull();
  return grid?.[1] ?? "";
}

describe("sample contact pages: phone window beside the shop hours (#314)", () => {
  it.each([
    ["tessaloma-plumbing", "We answer the phone from 6\u00a0a.m. to 10\u00a0p.m., seven days a week.", "7 am to 6 pm"],
    ["halvernook-heating-cooling", "We answer the phone from 7\u00a0a.m. to 9\u00a0p.m., seven days a week.", "7 am to 5 pm"],
  ])("%s keeps the phone window with the hours and names the table shop hours", (slug, window, shopClock) => {
    expect(contactHtml(slug)).toContain('<p class="eyebrow">Phone and hours</p>');
    for (const themeId of THEME_IDS) {
      const html = contactHtml(slug, themeId);
      const column = hoursColumn(html);
      expect(column).toContain(`<p class="answer-window">${window}`);
      expect(column).toContain(shopClock);
      expect(column).toMatch(/<table class="hours"><caption>Shop hours<\/caption>/);
      // The window comes before the table, so the shop clock is never read first as the phone hours.
      expect(column.indexOf("answer-window")).toBeLessThan(column.indexOf('<table class="hours"'));
    }
  });

  it("cobbanridge-roofing, with no separate phone window, keeps its hours as the one clock", () => {
    const column = hoursColumn(contactHtml("cobbanridge-roofing"));
    expect(column).toMatch(/^<table class="hours"><tbody>/);
    expect(column).not.toContain("answer-window");
    expect(column).not.toContain("Shop hours");
    expect(column).toContain("7:30 am to 5:30 pm");
  });
});
