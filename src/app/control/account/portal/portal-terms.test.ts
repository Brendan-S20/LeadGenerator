import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ALL_TABS, FIXTURE_SLUG, portalFixtureBody, type FixtureKind } from "./portal-fixture";

/**
 * Issue #172, "No internal terms": every tab, for a TEST subscriber with
 * items pending and one with nothing pending, read as the owner reads it
 * (the visible text, not the markup), carries no slug, no id, no env var
 * name, no state code and no share token. Also: no Gallery and no Offers.
 */

function visibleText(kind: FixtureKind, tab: (typeof ALL_TABS)[number]): string {
  return renderToStaticMarkup(portalFixtureBody(kind, tab))
    .replace(/<style[^>]*>[\s\S]*?<\/style>/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ");
}

const STATE_CODES = [
  "past_due",
  "in_progress",
  "needs_confirmation",
  "private_draft",
  "customer_live",
  "paid_live",
  "awaiting_review",
  "public_preview",
  "checkout_pending",
  "no_plan",
  "unsupported",
  "not_yet",
  "trades_replacement",
  "growth",
  "command",
  "foundation",
];

describe.each(["pending", "clear"] as const)("the %s TEST subscriber's portal", (kind) => {
  it.each(ALL_TABS)("tab %s shows no internal terms", (tab) => {
    const text = visibleText(kind, tab);
    expect(text.length).toBeGreaterThan(50);
    // Slugs, ids and tokens. The public address of a live site is its real
    // address and may show (`<name>.customerready.app`); a slug alone may not.
    const withoutAddress = text.replaceAll(`${FIXTURE_SLUG.clear}.customerready.app`, "");
    expect(withoutAddress).not.toContain("fixture-portal");
    expect(text).not.toMatch(/acct_|cs_test|\?k=|TESTTOKEN|[0-9a-f]{8}-[0-9a-f]{4}-/);
    // Env var names: two or more upper-case words joined by underscores.
    expect(text).not.toMatch(/\b[A-Z][A-Z0-9]+_[A-Z0-9_]+\b/);
    for (const code of STATE_CODES) expect(text, code).not.toMatch(new RegExp(`\\b${code}\\b`));
    // A period is said in words, never as its key.
    expect(text).not.toMatch(/\b20\d\d-\d\d\b/);
    expect(text).not.toMatch(/\bgallery\b|\boffer banner\b|\bOffers\b/i);
  });
});

describe("the scan is not vacuous", () => {
  it("the share token and the slug are in the markup's links, so only the visible text is clean", () => {
    const markup = renderToStaticMarkup(portalFixtureBody("pending", "plan"));
    expect(markup).toContain("?k=TESTTOKEN");
    expect(markup).toContain("fixture-portal-pending");
  });

  it("the page draws neither the offer banner nor the owner gallery", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const page = readFileSync(join(process.cwd(), "src/app/control/account/page.tsx"), "utf8");
    expect(page).not.toMatch(/<OfferBannerSection|<OwnerGallerySection|ownerOfferView|ownerGalleryView/);
  });
});

describe("Help under a scheduled cancel", () => {
  it("says the scheduled line, never that there is no plan to cancel", async () => {
    const { HelpSection } = await import("./portal-view");
    const { CANCEL_NO_PLAN } = await import("./copy");
    const { createElement } = await import("react");
    const html = renderToStaticMarkup(
      createElement(HelpSection, { exportProfile: null, exportSite: "x", canCancel: false, cancelScheduledLine: "Your plan ends Dec 2." }),
    );
    expect(html).toContain("Your plan ends Dec 2.");
    expect(html).not.toContain(CANCEL_NO_PLAN);
  });
});
