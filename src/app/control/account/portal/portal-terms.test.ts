import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ALL_TABS, FIXTURE_SLUG, portalFixtureBody, type FixtureKind } from "./portal-fixture";

/**
 * Issue #172, "No internal terms": every tab, for a TEST subscriber with
 * items pending and one with nothing pending, read as the owner reads it
 * (the visible text, not the markup), carries no slug, no id, no env var
 * name, no state code and no share token. Also: no Offers. The before and
 * after gallery is in Growth and Command since PR #234, so it may appear on
 * Photos for those plans (its own test below); the offer banner may not.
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
    expect(text).not.toMatch(/\boffer banner\b|\bOffers\b|\bspecial offer\b/i);
  });
});

describe("the scan is not vacuous", () => {
  it("the share token and the slug are in the markup's links, so only the visible text is clean", () => {
    const markup = renderToStaticMarkup(portalFixtureBody("pending", "plan"));
    expect(markup).toContain("?k=TESTTOKEN");
    expect(markup).toContain("fixture-portal-pending");
  });

  it("the page draws no offer banner, and draws the owner gallery on Photos only", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const page = readFileSync(join(process.cwd(), "src/app/control/account/page.tsx"), "utf8");
    expect(page).not.toMatch(/<OfferBannerSection|ownerOfferView/);
    expect(page.match(/<OwnerGallerySection/g)?.length).toBe(1);
    const photos = page.slice(page.indexOf('tab === "photos"'), page.indexOf('tab === "plan"'));
    expect(photos).toContain("<OwnerGallerySection");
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

describe("Photos for a Growth TEST subscriber with gallery pairs", () => {
  it("draws the gallery with its pairs, and no internal terms in what the owner reads", async () => {
    const { createElement } = await import("react");
    const { galleryWorld } = await import("@/app/_lib/owner-gallery/testing");
    const { addOwnerPair, ownerGalleryView } = await import("@/app/_lib/owner-gallery/store");
    const { loadFixture } = await import("@/lib/providers/models/fake");
    const { BusinessFacts } = await import("@/lib/schemas/site");
    const { join } = await import("node:path");
    const { OwnerGallerySection } = await import("../gallery");
    const { PhotosSection } = await import("./portal-view");
    const facts = BusinessFacts.parse(loadFixture(join(process.cwd(), "src/lib/pipeline/__fixtures__/cobbanridge-roofing"), "facts.json"));
    const world = galleryWorld();
    const slug = "fixture-portal-gallery";
    const growth = { state: "active" as const, tier: "growth" as const };
    const now = new Date("2026-11-16T15:00:00.000Z");
    const b = world.photo(slug, "job1_before", { width: 1600, height: 1200 });
    const a = world.photo(slug, "job1_after", { width: 1600, height: 1200 });
    const ctx = { facts, packId: "trades_replacement" as const, tables: world.tables, store: world.store, now };
    const added = await addOwnerPair(slug, growth, { beforeMediaId: b, afterMediaId: a, caption: "Leak around a chimney fixed with new flashing", setBy: "acct_fixture_portal_gallery" }, ctx);
    expect(added.ok).toBe(true);
    const view = await ownerGalleryView(slug, growth, "trades_replacement", world.tables, world.store, facts, now);
    expect(view).not.toBeNull();
    const noop = async () => {};
    const html = renderToStaticMarkup(
      createElement(PhotosSection, {
        claimed: true,
        gallery: createElement(OwnerGallerySection, { view, addAction: noop, captionAction: noop, moveAction: noop, removeAction: noop }),
      }),
    );
    const text = html.replace(/<style[^>]*>[\s\S]*?<\/style>/g, " ").replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ");
    // The caption sits in its edit field, as the owner can change it.
    expect(html).toContain("Leak around a chimney fixed with new flashing");
    expect(text).toContain("Before and after gallery");
    expect(text).not.toContain("fixture-portal");
    expect(text).not.toMatch(/acct_|[0-9a-f]{8}-[0-9a-f]{4}-/);
    expect(text).not.toMatch(/\b[A-Z][A-Z0-9]+_[A-Z0-9_]+\b/);
    expect(text).not.toMatch(/\boffer banner\b|\bOffers\b/i);
  });

  it("a Foundation plan's Photos tab gets no gallery", async () => {
    const { galleryWorld } = await import("@/app/_lib/owner-gallery/testing");
    const { ownerGalleryView } = await import("@/app/_lib/owner-gallery/store");
    const world = galleryWorld();
    expect(await ownerGalleryView("t", { state: "active", tier: "foundation" }, "trades_replacement", world.tables, world.store)).toBeNull();
  });
});
