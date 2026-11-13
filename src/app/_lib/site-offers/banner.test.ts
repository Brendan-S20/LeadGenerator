import { describe, expect, it } from "vitest";
import { fakeDb } from "@/lib/providers/db";
import { BusinessFacts } from "@/lib/schemas/site";
import { ensureTenant } from "@/app/_lib/testing/store-backend";
import type { SubscriptionRecord } from "@/app/_lib/billing/store";
import { activeOfferFor, offerBannerHtml, serveWithOfferBanner, withOfferBanner, type OfferServeDeps } from "./banner";
import { dayIn, saveOwnerOffer } from "./store";

const FACTS = BusinessFacts.parse({
  tenantId: "00000000-0000-4000-8000-0000000000aa",
  legalName: "Test Heating LLC",
  displayName: "Test Heating",
  phone: "(313) 555-0100",
  city: "Dearborn",
  region: "MI",
  services: [{ name: "Furnace tune-up" }],
});

const PAGE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<style>body{}</style>
</head>
<body data-theme="x">
<a class="skip" href="#main">Skip to content</a>
<header>
  <div class="wrap hbar">Test Heating</div>
</header>
<main id="main">Hello</main>
</body>
</html>`;

type Plan = Pick<SubscriptionRecord, "state" | "tier">;
const GROWTH: Plan = { state: "active", tier: "growth" };

async function setup(plan: Plan = GROWTH) {
  const db = fakeDb();
  await ensureTenant("test-heating", db);
  let current = plan;
  const deps: OfferServeDeps = {
    store: () => db.siteOffers,
    subscription: async () => current,
    record: async () => ({ facts: FACTS, packId: "trades_emergency" }),
  };
  return { db, deps, setPlan: (p: Plan) => (current = p) };
}

// 18:00 UTC on Oct 27 is 2 pm in Detroit.
const TODAY = new Date("2026-10-27T18:00:00.000Z");
const at = (iso: string) => new Date(iso);

describe("the offer banner", () => {
  it("an offer ending tomorrow shows on every page today and tomorrow, and is gone the day after, with no regenerate", async () => {
    const { db, deps } = await setup();
    const saved = await saveOwnerOffer(
      "test-heating",
      GROWTH,
      { offerText: "$50 off a furnace tune-up", terms: "", startsOn: "2026-10-27", endsOn: "2026-10-28", setBy: "acct_1" },
      { facts: FACTS, packId: "trades_emergency", today: dayIn("America/Detroit", TODAY), now: TODAY, store: db.siteOffers },
    );
    expect(saved.ok).toBe(true);

    for (const path of ["/", "/about", "/services/furnace-tune-up"]) {
      const html = await serveWithOfferBanner(PAGE.replace("Hello", path), "test-heating", TODAY, deps);
      expect(html).toContain('<aside class="offerbar" aria-label="Current offer">');
      expect(html).toContain("$50 off a furnace tune-up");
      expect(html).toContain("Ends Oct 28.");
    }
    // Last minute of Oct 28 in Detroit: still up. First minute of Oct 29: gone.
    expect(await activeOfferFor("test-heating", at("2026-10-29T03:59:00.000Z"), deps)).not.toBeNull();
    expect(await activeOfferFor("test-heating", at("2026-10-29T04:00:00.000Z"), deps)).toBeNull();
    expect(await serveWithOfferBanner(PAGE, "test-heating", at("2026-10-29T12:00:00.000Z"), deps)).toBe(PAGE);
  });

  it("does not show before its first day", async () => {
    const { db, deps } = await setup();
    await db.siteOffers.put("test-heating", { offerText: "$50 off", terms: null, startsOn: "2026-11-01", endsOn: "2026-11-30", setBy: "a", at: TODAY });
    expect(await activeOfferFor("test-heating", TODAY, deps)).toBeNull();
    expect(await activeOfferFor("test-heating", at("2026-11-01T12:00:00.000Z"), deps)).not.toBeNull();
  });

  it("comes down on the next view after a move to Foundation or a cancel", async () => {
    const { db, deps, setPlan } = await setup();
    await db.siteOffers.put("test-heating", { offerText: "$50 off", terms: null, startsOn: "2026-10-27", endsOn: "2026-11-30", setBy: "a", at: TODAY });
    expect(await activeOfferFor("test-heating", TODAY, deps)).not.toBeNull();
    setPlan({ state: "active", tier: "foundation" });
    expect(await activeOfferFor("test-heating", TODAY, deps)).toBeNull();
    setPlan({ state: "canceled", tier: "growth" });
    expect(await activeOfferFor("test-heating", TODAY, deps)).toBeNull();
  });

  it("re-checks the text against the record, and a failed read serves the page unchanged", async () => {
    const { db, deps } = await setup();
    // Written past the save check, as if the record changed after saving.
    await db.siteOffers.put("test-heating", { offerText: "Free inspection this fall", terms: null, startsOn: "2026-10-27", endsOn: "2026-11-30", setBy: "a", at: TODAY });
    expect(await activeOfferFor("test-heating", TODAY, deps)).toBeNull();
    const broken: OfferServeDeps = { ...deps, store: () => ({ ...db.siteOffers, get: async () => Promise.reject(new Error("down")) }) };
    expect(await serveWithOfferBanner(PAGE, "test-heating", TODAY, broken)).toBe(PAGE);
  });

  it("sits above the header and after the preview notice, escapes the owner's text, and adds its rules to the head", () => {
    const withNotice = PAGE.replace('<header>', '<div class="notice">Preview</div>\n<header>');
    const html = withOfferBanner(withNotice, { offerText: '<b>$50</b> off "now"', price: null, terms: "One per home & one per visit.", endsOn: "2026-11-30" });
    const notice = html.indexOf('class="notice"');
    const banner = html.indexOf('class="offerbar"');
    expect(notice).toBeGreaterThan(-1);
    expect(banner).toBeGreaterThan(notice);
    expect(banner).toBeLessThan(html.indexOf("<header>"));
    expect(html.indexOf(".offerbar{")).toBeLessThan(html.indexOf("</head>"));
    expect(html).toContain("&lt;b&gt;$50&lt;/b&gt; off &quot;now&quot;");
    expect(html).toContain("One per home &amp; one per visit.");
    expect(offerBannerHtml({ offerText: "x", price: null, terms: null, endsOn: "2026-11-30" })).not.toContain("offerbar-terms");
  });
});

describe("saveOwnerOffer", () => {
  const ctx = (db: ReturnType<typeof fakeDb>) => ({ facts: FACTS, packId: "trades_emergency" as const, today: "2026-10-27", now: TODAY, store: db.siteOffers });
  const input = { offerText: "$50 off a furnace tune-up", terms: "", startsOn: "2026-10-27", endsOn: "2026-11-30", setBy: "acct_1" };

  it("refuses a Foundation owner, and an unpaid or canceled plan", async () => {
    const { db } = await setup();
    for (const plan of [{ state: "active", tier: "foundation" }, { state: "claimed", tier: null }, { state: "canceled", tier: "growth" }] as Plan[]) {
      expect(await saveOwnerOffer("test-heating", plan, input, ctx(db))).toEqual({ ok: false, reason: "unavailable" });
    }
    expect(db.counts().siteOffers).toBe(0);
  });

  it("refuses a blocked claim with plain reasons and writes nothing", async () => {
    const { db } = await setup();
    const out = await saveOwnerOffer("test-heating", { state: "active", tier: "command" }, { ...input, offerText: "Up to $200 off, 0% APR*" }, ctx(db));
    expect(out.ok).toBe(false);
    if (out.ok) return;
    expect(out.reason).toBe("claims");
    expect(out.reasons).toEqual(["up_to", "condition", "financing"]);
    expect(db.counts().siteOffers).toBe(0);
  });

  it("refuses an end date already past, an end before the start, and a span past 92 days", async () => {
    const { db } = await setup();
    for (const dates of [
      { startsOn: "2026-10-20", endsOn: "2026-10-26" },
      { startsOn: "2026-11-30", endsOn: "2026-11-01" },
      { startsOn: "2026-10-27", endsOn: "2027-02-01" },
      { startsOn: "", endsOn: "2026-11-01" },
    ]) {
      expect(await saveOwnerOffer("test-heating", GROWTH, { ...input, ...dates }, ctx(db))).toEqual({ ok: false, reason: "dates" });
    }
  });
});
