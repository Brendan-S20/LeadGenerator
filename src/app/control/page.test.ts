import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { COMMAND_SERVICE_ENABLED } from "@/app/_lib/command-service/flag";
import { commandServiceOn } from "@/app/_lib/command-service/store";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { describe, expect, it, vi } from "vitest";
import { itWithReference, referenceDoc, withReference } from "@/test/reference-docs";
import { TIER_PAGE_CAPS, TIERS, tierById, type BillingGate } from "@/lib/providers/billing";
import { US_STATE_LIST } from "@/lib/geo/us-states";
import { INTAKE_TRADES } from "@/app/_lib/intake/schema";
import {
  DISCLOSURE_GBP,
  DOMAIN_IF_WE_REGISTER,
  EXPORT_PROFILE,
  EXPORT_SITE,
  EXPORT_SITE_NO_DOMAIN,
  OFFER_EXPORT_SITE,
  PREVIEW_BANNER_LINE,
  PRIVATE_LINK_ONLY,
  PURCHASE_INCLUDES_DOMAIN_FLOW,
} from "@/lib/render/html";
import { ACCOUNT_PRIVATE_LINK_LINE, ACCOUNT_STATE_COPY, CLAIM_PITCH, claimSentLine } from "@/app/_lib/accounts/copy";
import { RECEIPT_NOTICE } from "@/app/_lib/accounts/notices";
import {
  compareGroups,
  FEATURE_CONDITIONS,
  FOUNDATION_PHOTO_SENTENCE,
  LADDER_LINE,
  mayRecommend,
  PRIVATE_LINK_ONLY as BILLING_PRIVATE_LINK_ONLY,
  TIER_LINEUPS,
  TIER_SUMMARIES,
  PRICING_PAGE,
  pricingFaq,
  pricingPageLines,
  START_BUTTON_NOTE,
  tierButtonLabel,
  tierLineup,
  tierSummary,
  trustItems,
  WAITLIST_BUTTON_LABEL,
  type FeatureCondition,
  type FeatureConditions,
} from "@/app/_lib/billing/copy";
import { PricingCompare } from "./_components/pricing-compare";
import { TIER_NOT_FOR_SALE, TierLadder } from "./_components/tier-ladder";
import { AccountStatusLine, stateLine } from "./account/status";
import * as COPY from "./_components/landing-copy";
import { START_FORM_LIVE, WAITLIST_HREF } from "@/app/_lib/intake/flag";
import {
  FAQ_AI,
  FAQ_CALLS,
  FAQ_CANCEL,
  FAQ_DOMAIN,
  FAQ_GOOGLE,
  FAQ_LOCATIONS,
  FAQ_RANKINGS,
  FAQ_TERMS,
  FAQ_TIME,
  FOOTER_NOT_GOOGLE,
  FORM_BUTTON,
  FORM_FINE_PRINT,
  FORM_HEADING,
  FORM_SENT_HEADING,
  GET_CHECKED,
  GET_HOSTING,
  GET_PAGES,
  GET_PHONE_EVERY_PAGE,
  GET_PHONE_IF_ANY,
  GET_PHOTO_LINK,
  GET_WEBSITE,
  HERO_BUTTON,
  HERO_LOOK_FIRST,
  HERO_EYEBROW,
  HERO_HEADLINE,
  HERO_SUBHEAD,
  heroPriceLine,
  INTEREST_AFTER_SUBMIT,
  INTEREST_BEFORE_SUBMIT,
  OWN_PANEL_TITLE,
  PANEL_PROFILE_ROW,
  PANEL_SITE_ROW,
  PRICING_LINE,
  PROOF_OWNERSHIP_CELL,
  RANKINGS_NOTHING_MOVES,
  STEP_AFTER,
  STEP_BUILD,
  STEP_LOOK,
  STEP_PAY_LIVE,
  STEP_PAY_TEST,
  STRIP_CELLS,
  WHAT_YOU_GET_HEADING,
  WILL_NOT_AFTER_DOMAIN,
  WILL_NOT_BEFORE_DOMAIN,
  WILL_NOT_HEADING,
} from "./_components/landing-copy";
import { firstSentence, founderNoteSentences, Landing, LANDING_CSS, LANDING_FONT_CSS } from "./_components/landing";
import {
  ASSUMED_NAME_FILING_RECORDED,
  CONTACT_INBOX,
  CONTACT_INBOX_LIVE,
  LEAD_CAPTURE_LIVE,
  LEAD_COUNT_LIVE,
  LEADS_REACH_OWNER,
} from "./_components/launch-flags";
import { FACT_CONFIRM_STEP_ENABLED } from "@/app/_lib/accounts/fact-confirm-flag";
import { FACTS_HELD_LINE } from "@/app/_lib/accounts/fact-confirm-copy";
import {
  checkNetworkLog,
  LANDING_PROOF_RUN,
  median,
  meetsF1,
  offHostRow,
  PRE_C2R_RUN_DIR,
  proofDateLabel,
  speedFigure,
  speedRow,
  PROOF_THEME_IDS,
  type ProofRun,
} from "./_components/landing-proof";
import { SITE_CHROME_CSS } from "./_components/site-chrome";
import {
  HERO_SAMPLE_SLUG,
  heroShotAlt,
  SAMPLE_SHOT_ROOT,
  SAMPLE_SHOTS,
  sampleAddress,
  thumbnailAlt,
  type SampleShot,
} from "./_components/sample-shots";
import { SAMPLE_LABEL } from "@/lib/schemas/sample";
import { SAMPLE_CARD_LINK, SAMPLES_PHOTO_NOTE } from "./samples/_lib/copy";
import { SAMPLE_FIXTURES } from "@/lib/pipeline/fixture-samples";
import { defaultControlUrl } from "@/lib/render/html";
import { THEME_IDS, THEMES } from "@/lib/design/themes";
import {
  landingStateFromEnv,
  liveCheckoutWouldOpen,
  NO_PHONE_REFUSAL_TEST,
  PHONE_EVERY_PAGE_CONFIRMED,
  STRIPE_CHECKOUT_BUILT,
  type LandingState,
} from "./_components/landing-conditions";
import { LADDER_FOOTER } from "@/app/_lib/accounts/copy";
import { realOwnerConditionsMet } from "@/app/_lib/photos/copy";
import { REFUSAL_LINES } from "@/app/_lib/photos/copy";
import { LIVE_OWNER_PHOTOS_PER_TENANT } from "@/app/_lib/photos/token";
import { TAKEDOWN_COPY } from "@/app/control/takedown/[slug]/copy";

/** Text left between the two export sentences once every tag is stripped (KK8-P1). */
function betweenPairText(slice: string): string {
  return slice.replace(/<[^>]*>/g, "").trim();
}


/**
 * The priced surfaces against docs/03-compliance.md, INV-28 "Ruling 2026-09-27
 * (sprint gg)" items 1 to 9, the INV-26 amendment (sprint gg) and the corrected
 * INV-29 amendment. Every approved line is asserted equal to its text in the
 * ruling, read from docs/03 itself (whitespace collapsed, since the ruling is
 * hard-wrapped), and asserted rendered on its surface; every retired line is
 * asserted absent from `src/`. Nothing here is skippable.
 */

vi.mock("@/app/_lib/sites/store", () => ({
  loadProspect: async (slug: string) =>
    slug === "vandenberg-roofing"
      ? { slug, facts: { displayName: "Vandenberg Roofing", city: "Grand Rapids", phone: "(616) 555-0100" } }
      : null,
}));
vi.mock("@/app/_lib/billing/store", () => ({
  loadSubscription: async () => ({ ownerEmail: null, state: "none" }),
}));
// The fake's context, as `chooseTierAction` records it: its sessions are test (sprint hh, the session's own flag).
vi.mock("@/app/_lib/billing/checkout-context", async (orig) => ({
  ...(await orig<typeof import("@/app/_lib/billing/checkout-context")>()),
  loadCheckoutContext: () => ({ tier: "growth", live: false }),
  // The checkout pages read the context through the account check (security review M3).
  checkoutContextForAccount: () => ({ sessionId: "cs_test_fake_1", tenantSlug: "vandenberg-roofing", tier: "growth", live: false }),
}));
vi.mock("@/app/_lib/accounts/current-session", () => ({
  currentSession: async () => ({ slug: "vandenberg-roofing", email: "owner@example.com" }),
}));
vi.mock("@/app/control/claim/[slug]/actions", () => ({ requestMagicLinkAction: async () => undefined }));
// PB1's sale hold, open: this suite's tenant is a roofer with no built site; PB1 is pinned in sale-hold-actions.test.ts.
vi.mock("@/app/_lib/billing/sale-hold", () => ({ saleHoldOf: async () => ({ held: false }) }));
vi.mock("@/app/control/checkout/fake/[sessionId]/actions", () => ({ approveCheckoutAction: async () => undefined }));

const DOC = referenceDoc("docs/03-compliance.md").replace(/\s+/g, " ");
const RULING = DOC.slice(DOC.indexOf("**Ruling 2026-09-27 (sprint gg)"), DOC.indexOf("## INV-29:"));
/** docs/03 "Ruling 2026-09-29 (sprint kk3): landing v2 copy", to the pre-launch checklist. */
const KK3 = DOC.slice(DOC.indexOf("## Ruling 2026-09-29 (sprint kk3): landing v2 copy"), DOC.indexOf("## Pre-launch checklist"));
/** docs/03 "Ruling 2026-09-30 (sprint kk10)": the founder note, the footer entity lines, the contact block. */
const KK10 = DOC.slice(DOC.indexOf("## Ruling 2026-09-30 (sprint kk10)"), DOC.indexOf("## Pre-launch checklist"));
/** docs/03 "Ruling 2026-09-29 (sprint kk4)": landing v3 additions, section 13, to the kk5 status. */
const KK4 = DOC.slice(DOC.indexOf("## Ruling 2026-09-29 (sprint kk4)"), DOC.indexOf("**Status 2026-09-29 (sprint kk5"));
/** docs/03 "Ruling 2026-10-01 (sprint ll1)", Part 1: landing v5. */
const LL1 = DOC.slice(DOC.indexOf("## Ruling 2026-10-01 (sprint ll1)"), DOC.indexOf("### Part 2. ADR-0028"));
/** docs/03 "Ruling 2026-10-01 (sprint mm1): landing v6", to the ruling under it. */
const MM1 = DOC.slice(DOC.indexOf("## Ruling 2026-10-01 (sprint mm1): landing v6"), DOC.indexOf("## Ruling 2026-10-01 (sprint ll5)"));

/** The line is quoted in the sprint gg ruling, word for word. */
function approved(text: string): void {
  withReference((e) => {
    e(RULING.length).toBeGreaterThan(1000);
    e(RULING, text).toContain(`"${text}`);
  });
}

/** React's static markup, as text a buyer reads: entities decoded, whitespace collapsed. */
function text(html: string): string {
  return html
    .replace(/<!-- -->/g, "")
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ");
}

function occurrences(haystack: string, needle: string): number {
  return haystack.split(needle).length - 1;
}

/** The tag the ladder renders after an item's text, or nothing when the item is included today. */
function tagMarkup(tag: "planned" | "coming_soon" | null): string {
  if (tag === "planned") return '<span class="planned-tag">Planned</span>';
  if (tag === "coming_soon") return '<span class="planned-tag coming-tag">Coming soon</span>';
  return "";
}

const LD_JSON_BLOCK = /<script type="application\/ld\+json">[\s\S]*?<\/script>/g;

/** The home page's markup as served, JSON-LD blocks (issue #267) included. */
async function homeMarkup(sent?: string): Promise<string> {
  // Issue #274: `/` reads no query; `?sent=1` is the middleware's rewrite to the home-sent variant.
  if (sent === "1") {
    const { default: ControlHomeSent } = await import("./%5Fv/home-sent/page");
    return renderToStaticMarkup(ControlHomeSent());
  }
  const { default: ControlHome } = await import("./page");
  return renderToStaticMarkup(ControlHome());
}

/** The page's sentences: JSON-LD is metadata for crawlers, not copy, so it is checked on its own below. */
async function landing(sent?: string): Promise<string> {
  return text((await homeMarkup(sent)).replace(LD_JSON_BLOCK, ""));
}

/**
 * The landing as it rendered with START_FORM_LIVE off: the home page waitlist
 * form in band 18. The committed flag is on (ADR-0036 follow-up, 2026-11-10),
 * so the form's own checks pin it off here and assert the flag-on page too.
 */
async function landingWaitlist(sent?: string): Promise<string> {
  vi.resetModules();
  vi.doMock("@/app/_lib/intake/flag", async (orig) => {
    const real = await orig<typeof import("@/app/_lib/intake/flag")>();
    return { ...real, START_FORM_LIVE: false, WAITLIST_HREF: real.waitlistHref(false) };
  });
  try {
    return await landing(sent);
  } finally {
    vi.doUnmock("@/app/_lib/intake/flag");
    vi.resetModules();
  }
}

/** The Foundation pill beside the anonymous anchor while billing is not live: Taking requests with /start on, Waitlist open with it off. */
const ANCHOR_PILL = START_FORM_LIVE ? PRICING_PAGE.statusTakingRequests : PRICING_PAGE.statusOpen;

async function claimSent(): Promise<string> {
  const { default: ClaimPage } = await import("./claim/[slug]/page");
  // The claim page is gated by the preview share token (security review H1).
  process.env.PREVIEW_SHARE_SECRET ??= "t".repeat(40);
  const { mintPreviewToken } = await import("@/app/_lib/preview-token");
  const k = await mintPreviewToken("vandenberg-roofing");
  return text(
    renderToStaticMarkup(
      await ClaimPage({ params: Promise.resolve({ slug: "vandenberg-roofing" }), searchParams: Promise.resolve({ sent: "1", k }) }),
    ),
  );
}

async function checkout(): Promise<string> {
  const { default: FakeCheckoutPage } = await import("./checkout/fake/[sessionId]/page");
  return text(
    renderToStaticMarkup(await FakeCheckoutPage({ params: Promise.resolve({ sessionId: "cs_test_fake_1" }), searchParams: Promise.resolve({}) })),
  );
}


/** Issue #66: the one Growth item built behind a condition (`photo_links`, U2 and U7, #58). */
const GROWTH_GALLERY_ITEM = "Before and after gallery from your real jobs";

describe("item 2, the blocker: the landing FAQ 'What if I cancel?'", () => {
  it("answers with the approved sentence and the offer site sentence while profile management is off", async () => {
    withReference((e) => e(KK3).toContain(`Approved: "${FAQ_CANCEL.a}"`));
    const html = await landing();
    expect(html).toContain(
      `<summary><span class="faq-q">What if I cancel?</span></summary><div class="faq-a"><p>Cancel from your account. No fee, no notice period. Your plan does not renew. If you have an unpaid bill when you cancel, we still charge your card for it. Your plan and your site stay up until the end of the period you already paid for, then your site comes down. There is no money-back guarantee.</p><p class="qa-exit">${EXPORT_SITE_NO_DOMAIN}</p></div>`,
    );
    expect(html).not.toContain(EXPORT_PROFILE);
  });

  it("adds the 7 business day profile handback line only with profile management on", () => {
    const off = text(renderToStaticMarkup(createElement(Landing, { state: { ...BASE, profileManagement: false } })));
    const on = text(renderToStaticMarkup(createElement(Landing, { state: { ...BASE, profileManagement: true } })));
    expect(off).not.toContain(EXPORT_PROFILE);
    expect(on).toContain(`<p class="qa-exit">${EXPORT_PROFILE}</p><p class="qa-exit">${EXPORT_SITE_NO_DOMAIN}</p>`);
  });

  it("the withdrawn sentence is gone from the page and from src/", async () => {
    const html = await landing();
    expect(html).not.toContain("everything on the site as it stands");
    expect(html).not.toContain("You keep the domain");
    for (const retired of [
      "You keep the domain, the Google Business Profile, and everything on the site as it stands that day.",
      "everything on the site as it stands",
    ]) {
      expect(filesContaining(retired), retired).toEqual([]);
    }
  });
});

describe("item 1: the checkout line", () => {
  it("is the receipt's domain_line.none, read from the one constant both use", async () => {
    approved(DOMAIN_IF_WE_REGISTER);
    expect(new Map(RECEIPT_NOTICE.entries).get("domain_line.none")).toBe(DOMAIN_IF_WE_REGISTER);
    const html = await checkout();
    expect(html).toContain(`<p class="np-body ownership-line">${DOMAIN_IF_WE_REGISTER}</p>`);
  });

  it("the retired line is gone from src/", () => {
    expect(filesContaining("When this goes live, the domain is registered in your name.")).toEqual([]);
  });
});

describe("item 4 and magic_link version 2: the claim page's sent state", () => {
  it("is the approved line with the version 2 middle sentence, the minutes from the TTL", async () => {
    approved("We sent you a link to sign in. It expires in {ttl_minutes} minutes. No link yet? Check spam, or ask again below.");
    approved("It works once and expires in {ttl_minutes} minutes.");
    expect(claimSentLine()).toBe("We sent you a link to sign in. It works once and expires in 15 minutes. No link yet? Check spam, or ask again below.");
    expect(claimSentLine(1800)).toContain("expires in 30 minutes.");
    const html = await claimSent();
    expect(html).toContain(`<h2 class="np-h3">Check your email</h2><p class="np-body">${claimSentLine()}</p>`);
    // "Ask again below" is true: the email form renders under the sent state.
    expect(html.indexOf("Check your email")).toBeLessThan(html.indexOf('class="claim-form'));
  });

  it("the old sent line is gone from src/", () => {
    expect(filesContaining("We sent a one-time link to sign in.")).toEqual([]);
  });
});

describe("item 5: the landing 8.6 answer 1 and 8.5 step 3", () => {
  it("renders answer 1; step 3 was dropped in landing v2 (kk3: 'Dropping 8.5 step 3 is accepted')", async () => {
    const answer1 = `${DOMAIN_IF_WE_REGISTER} You can check that at the registrar yourself. If you bring your own, it stays where it is. We never hold it. The site and the writing are yours too, and every photo you send us stays yours.`;
    // Step 3 is the sprint gg record with the domain line it was approved with; it is no longer rendered.
    const step3 = "Like it, pick a plan, and it's yours. If we register a domain for you, it goes in your name, not ours. Don't like it, close the tab. Nothing happens either way.";
    approved(answer1);
    approved("It's yours when you say so.");
    approved(step3);
    const html = await landing();
    expect(html).toContain(`<summary><span class="faq-q">Who owns the domain?</span></summary><div class="faq-a"><p>${answer1}</p></div>`);
    withReference((e) => e(KK3).toContain("Dropping 8.5 step 3 is accepted."));
    expect(html).not.toContain("It's yours when you say so.");
    expect(html).not.toContain(step3);
  });

  it("the retired lines are gone from the page and from src/", async () => {
    const html = await landing();
    expect(html).not.toContain("It goes live when you say so.</h3>");
    expect(html).not.toMatch(/goes live/);
    for (const retired of [
      "It is registered in your name from the day your site goes live",
      "it goes live under your name on a domain registered to you",
    ]) {
      expect(filesContaining(retired), retired).toEqual([]);
    }
  });
});

describe("item 6: business_full", () => {
  it("is the approved line with {n} from LIVE_OWNER_PHOTOS_PER_TENANT", () => {
    approved("We already have {n} photos for your site, the most we hold. Tell us which ones to remove and we'll make room.");
    expect(REFUSAL_LINES.business_full).toBe(
      "We already have {n} photos for your site, the most we hold. Tell us which ones to remove and we'll make room.".replace(
        "{n}",
        String(LIVE_OWNER_PHOTOS_PER_TENANT),
      ),
    );
    expect(filesContaining("Tell us which ones to take down")).toEqual([]);
    expect(filesContaining("photos, the most we hold. Tell us which ones to take down")).toEqual([]);
  });
});

describe("item 7: the tier ladder", () => {
  it("renders the CustomerReady lineup panel under the approved pricing intro", async () => {
    const html = await landing();
    const pricing = html.slice(html.indexOf('id="pricing"'), html.indexOf('id="will-not"'));
    expect(pricing).toContain(PRICING_LINE);
    expect(pricing).toContain('<ul class="tiers"');
    expect(pricing).not.toContain("ladder-line");
    expect(pricing).not.toContain(LADDER_LINE.ship);
    expect(pricing).not.toContain(LADDER_LINE.coming);
  });

  it("the three cards render their key items and the table carries every lineup item", async () => {
    const html = await landing();
    for (const tier of TIERS) {
      const lineup = tierLineup(tier.id);
      expect(html).toContain(`<p class="np-small promise">${lineup.promise}</p>`);
      if (lineup.leadIn) expect(html).toContain(`<p class="np-small lead-in">${lineup.leadIn}</p>`);
      const keys = lineup.features.filter((feature) => feature.key);
      // Issue #129: a sold card lists only what is included today, so Growth and Command carry fewer key items.
      expect(keys.length, tier.id).toBeGreaterThanOrEqual(tier.id === "foundation" ? 5 : 2);
      expect(keys.length, tier.id).toBeLessThanOrEqual(6);
      for (const feature of keys) expect(html).toContain(`<span class="feature-text">${feature.text}${tagMarkup(feature.tag)}</span>`);
    }
    const table = html.slice(html.indexOf('class="pc-table"'), html.indexOf("</table>"));
    const labels = PRICING_PAGE.groups.flatMap((g) => g.rows.map((r) => r.label));
    for (const label of labels) expect(table).toContain(label);
    expect(TIER_LINEUPS.growth.leadIn).toBe("Everything in Foundation, plus");
    expect(TIER_LINEUPS.command.leadIn).toBe("Everything in Growth, plus");
    for (const tier of TIERS) {
      const caps = TIER_PAGE_CAPS[tier.id];
      expect(TIER_LINEUPS[tier.id].features.map((feature) => feature.text)).toContain(`Up to ${caps.servicePages} service pages`);
      expect(PRICING_PAGE.groups[0]!.rows[0]!.cells[tier.id]).toBe(`Up to ${caps.servicePages}`);
    }
    expect(html).not.toMatch(/monthly report|analytics|call clicks|tracked calls in report|service area map/i);
    // Town pages are not verifiably live, so no plan surface may list them.
    expect(html).not.toMatch(/town pages?/i);
    expect(PRICING_PAGE.groups.flatMap((g) => g.rows).map((r) => r.label)).not.toContain("Town pages");
  });

  it("the comparison table keeps Planned items Planned and the pricing questions render", async () => {
    const html = await landing();
    const planned = PRICING_PAGE.groups.flatMap((g) => g.rows).filter((r) => Object.values(r.cells).includes("planned"));
    for (const row of planned) {
      const feature = Object.values(TIER_LINEUPS).flatMap((l) => l.features).find((f) => f.text === row.label);
      expect(feature?.planned, row.label).toBe(true);
    }
    for (const item of pricingFaq()) expect(html).toContain(item.q);
    for (const item of trustItems()) expect(html).toContain(item);
  });

  it("PS5: no recommendation, no highlight, on a tier whose ship line is PS4's", async () => {
    for (const tier of TIERS) expect(mayRecommend(tier), tier.id).toBe(false);
    const html = await landing();
    expect(html).not.toContain("Our recommendation");
    // Class attributes, not the ladder's CSS text, which still defines the classes.
    expect(html).not.toMatch(/class="tier[^"]*tier-highlight/);
    expect(html).not.toContain('class="np-badge');
    expect(html.match(/<li class="tier tier-(open|soon)" data-tier="/g)).toHaveLength(3);
  });

  it("issue #625: Growth and Command show their prices but are not for sale, with no link, form or Coming soon on the card", async () => {
    const html = await landing();
    for (const id of ["growth", "command"]) {
      const start = html.indexOf(`data-tier="${id}"`);
      const card = html.slice(start, html.indexOf("</ul></div></li>", start));
      expect(html).toContain(`<li class="tier tier-soon" data-tier="${id}"`);
      expect(card).toContain(`$${tierById(id as "growth" | "command").priceUsd}`);
      expect(card).toContain(`<span class="status-pill soon-pill">${TIER_NOT_FOR_SALE}</span>`);
      expect(card).not.toContain("For sale now");
      expect(card).not.toContain("Coming soon");
      expect(card).not.toContain("Planned");
      expect(card).not.toContain("<form");
      expect(card).not.toMatch(/<a [^>]*class="np-btn/);
    }
  });

  it("the three retired placeholder summaries are gone from src/", () => {
    for (const retired of [
      "5 pages, hosted, SSL, custom domain. Google Business Profile setup and one post a week.",
      "8 pages plus 2 new service pages a quarter. Photo program, drafted review replies, 60+ directories synced.",
      "Unlimited pages and landing pages, geo-grid rank tracking, weekly articles, up to 5 locations.",
    ]) {
      expect(filesContaining(retired), retired).toEqual([]);
    }
  });

  it("PS7: the checkout repeats the chosen tier's card terms and the ladder line before the button", async () => {
    const html = await checkout();
    const growth = tierSummary("growth");
    const button = html.indexOf("<button");
    for (const line of [growth.ship, LADDER_LINE.ship, LADDER_LINE.coming]) {
      expect(html, line).toContain(line);
      expect(html.indexOf(line), line).toBeLessThan(button);
    }
    expect(html).toContain(`<p class="np-body terms-ship">${growth.ship}</p>`);
  });

  it("item 3's account line and the ladder line share their second sentence", () => {
    approved(ACCOUNT_PRIVATE_LINK_LINE);
    expect(ACCOUNT_PRIVATE_LINK_LINE.endsWith("Only people with the link can see it.")).toBe(true);
    // Issue #153: the ladder line opens with the preview link, which carries the shared sentence.
    expect(LADDER_LINE.ship).toContain("private link. Only people with the link can see it.");
    expect(LADDER_LINE.ship).not.toMatch(/stays at a private link/i);
  });
});

/**
 * PS1 and PS6 (docs/copy-funnel-spec.md 10.1): the Foundation card and the
 * comparison table state as included only what a buyer has the day he pays.
 * Each item that waits on a flag carries the condition that makes it true and
 * is tagged Coming soon until it holds, so the card completes itself when the
 * flag flips.
 */
const CONDITION_NAMES = ["leads_reach_owner", "domain_flow", "photo_links", "fact_confirm", "phone_every_page", "command_service"] as const;
/** The Google lines are left out until they work, so they stay off here: google-lines.test.ts turns each one on. */
const GOOGLE_OFF = { gbp_profile_changes: false, gbp_site_reviews: false, gbp_reply_drafts: false };
/** Every combination of the six conditions. */
const CONDITION_SETS: FeatureConditions[] = Array.from({ length: 1 << CONDITION_NAMES.length }, (_, mask) =>
  ({ ...GOOGLE_OFF, ...Object.fromEntries(CONDITION_NAMES.map((name, bit) => [name, (mask & (1 << bit)) !== 0])) }) as unknown as FeatureConditions,
);
const ALL_CONDITIONS_MET: FeatureConditions = { ...GOOGLE_OFF, ...Object.fromEntries(CONDITION_NAMES.map((n) => [n, true])) } as unknown as FeatureConditions;
const NO_CONDITIONS_MET: FeatureConditions = { ...GOOGLE_OFF, ...Object.fromEntries(CONDITION_NAMES.map((n) => [n, false])) } as unknown as FeatureConditions;
/** Issue #70: Command's three service lines, each waiting on COMMAND_SERVICE_ENABLED. */
const COMMAND_SERVICE_ITEMS = ["Seasonal refresh of your pages each quarter", "Landing pages for your ad campaigns", "A quarterly call with your named contact"];
/** Each Foundation line that waits on a switch, and the switch. */
const CONDITIONAL_ITEMS: readonly [string, FeatureCondition][] = [
  ["Written only from facts you confirm", "fact_confirm"],
  // Issue #66 (Brendan, 2026-11-16): the pair is back on the Foundation card, behind the photo link.
  // Issue #307: every pack takes a pair, so the line names no trades.
  ["One before and after pair from your own job photos", "photo_links"],
];
/** Foundation lines that are not built and have no switch yet. Issue #139: the preview line shipped, so none. */
const NOT_BUILT_ITEMS: string[] = [];
/**
 * Issue #139: the preview line, included on every plan under every condition.
 * A plan is chosen only on /account for a claimed site (reached from its
 * preview link), and checkout waits on the owner confirming its facts.
 */
const PREVIEW_ITEM = "See your site before you pay";
/** Issue #53 (Brendan, 2026-10-18): unbuilt items taken off Foundation, the card and every table row, rather than tagged. */
const REMOVED_ITEMS = [
  "Your own domain",
  "Fast on phones, with a tap-to-call bar",
  "Quote request form with an email for each request",
  "Request list with CSV export",
  "Photos from your phone, checked before they go up",
  "Search-ready schema and sitemap",
];
/** Waiting today with the flags as they are. */
const WAITING_ITEMS = CONDITIONAL_ITEMS.filter(([, c]) => !FEATURE_CONDITIONS[c]).map(([label]) => label);

function ladderHtml(conditions: FeatureConditions): string {
  return text(renderToStaticMarkup(createElement(TierLadder, { compact: false, conditions })));
}
function compareHtml(conditions: FeatureConditions): string {
  return text(renderToStaticMarkup(createElement(PricingCompare, { conditions })));
}
function foundationCard(html: string): string {
  return html.slice(html.indexOf('data-tier="foundation"'), html.indexOf('data-tier="growth"'));
}
/** A comparison row's markup, from its row header to the end of the row. */
function compareRow(html: string, label: string): string {
  const at = html.indexOf(`<th scope="row" class="pc-first">${label}</th>`);
  expect(at, label).toBeGreaterThan(-1);
  return html.slice(at, html.indexOf("</tr>", at));
}
const FOUNDATION_COMING_CELL = '<td class="pc-open"><span class="planned-tag pc-planned pc-coming">Coming soon</span></td>';
const FOUNDATION_INCLUDED_CELL = '<td class="pc-open"><span class="pc-check" role="img" aria-label="Included"></span></td>';

describe("PS1 and PS6: the Foundation card and table tag what is not true today", () => {
  it("today's conditions are the flags themselves; only the confirm step is on", () => {
    expect(FEATURE_CONDITIONS).toEqual({
      leads_reach_owner: LEADS_REACH_OWNER,
      domain_flow: PURCHASE_INCLUDES_DOMAIN_FLOW,
      photo_links: realOwnerConditionsMet(),
      fact_confirm: FACT_CONFIRM_STEP_ENABLED,
      phone_every_page: PHONE_EVERY_PAGE_CONFIRMED,
      command_service: COMMAND_SERVICE_ENABLED && CONTACT_INBOX_LIVE,
      gbp_profile_changes: false,
      gbp_site_reviews: false,
      gbp_reply_drafts: false,
    });
    // Issue #129: the card reads the owner side's own switch, so it cannot claim what owners cannot get.
    expect(FEATURE_CONDITIONS.command_service).toBe(commandServiceOn());
    // PHONE_EVERY_PAGE_CONFIRMED is on since #78; command_service holds since CONTACT_INBOX_LIVE flipped (#134);
    // photo_links holds since U2 and U7 flipped on the delivered link email (#66).
    expect(FEATURE_CONDITIONS).toEqual({ ...NO_CONDITIONS_MET, fact_confirm: true, phone_every_page: true, command_service: true, photo_links: true });
  });

  it("with today's flags every waiting and unbuilt line is tagged Coming soon; the lines that ship stay included", () => {
    const lineup = tierLineup("foundation");
    const tag = (label: string) => lineup.features.find((f) => f.text === label)?.tag;
    expect(WAITING_ITEMS).toEqual([]);
    for (const label of [...WAITING_ITEMS, ...NOT_BUILT_ITEMS]) expect(tag(label), label).toBe("coming_soon");
    for (const label of [
      "Written only from facts you confirm",
      "Up to 5 service pages",
      "Hosting and SSL",
      "Reviews, license, insurance, warranty and financing shown from your facts",
      "Pricing ranges and FAQ sections",
      "One change a quarter, done by us within 5 business days",
      "Month to month, no setup fee",
    ]) {
      expect(tag(label), label).toBeNull();
    }
    expect(lineup.features.map((f) => f.text)).not.toContain("Your own domain, hosting and SSL");
    expect(PRICING_PAGE.groups.flatMap((g) => g.rows).map((r) => r.label)).not.toContain("Your own domain, hosting and SSL");
  });

  it("no line or trust item claims domain ownership while there is no domain", async () => {
    const retired = "Month to month, no setup fee, the domain is yours";
    expect(TIER_LINEUPS.foundation.features.map((f) => f.text)).not.toContain(retired);
    expect(PRICING_PAGE.groups.flatMap((g) => g.rows).map((r) => r.label)).not.toContain(retired);
    expect(trustItems(NO_CONDITIONS_MET)).toEqual(["Month to month", "No setup fee"]);
    expect(trustItems({ ...ALL_CONDITIONS_MET, domain_flow: false })).toEqual(["Month to month", "No setup fee"]);
    expect(trustItems({ ...NO_CONDITIONS_MET, domain_flow: true })).toEqual(["Month to month", "No setup fee", "Your domain is yours"]);
    expect(trustItems()).toEqual(trustItems(FEATURE_CONDITIONS));
    const html = await landing();
    const trust = html.slice(html.indexOf('<ul class="trust-row"'), html.indexOf("</ul>", html.indexOf('<ul class="trust-row"')));
    for (const item of trustItems()) expect(trust).toContain(item);
    if (!PURCHASE_INCLUDES_DOMAIN_FLOW) {
      expect(trust).not.toContain("Your domain is yours");
      expect(html).not.toContain(retired);
    }
    const compact = (conditions: FeatureConditions) =>
      text(renderToStaticMarkup(createElement(TierLadder, { compact: true, conditions })));
    expect(compact({ ...NO_CONDITIONS_MET, domain_flow: true })).toContain("Your domain is yours");
    expect(compact(NO_CONDITIONS_MET)).not.toContain("Your domain is yours");
  });

  it("issue #139: the preview line is included under every condition, and the five unbuilt features are off every card and row", () => {
    for (const conditions of [NO_CONDITIONS_MET, ALL_CONDITIONS_MET]) {
      expect(tierLineup("foundation", conditions).features.find((f) => f.text === PREVIEW_ITEM)?.tag).toBeNull();
      const previewRow = compareRow(compareHtml(conditions), PREVIEW_ITEM);
      expect(previewRow).toContain(FOUNDATION_INCLUDED_CELL);
      expect(previewRow).not.toContain("Coming soon");
      for (const label of NOT_BUILT_ITEMS) {
        expect(tierLineup("foundation", conditions).features.find((f) => f.text === label)?.tag, label).toBe("coming_soon");
        expect(compareRow(compareHtml(conditions), label), label).toContain(FOUNDATION_COMING_CELL);
      }
      const card = ladderHtml(conditions);
      const table = compareHtml(conditions);
      for (const label of REMOVED_ITEMS) {
        expect(card, label).not.toContain(label);
        expect(table, label).not.toContain(label);
      }
    }
    const everyLine = [...Object.values(TIER_LINEUPS).flatMap((l) => l.features.map((f) => f.text)), ...PRICING_PAGE.groups.flatMap((g) => g.rows.map((r) => r.label))];
    for (const label of REMOVED_ITEMS) expect(everyLine, label).not.toContain(label);
  });

  it("issue #53: the open pill reads For sale now only while live billing is on", () => {
    const pill = (label: string) => `<span class="status-pill status-open">${label}</span>`;
    const live = foundationCard(renderToStaticMarkup(createElement(TierLadder, { anchorTo: "#get-started", gate: "live" })));
    expect(live).toContain(pill("For sale now"));
    for (const gate of ["test", "live_disabled", "unconfigured"] as const) {
      const card = foundationCard(renderToStaticMarkup(createElement(TierLadder, { anchorTo: "#get-started", gate })));
      expect(card, gate).toContain(pill(ANCHOR_PILL));
      expect(renderToStaticMarkup(createElement(PricingCompare, { gate })), gate).toContain(ANCHOR_PILL);
    }
    expect(renderToStaticMarkup(createElement(PricingCompare, { gate: "live" }))).toContain("For sale now");
    // Beside a real Choose button the pill stays Open in every mode.
    const choosing = foundationCard(renderToStaticMarkup(createElement(TierLadder, { onAction: async () => undefined, gate: "live" })));
    expect(choosing).toContain(pill(PRICING_PAGE.statusForSale));
  });

  it("the Foundation pill matches its button: Taking requests (Waitlist open with the flag off) beside the anchor, Open beside Choose", async () => {
    const pill = (label: string) => `<span class="status-pill status-open">${label}</span>`;
    const anchored = foundationCard(renderToStaticMarkup(createElement(TierLadder, { anchorTo: WAITLIST_HREF })));
    expect(anchored).toContain(pill(ANCHOR_PILL));
    expect(anchored).toContain(`>${WAITLIST_BUTTON_LABEL}</a>`);
    expect(anchored).not.toContain(pill(PRICING_PAGE.statusForSale));
    const choosing = foundationCard(renderToStaticMarkup(createElement(TierLadder, { onAction: async () => undefined })));
    expect(choosing).toContain(pill(PRICING_PAGE.statusForSale));
    expect(choosing).toContain(`>${tierButtonLabel("Foundation")}</button>`);
    expect(choosing).not.toContain(PRICING_PAGE.statusOpen);
    expect(choosing).not.toContain(PRICING_PAGE.statusTakingRequests);
    // /claim: no buy button on the card, so the pill does not say Open (#28's rule).
    const informational = foundationCard(renderToStaticMarkup(createElement(TierLadder, {})));
    expect(informational).toContain(pill(ANCHOR_PILL));
    expect(informational).not.toContain(pill(PRICING_PAGE.statusForSale));
    expect(PRICING_PAGE.statusForSale).toBe("Open");
    const html = await landing();
    expect(foundationCard(html)).toContain(pill(ANCHOR_PILL));
  });

  it("the ship line carries the photo sentence only while photo links reach real owners, in every billing mode", () => {
    const off = tierSummary("foundation", NO_CONDITIONS_MET).ship;
    const on = tierSummary("foundation", { ...NO_CONDITIONS_MET, photo_links: true }).ship;
    expect(off).toBe("A site written for your business from the facts you confirm. We host it.");
    expect(on).toBe(`${off} ${FOUNDATION_PHOTO_SENTENCE}`);
    expect(tierSummary("foundation").ship.includes(FOUNDATION_PHOTO_SENTENCE)).toBe(realOwnerConditionsMet());
    expect(tierSummary("foundation", ALL_CONDITIONS_MET).ship).toBe(on);
  });

  it("the ship line and the promise claim nothing the lineup tags Coming soon", () => {
    for (const conditions of CONDITION_SETS) {
      const lineup = tierLineup("foundation", conditions);
      const ship = tierSummary("foundation", conditions).ship;
      const tagged = (label: string) => lineup.features.find((f) => f.text === label)?.tag === "coming_soon";
      if (tagged("Photos from your phone, checked before they go up")) expect(ship).not.toMatch(/photo/i);
      if (tagged("Quote request form with an email for each request")) expect(lineup.promise).not.toMatch(/request/i);
      for (const line of [ship, lineup.promise]) expect(line).not.toMatch(/domain|sitemap|schema|tap-to-call/i);
    }
  });

  it("with today's flags the promise line makes no claim about requests", async () => {
    const promise = tierLineup("foundation").promise;
    expect(promise).toBe("A site written from the facts you confirm, hosted by us.");
    expect(promise).not.toMatch(/request/i);
    // Issue #53: a call-only launch never sends requests, so the fallback became the promise.
    expect(TIER_LINEUPS.foundation.promise).toBe(promise);
    expect(TIER_LINEUPS.foundation.promiseUntil).toBeUndefined();
    const card = foundationCard(await landing());
    expect(card).toContain(`<p class="np-small promise">${promise}</p>`);
    expect(card).not.toMatch(/sends you every request/);
  });

  it("today's landing card renders the Coming soon tag on its key waiting items, and today's table on all three", async () => {
    const html = await landing();
    const card = foundationCard(html);
    // Issue #139: the preview line ships, so it carries no tag.
    expect(card).toContain(`<span class="feature-text">${PREVIEW_ITEM}</span>`);
    expect(card).not.toContain("Preview of your finished site");
    expect(card).not.toContain("coming-tag");
    for (const label of REMOVED_ITEMS) expect(card, label).not.toContain(label);
    const table = html.slice(html.indexOf('class="pc-table"'), html.indexOf("</table>"));
    for (const label of REMOVED_ITEMS) expect(table, label).not.toContain(label);
    for (const label of [...WAITING_ITEMS, ...NOT_BUILT_ITEMS]) {
      const row = compareRow(table, label);
      expect(row, label).toContain(FOUNDATION_COMING_CELL);
      expect(row, label).not.toContain('aria-label="Included"');
    }
    expect(compareRow(table, "Hosting and SSL")).toContain(FOUNDATION_INCLUDED_CELL);
  });

  it("with every condition met, everything but the unbuilt line renders as included", () => {
    const lineup = tierLineup("foundation", ALL_CONDITIONS_MET);
    expect(lineup.promise).toBe(TIER_LINEUPS.foundation.promise);
    for (const feature of lineup.features) expect(feature.tag, feature.text).toBe(NOT_BUILT_ITEMS.includes(feature.text) ? "coming_soon" : null);
    const card = foundationCard(ladderHtml(ALL_CONDITIONS_MET));
    expect(card).toContain(`<p class="np-small promise">${TIER_LINEUPS.foundation.promise}</p>`);
    expect(card.match(/coming-tag/g) ?? []).toHaveLength(NOT_BUILT_ITEMS.length);
    for (const [label] of CONDITIONAL_ITEMS) expect(card).toContain(`<span class="feature-text">${label}</span>`);
    const table = compareHtml(ALL_CONDITIONS_MET);
    // Issue #129: every column is open, and the preview row is on all three plans.
    expect(table.split(FOUNDATION_COMING_CELL)).toHaveLength(NOT_BUILT_ITEMS.length * TIERS.length + 1);
    for (const [label] of CONDITIONAL_ITEMS) expect(compareRow(table, label), label).toContain(FOUNDATION_INCLUDED_CELL);
  });

  it("each conditional line is tagged while its own condition is unmet and included when it alone is met", () => {
    for (const [label, condition] of CONDITIONAL_ITEMS) {
      const feature = TIER_LINEUPS.foundation.features.find((f) => f.text === label);
      expect(feature?.liveWhen, label).toBe(condition);
      const unmet = { ...ALL_CONDITIONS_MET, [condition]: false };
      const met = { ...NO_CONDITIONS_MET, [condition]: true };
      expect(tierLineup("foundation", unmet).features.find((f) => f.text === label)?.tag, `${label} unmet`).toBe("coming_soon");
      expect(tierLineup("foundation", met).features.find((f) => f.text === label)?.tag, `${label} met`).toBeNull();
      expect(compareRow(compareHtml(unmet), label), `${label} unmet`).toContain(FOUNDATION_COMING_CELL);
      expect(compareRow(compareHtml(met), label), `${label} met`).toContain(FOUNDATION_INCLUDED_CELL);
    }
  });

  it("in every combination, no Foundation item is untagged while its condition is false, and the table agrees with the card", () => {
    for (const conditions of CONDITION_SETS) {
      const lineup = tierLineup("foundation", conditions);
      const card = foundationCard(ladderHtml(conditions));
      const table = compareHtml(conditions);
      const rows = compareGroups(conditions).flatMap((g) => g.rows);
      TIER_LINEUPS.foundation.features.forEach((source, i) => {
        const item = lineup.features[i]!;
        const waiting = source.notBuilt === true || (source.liveWhen !== undefined && !conditions[source.liveWhen]);
        expect(item.tag === "coming_soon", `${source.text} ${JSON.stringify(conditions)}`).toBe(waiting);
        expect(card).toContain(`<span class="feature-text">${item.text}${tagMarkup(item.tag)}</span>`);
        const row = rows.find((r) => r.label === source.text);
        if (row) {
          expect(row.cells.foundation === "coming_soon", source.text).toBe(waiting);
          if (waiting) expect(compareRow(table, source.text)).toContain(FOUNDATION_COMING_CELL);
        }
      });
      // Every row that waits and covers Foundation restates a Foundation item that waits the same way.
      for (const row of PRICING_PAGE.groups.flatMap((g) => g.rows).filter((r) => (r.liveWhen || r.notBuilt) && r.cells.foundation !== false)) {
        const feature = TIER_LINEUPS.foundation.features.find((f) => f.text === row.label);
        expect(feature?.liveWhen, row.label).toBe(row.liveWhen);
        expect(feature?.notBuilt, row.label).toBe(row.notBuilt);
      }
      // And every Foundation item that waits has a row that waits the same way.
      for (const feature of TIER_LINEUPS.foundation.features.filter((f) => f.liveWhen || f.notBuilt)) {
        const row = PRICING_PAGE.groups.flatMap((g) => g.rows).find((r) => r.label === feature.text);
        expect(row?.liveWhen, feature.text).toBe(feature.liveWhen);
        expect(row?.notBuilt, feature.text).toBe(feature.notBuilt);
      }
      expect(/request/i.test(lineup.promise), JSON.stringify(conditions)).toBe(false);
    }
  });

  it("issue #53: a call-only launch, so no Foundation item or promise mentions requests or a domain", () => {
    for (const feature of TIER_LINEUPS.foundation.features) expect(feature.text, feature.text).not.toMatch(/request|domain/i);
    expect(TIER_LINEUPS.foundation.promise).not.toMatch(/request/i);
    expect(TIER_SUMMARIES.foundation.coming).toBeNull();
  });

  it("Growth and Command change with no condition but photo_links and command_service, and only on their items (issues #66 and #70)", () => {
    for (const id of ["growth", "command"] as const) {
      expect(tierLineup(id, { ...ALL_CONDITIONS_MET, photo_links: false, command_service: false }), id).toEqual(tierLineup(id, NO_CONDITIONS_MET));
      expect(tierLineup(id).promise).toBe(TIER_LINEUPS[id].promise);
      // Issue #26: only the unbuilt items read Coming soon, whatever the conditions.
      // Issue #66: the gallery is built, and reads Coming soon while the photo link cannot reach a real owner.
      // The Google lines are left out until proven (google-lines.test.ts); they come last, so the indexes hold.
      TIER_LINEUPS[id].features.filter((source) => !source.onlyWhen).forEach((source, i) => {
        const tag = tierLineup(id).features[i]!.tag;
        if (source.text === GROWTH_GALLERY_ITEM) {
          expect(source.liveWhen, source.text).toBe("photo_links");
          expect(source.notBuilt, source.text).toBeUndefined();
          expect(tag === "coming_soon", source.text).toBe(!realOwnerConditionsMet());
          expect(tierLineup(id, NO_CONDITIONS_MET).features[i]!.tag, source.text).toBe("coming_soon");
          expect(tierLineup(id, ALL_CONDITIONS_MET).features[i]!.tag, source.text).toBeNull();
          return;
        }
        // Issue #70: Command's refresh, landing pages and quarterly call are built behind COMMAND_SERVICE_ENABLED.
        if (COMMAND_SERVICE_ITEMS.includes(source.text)) {
          expect(id, source.text).toBe("command");
          expect(source.liveWhen, source.text).toBe("command_service");
          expect(source.notBuilt, source.text).toBeUndefined();
          expect(tag === "coming_soon", source.text).toBe(!COMMAND_SERVICE_ENABLED);
          expect(tierLineup(id, NO_CONDITIONS_MET).features[i]!.tag, source.text).toBe("coming_soon");
          expect(tierLineup(id, ALL_CONDITIONS_MET).features[i]!.tag, source.text).toBeNull();
          return;
        }
        expect(source.liveWhen, source.text).toBeUndefined();
        expect(tag === "coming_soon", source.text).toBe(source.notBuilt === true);
      });
    }
  });

  it("issue #129, Brendan: the seasonal refresh, ad landing pages and quarterly call are off the Command card and the table under every condition", () => {
    const rows = PRICING_PAGE.groups.flatMap((g) => g.rows);
    for (const label of COMMAND_SERVICE_ITEMS) {
      for (const id of ["foundation", "growth", "command"] as const) {
        for (const conditions of CONDITION_SETS) {
          expect(tierLineup(id, conditions).features.map((f) => f.text), `${id}: ${label}`).not.toContain(label);
        }
      }
      for (const conditions of CONDITION_SETS) {
        expect(compareGroups(conditions).flatMap((g) => g.rows.map((r) => r.label)), label).not.toContain(label);
      }
    }
    for (const row of rows) expect(row.liveWhen, row.label).not.toBe("command_service");
    expect(tierById("command").priceUsd).toBe(549);
  });

  it("issue #129: unbuilt review, profile, lead, call and gallery items are off the Growth and Command cards and the table", () => {
    const unbuilt = [
      "An instant reply to each customer who asks for a quote",
      "Review request emails to your past customers",
      "Google Business Profile kept current, once Google grants API access",
      "Local tracking number with a log of every call",
      "Drafted replies to your Google reviews",
      "A text to you for each new request",
      "A text back to callers you miss",
      "Two-way texting from your business number",
      "Seasonal offer or coupon banner",
      GROWTH_GALLERY_ITEM,
      // Built (#70), but owners get them only once `command_service` holds, which waits on CONTACT_INBOX_LIVE.
      ...COMMAND_SERVICE_ITEMS,
    ];
    const items = (["growth", "command"] as const).flatMap((id) => TIER_LINEUPS[id].features.map((f) => f.text));
    const rows = PRICING_PAGE.groups.flatMap((g) => g.rows.map((r) => r.label));
    for (const label of unbuilt) {
      expect(items, label).not.toContain(label);
      expect(rows, label).not.toContain(label);
    }
  });

  it("Keeper on PR #27 and issue #129: neither paid plan promises results or calls, and every Growth or Command item is included today", () => {
    expect(TIER_LINEUPS.growth.promise).toBe("More pages and more changes each month.");
    expect(TIER_LINEUPS.command.promise).toBe("Our largest plan.");
    for (const id of ["growth", "command"] as const) {
      // Issue #625: off sale until their features are live; the lineup rules below still hold for when each reopens.
      expect(tierById(id).available, id).toBe(false);
      const promise = tierLineup(id, ALL_CONDITIONS_MET).promise;
      expect(promise, id).not.toMatch(/jobs|customers|calls?\b|caught|counted|leads?\b|rank/i);
      for (const item of TIER_LINEUPS[id].features) {
        expect(item.planned, `${id}: ${item.text}`).not.toBe(true);
        expect(item.notBuilt, `${id}: ${item.text}`).not.toBe(true);
      }
      for (const item of tierLineup(id).features) expect(item.tag, `${id}: ${item.text}`).toBeNull();
      // No paid item waits on a condition, so none can turn Coming soon; none names an inbox-gated owner surface.
      for (const item of TIER_LINEUPS[id].features) {
        expect(item.liveWhen, item.text).toBeUndefined();
        expect(item.text, item.text).not.toMatch(/book|inbox|message us|named contact|landing page|refresh/i);
      }
      expect(TIER_SUMMARIES[id].coming, id).toBeNull();
    }
    // The table agrees: beyond the Foundation items both plans inherit (which
    // follow Foundation's own tag), no Growth or Command cell reads Planned or
    // Coming soon under today's conditions.
    const source = PRICING_PAGE.groups.flatMap((g) => g.rows);
    for (const row of compareGroups().flatMap((g) => g.rows)) {
      if (source.find((r) => r.label === row.label)?.cells.foundation === true) continue;
      for (const id of ["growth", "command"] as const) expect(["planned", "coming_soon"], `${row.label}: ${id}`).not.toContain(row.cells[id]);
    }
    // Issue #139: the preview row is included on all three plans, and the answer is present tense.
    const previewRow = compareRow(compareHtml(ALL_CONDITIONS_MET), PREVIEW_ITEM);
    // Issue #625: an off-sale column drops the pc-open class, so count the check marks.
    expect(previewRow.split('<span class="pc-check" role="img" aria-label="Included"></span>')).toHaveLength(TIERS.length + 1);
    expect(previewRow).not.toContain("Coming soon");
    const answer = PRICING_PAGE.faq.find((f) => f.q === "Do I see the site before I pay?")?.a;
    expect(answer).toBe("Yes. We build your site first. You look at it and check its facts before you choose a plan.");
    expect(answer).not.toMatch(/when we open|that is the plan/i);
  });

  it("the Coming soon question renders exactly when a card or cell shows the tag (issue #72)", () => {
    const qs = (c: FeatureConditions) => pricingFaq(c).map((f) => f.q);
    expect(qs(ALL_CONDITIONS_MET)).not.toContain("What does Coming soon mean?");
    expect(compareHtml(ALL_CONDITIONS_MET)).not.toMatch(/coming soon/i);
    // A conditional line that turns off takes the tag, and the question that explains it comes back.
    const off = { ...ALL_CONDITIONS_MET, fact_confirm: false };
    expect(qs(off)).toContain("What does Coming soon mean?");
    expect(compareHtml(off)).toContain("What does Coming soon mean?");
    // Every other question always renders, in order.
    const others = PRICING_PAGE.faq.map((f) => f.q).filter((q) => !/^What does .+ mean\?$/.test(q));
    expect(qs(ALL_CONDITIONS_MET)).toEqual(others);
  });

  it("the pricing questions explain every tag the page renders", async () => {
    const html = await landing();
    const tags = [...html.matchAll(/<span class="planned-tag[^"]*">([^<]+)<\/span>/g)].map((m) => m[1] as string);
    // Issue #129: no paid card carries a Planned item now. Issue #139: the preview line shipped, so with
    // today's flags no line on the landing is tagged at all.
    expect(new Set(tags)).toEqual(new Set());
    for (const tag of new Set(tags)) expect(PRICING_PAGE.faq.map((f) => f.q)).toContain(`What does ${tag} mean?`);
    // Issue #72: with nothing tagged, no "What does <tag> mean?" question renders either.
    expect(html).not.toContain("What does Coming soon mean?");
    expect(html).not.toContain("What does Planned mean?");
    const comingSoon = PRICING_PAGE.faq.find((f) => f.q === "What does Coming soon mean?")!;
    // Issue #129: the answer must not say every item on a buyable plan is included now. It still explains
    // the tag a conditional line takes if its switch turns off (fact_confirm).
    expect(comingSoon.a).toBe("An item tagged Coming soon is not included in your plan today. We add it only once it works.");
    expect(comingSoon.a).not.toMatch(/every item|included now/i);
    const building = PRICING_PAGE.faq.find((f) => f.q === "What are you still building?")!.a;
    for (const item of ["an instant reply to quote requests", "a seasonal offer banner", "a text back to missed callers", "two-way texting"]) {
      expect(building, item).toContain(item);
    }
    // Issue #66: the before and after gallery is built, so the answer must not call it unbuilt, and the list still reads.
    expect(building).not.toMatch(/before and after|gallery/i);
    expect(building).toMatch(/^Google Business Profile updates, review request emails, an instant reply to quote requests, /);
    // Issue #72: the #70 lines reach Command owners while command_service holds, so the answer must not call them unbuilt.
    expect(FEATURE_CONDITIONS.command_service).toBe(true);
    for (const item of ["quarterly page refresh", "landing pages for ad campaigns", "quarterly call", "named contact"]) {
      expect(building, item).not.toContain(item);
    }
  });
});

describe("issue 9: repeated home-page promises", () => {
  it("keeps each compliance string in its answering section without rewording it", async () => {
    const html = await landing();
    expect(occurrences(html, "A Google Business Profile is free to create and manage yourself.")).toBe(1);
    expect(occurrences(html, "We will not promise you a ranking or a number of calls.")).toBe(1);
    expect(occurrences(html, "No made-up reviews, awards or licenses.")).toBe(1);
    expect(occurrences(html, EXPORT_SITE_NO_DOMAIN)).toBe(1);
    expect(occurrences(html, DOMAIN_IF_WE_REGISTER)).toBe(1);
    expect(occurrences(html, FAQ_RANKINGS.before)).toBe(1);
    expect(occurrences(html, "Cancel anytime")).toBe(1);
    expect(occurrences(html, "no notice period")).toBe(1);
    expect(occurrences(html, "ask to own your Google profile")).toBe(1);
    expect(html).not.toContain(LADDER_LINE.ship);
    expect(html).not.toContain(LADDER_LINE.coming);
    expect(html).toContain(`<div class="faq-a"><p>${FAQ_RANKINGS.before} ${RANKINGS_NOTHING_MOVES} ${FAQ_RANKINGS.after}</p></div>`);
    expect(html).not.toContain(`<p>${FAQ_RANKINGS.first}</p><p>${FAQ_RANKINGS.before}`);
    expect(html).toContain(`<p class="np-lead hero-sub">${firstSentence(HERO_SUBHEAD)}</p>`);
    expect(html).not.toContain("No setup fee. No long-term contract. No sales call.");
  });
});

describe("item 8: hero, hero panel, claim pitch (the owner block is pinned in html.test.ts)", () => {
  it("the panel rows are the approved lines; the sprint gg headline gave way to K3-H2", async () => {
    const headline = "The site is yours, and so is your Google profile. We build the site and host it.";
    approved(headline);
    approved("Stays yours. We never ask to own it.");
    const html = await landing();
    expect(html).not.toContain(headline);
    expect(html).toContain(`<h1 class="np-display">${HERO_HEADLINE}</h1>`);
    const own = html.slice(html.indexOf('id="own"'), html.indexOf('id="checked"'));
    expect(own).not.toContain(DOMAIN_IF_WE_REGISTER);
    // Each dt carries its decorative icon first, in the band 10 drawing container (mm1 question 3), then the label.
    expect(html).toMatch(/<dt><div class="lp-draw d-own" aria-hidden="true"><svg [^>]*>.*?<\/svg><\/div>Google profile<\/dt><dd>Stays yours. We never ask to own it.<\/dd>/);
  });

  it("the claim pitch's first paragraph is the approved line, rendered", async () => {
    approved(CLAIM_PITCH[0] as string);
    expect(CLAIM_PITCH[0]?.startsWith(`${DOMAIN_IF_WE_REGISTER} `)).toBe(true);
    const html = await claimSent();
    expect(html).toContain(`<p class="np-lead">${CLAIM_PITCH[0]}</p>`);
  });

  it("the retired present-tense lines are gone from src/", () => {
    for (const retired of [
      "You own the domain, the site and the Google profile. We do the work.",
      "Registered in your name, not ours.",
      "Stays yours. We work on it as your manager.",
      "The domain goes in your name, not ours.",
      "we work on it as your manager, which is how Google requires",
    ]) {
      expect(filesContaining(retired), retired).toEqual([]);
    }
  });
});

/**
 * The sprint gg status section of docs/03 (INV-28, "Status 2026-09-27, the
 * sprint gg copy and wave A reviewed before push"): growth's 8.2 and 8.3
 * re-cuts and GG-P1. Each line is asserted equal to the text quoted there.
 */
const GG_STATUS = DOC.slice(
  DOC.indexOf("**Status 2026-09-27, the sprint gg copy and wave A reviewed before push"),
  DOC.indexOf("## INV-29:"),
);

describe("8.2 and 8.3, approved verbatim, option A each, in one change", () => {
  it("the panel title is the approved words, now band 10's heading, which names the band as the aria-label did (mm1, question 1)", async () => {
    withReference((e) => e(GG_STATUS.length).toBeGreaterThan(1000));
    expect(OWN_PANEL_TITLE).toBe("What we never own");
    withReference((e) => e(GG_STATUS).toContain(`Panel title and aria-label: "${OWN_PANEL_TITLE}"`));
    const html = await landing();
    expect(html).toContain(`<section class="np-section" id="own"><div class="np-container"><h2 class="np-h1 sec-title">${OWN_PANEL_TITLE}</h2>`);
    expect(html.split(OWN_PANEL_TITLE)).toHaveLength(2);
  });

  it("proof strip cell one is the approved figure over the approved caption", async () => {
    expect(PROOF_OWNERSHIP_CELL).toEqual({
      figure: "Yours, not ours",
      caption: "The site and the writing are yours. We never ask to own your Google profile.",
    });
    withReference((e) => e(GG_STATUS).toContain(`Proof strip cell one: "${PROOF_OWNERSHIP_CELL.figure}" over "${PROOF_OWNERSHIP_CELL.caption}"`));
    // The caption's first sentence is EXPORT_SITE_NO_DOMAIN's ownership clause (the coupling).
    expect(EXPORT_SITE_NO_DOMAIN.startsWith(PROOF_OWNERSHIP_CELL.caption.split(". ")[0] as string)).toBe(true);
    const html = await landing();
    expect(html).toContain(
      `<li class="stat-lead"><p class="np-h2 stat-figure">${PROOF_OWNERSHIP_CELL.figure}</p><p class="np-small stat-caption">${PROOF_OWNERSHIP_CELL.caption}</p></li>`,
    );
  });

  it("the retired title, aria-label and cell are gone from the page and from src/", async () => {
    const html = await landing();
    for (const retired of ["Yours from day one", "What is yours", "In your name<", "The domain is registered to you, not to us."]) {
      expect(html, retired).not.toContain(retired);
    }
    for (const retired of ["Yours from day one", '"What is yours"', "The domain is registered to you, not to us."]) {
      expect(filesContaining(retired), retired).toEqual([]);
    }
    expect(filesContaining('stat-figure">In your name<')).toEqual([]);
  });
});

describe("8.6 rankings answer, growth's proposal A approved verbatim", () => {
  it("renders the approved sentences between the unchanged ones", async () => {
    // Issue #128 re-cut the last clause; the line is pinned in ISSUE_128_PINNED.
    expect(RANKINGS_NOTHING_MOVES).toBe(
      "Signing up does not change your current site. Once your plan is serving the site we build, anyone with its address can open it. Search engines are told not to list it unless we have approved that site for indexing.",
    );
    const html = await landing();
    // Issue #26 dropped the orphaned opener "A website is different: ".
    expect(html).toContain(
      `<p>Moving a site can cost you search position, and anybody who promises you otherwise is guessing. ${RANKINGS_NOTHING_MOVES} If you are mid-term with someone else, the cheapest month to switch is usually the month your term ends.</p>`,
    );
    expect(html).not.toContain("A website is different");
  });

  it("the retired sentence is gone from the page and from src/", async () => {
    const retired = "We keep your existing pages and their addresses where we can, and point the old addresses at the new ones where we cannot.";
    expect(await landing()).not.toContain("We keep your existing pages");
    expect(filesContaining(retired)).toEqual([]);
    expect(filesContaining("point the old addresses at the new ones")).toEqual([]);
  });
});

describe("GG-P1: the claimed state line, the preview banner and DISCLOSURE_GBP (the banner is rendered in html.test.ts)", () => {
  it("the claimed state line is the approved line, rendered", () => {
    expect(ACCOUNT_STATE_COPY.claimed).toBe("Pick a plan below when you're ready.");
    withReference((e) => e(GG_STATUS).toContain(`Approved: "${ACCOUNT_STATE_COPY.claimed}"`));
    const html = text(
      renderToStaticMarkup(
        AccountStatusLine({
          view: { state: "claimed", line: stateLine("claimed", { live: null, read: null }), canceledSiteLine: null, exportProfile: null, exportSite: null },
        }),
      ),
    );
    expect(html).toContain(ACCOUNT_STATE_COPY.claimed);
  });

  it("PRIVATE_LINK_ONLY is one constant: the renderer's, re-exported by billing copy", () => {
    expect(BILLING_PRIVATE_LINK_ONLY).toBe(PRIVATE_LINK_ONLY);
    expect(PREVIEW_BANNER_LINE).toBe(`Not public. ${PRIVATE_LINK_ONLY}`);
    withReference((e) => e(GG_STATUS).toContain(`Approved: "${PREVIEW_BANNER_LINE}"`));
    const billing = readFileSync(join(process.cwd(), "src/app/_lib/billing/copy.ts"), "utf8");
    expect(billing).not.toMatch(/const PRIVATE_LINK_ONLY\b/);
    expect(filesContaining('PRIVATE_LINK_ONLY = "')).toEqual(["src/lib/render/html.ts"].map((f) => join(process.cwd(), f)));
  });

  it("the landing disclosure is the approved DISCLOSURE_GBP", async () => {
    expect(DISCLOSURE_GBP.endsWith(" This fee is for the site, the writing, and the hosting, not for the profile itself.")).toBe(true);
    expect(await landing()).toContain(`<p class="np-disclosure">${DISCLOSURE_GBP}</p>`);
  });

  it("the three retired lines are gone from src/", () => {
    for (const retired of [
      "Not live yet. It goes live when you say so.",
      "It goes live when you say so.",
      "Pick a plan to publish your site.",
      "This fee is for the site, the writing, and the ongoing work, not for the profile itself.",
    ]) {
      expect(filesContaining(retired), retired).toEqual([]);
    }
  });
});

describe("the INV-26 amendment (sprint gg): offer surfaces render EXPORT_SITE_NO_DOMAIN", () => {
  it("the switch is off, and the landing and claim pages carry no domain export sentence", async () => {
    expect(OFFER_EXPORT_SITE).toBe(EXPORT_SITE_NO_DOMAIN);
    const landingHtml = await landing();
    expect(landingHtml).toContain(EXPORT_SITE_NO_DOMAIN);
    expect(landingHtml).not.toContain(EXPORT_SITE);
    expect(landingHtml).not.toContain(EXPORT_PROFILE);
    for (const html of [await claimSent()]) {
      expect(html).toContain(EXPORT_SITE_NO_DOMAIN);
      expect(html).not.toContain(EXPORT_SITE);
      // The pair: profile first, then the site sentence, never merged. The
      // profile sentence never runs alone (INV-26); the site sentence may, so the order is read
      // at every profile sentence, not at the first site sentence on the page.
      const profiles = [...html.matchAll(new RegExp(EXPORT_PROFILE.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "g"))].map((m) => m.index as number);
      expect(profiles.length).toBeGreaterThan(0);
      for (const at of profiles) {
        const next = html.indexOf(EXPORT_SITE_NO_DOMAIN, at);
        expect(next, "a site sentence follows the profile sentence").toBeGreaterThan(at);
        expect(betweenPairText(html.slice(at + EXPORT_PROFILE.length, next)), "and nothing but markup sits between them").toBe("");
      }
    }
  });

  it("the pair check refuses text joined to the profile sentence inside its own element (KK8-P1)", () => {
    expect(betweenPairText(" and</p><p>")).toBe("and");
    expect(betweenPairText("</p>\n  <p>")).toBe("");
  });

  it("no offer surface imports EXPORT_SITE directly: they read the switch", () => {
    for (const file of ["src/app/control/page.tsx", "src/app/control/claim/[slug]/page.tsx"]) {
      expect(readFileSync(join(process.cwd(), file), "utf8"), file).not.toMatch(/\bEXPORT_SITE\b/);
    }
  });
});

/**
 * docs/03-compliance.md, sprint kk: F2 FX1 (the landing product shot comes
 * off, blocking, before any traffic) and the F1 ruling's interim form pair,
 * which replaces both withdrawn promises in one change. Not skippable.
 */
const F1_RULING = DOC.slice(
  DOC.indexOf("**Ruling 2026-09-29 (sprint kk), the preview link a visitor asks for on our own form (F1).**"),
  DOC.indexOf("## INV-26:"),
);

/** The fixture's phone and licence numbers, in every shape a page could print them. */
const FIXTURE_NUMBERS = ["(313) 884-0142", "884-0142", "8840142", "884 0142", "2102214887"];
const WITHDRAWN_PROMISES = ["We'll build your site and send you the link", "We'll send the link when your site is built"];

describe("sprint kk FX1 and F1: no fixture numbers, no product shot, the interim form pair", () => {
  it("neither landing state carries a fixture phone or licence number, or the fixture's host", async () => {
    for (const html of [await landing(), await landing("1")]) {
      for (const n of FIXTURE_NUMBERS) expect(html, n).not.toContain(n);
      expect(html).not.toContain("vandenberg-roofing.customerready.app");
    }
  });

  it("the product shot is gone: no marketing image on the page, no shot file in public/, no import in src/", async () => {
    for (const html of [await landing(), await landing("1")]) {
      expect(html).not.toMatch(/product-(desktop|phone)/);
      expect(html).not.toContain('class="browser');
      expect(html).not.toContain("A finished CustomerReady site");
    }
    const marketing = join(process.cwd(), "public/marketing");
    const shots = existsSync(marketing) ? readdirSync(marketing).filter((f) => /^product-/.test(f)) : [];
    expect(shots).toEqual([]);
    expect(filesContaining("public/marketing/product-")).toEqual([]);
    expect(filesContaining("A finished CustomerReady site")).toEqual([]);
  });

  it("the interim pair is the ruling's text, word for word", () => {
    withReference((e) => e(F1_RULING.length).toBeGreaterThan(1000));
    withReference((e) => e(F1_RULING).toContain(`Before submit: "${INTEREST_BEFORE_SUBMIT}"`));
    withReference((e) => e(F1_RULING).toContain(`After submit: "${INTEREST_AFTER_SUBMIT}"`));
    for (const line of [INTEREST_BEFORE_SUBMIT, INTEREST_AFTER_SUBMIT]) expect(line).not.toMatch(/\blink\b/i);
  });

  it("the form renders the before-submit line, and the sent state the after-submit line (flag off); with /start on neither renders", async () => {
    for (const html of [await landing(), await landing("1")]) {
      expect(html).not.toContain(INTEREST_BEFORE_SUBMIT);
      expect(html).not.toContain(INTEREST_AFTER_SUBMIT);
    }
    const form = await landingWaitlist();
    expect(form).toContain(`<p class="np-lead">${INTEREST_BEFORE_SUBMIT}</p>`);
    expect(form).not.toContain(INTEREST_AFTER_SUBMIT);
    const sent = await landingWaitlist("1");
    expect(sent).toContain(`<p class="np-lead">${INTEREST_AFTER_SUBMIT}</p>`);
    expect(sent).not.toContain(INTEREST_BEFORE_SUBMIT);
  });

  it("both withdrawn promises, and the form lines that promised a build or a link, are gone from both states and from src/", async () => {
    for (const html of [await landing(), await landing("1")]) {
      for (const p of WITHDRAWN_PROMISES) expect(html, p).not.toContain(p);
      expect(html).not.toContain("Build My Site");
      expect(html).not.toContain("send you the link");
      expect(html).not.toContain("where to send it");
    }
    for (const p of [...WITHDRAWN_PROMISES, "We only use this to send you the link.", "Tell us your business name and where to send it."]) {
      expect(filesContaining(p), p).toEqual([]);
    }
  });

  it("no control host source file prints a fixture number", () => {
    const control = sourceFiles(join(process.cwd(), "src/app/control")).filter((f) => !/\.test\.tsx?$/.test(f));
    for (const file of control) {
      const body = readFileSync(file, "utf8");
      for (const n of FIXTURE_NUMBERS) expect(body.includes(n), `${file} ${n}`).toBe(false);
    }
  });
});

/**
 * Sprint kk landing v2 structure: the shared header and footer (spec 12.2 and
 * 12.12), the anchors the nav points at, and no link to a surface whose flag
 * is off. Words are unchanged except the chrome's labels.
 */
describe("issue 35: the waitlist form asks for the state", () => {
  it("keeps City (optional) and adds a required State select of the fifty states plus DC (flag off; /start asks for its own)", async () => {
    expect(await landing()).not.toContain('<form class="interest-form"');
    const html = await landingWaitlist();
    const form = html.slice(html.indexOf('<form class="interest-form"'), html.indexOf("</form>"));
    expect(form).toContain('<label for="city">City (optional)</label>');
    expect(form).toContain('<label for="state">State</label>');
    const select = form.match(/<select[^>]*name="state"[^>]*>[\s\S]*?<\/select>/)?.[0] ?? "";
    expect(select).toMatch(/required=""/);
    expect(select).toContain('<option value="" disabled="" selected="">Pick one</option>');
    expect([...select.matchAll(/<option value="([A-Z]{2})"/g)]).toHaveLength(51);
  });
});

describe("sprint kk: header nav, footer, anchors", () => {
  it("the header nav's anchors exist on the page", async () => {
    const html = await landing();
    expect(html).toContain('<section class="np-section tone-alt" id="pricing">');
    expect(html).toContain('<section class="np-section tone-alt" id="questions">');
    expect(html).toContain('id="get-started"');
    expect(html).toContain('href="/#pricing"');
    expect(html).toContain('href="/#questions"');
  });

  it("one footer, with KK10-E1 as its first line; DISCLOSURE_GBP left the footer, which states no price (ruling ll1)", async () => {
    const html = await landing();
    expect(html.match(/<footer class="np-footer">/g)).toHaveLength(1);
    expect(html).toContain(`<p class="np-footer-line">${COPY.FOOTER_ENTITY_LINE}</p>`);
    expect(html).not.toContain("CustomerReady, a product of The North.");
    expect(html.slice(html.indexOf('<footer class="np-footer">'))).not.toContain(DISCLOSURE_GBP);
  });

  it("privacy, terms and the approved samples gallery are linked", async () => {
    for (const html of [await landing(), await landing("1")]) {
      expect(html).toContain('href="/privacy"');
      expect(html).toContain('href="/terms"');
      expect(html).toContain('href="/samples"');
    }
  });

  it("still no new build promise: the interim button, and How it works in approved words", async () => {
    const html = await landing();
    // Issue #26: the hero and the Foundation card land on the waitlist form, and say so,
    // while the flag is off; with it on they go to /start in issue #53's approved words.
    expect(html).toContain('href="/start">Get your site started</a>');
    expect(html).not.toContain("Join the waitlist");
    expect(await landingWaitlist()).toContain('href="#get-started">Join the waitlist</a>');
    expect(html).not.toContain("Ask for Yours");
    expect(html).not.toContain("Choose Foundation");
    expect(html).not.toContain("See Yours First");
    expect(html).toContain(`<h3 class="np-h3">${STEP_BUILD.title}</h3>`);
    // Issue #139: plans are for sale, so step 1 no longer says "When we open".
    expect(STEP_BUILD.title).toBe("We build your site first.");
    expect(html).not.toMatch(/when we open/i);
    expect(html).not.toContain("We build it first.");
    expect(html).not.toContain("not a proposal");
    // Every build or send sentence on the page is an approved one; v2 adds
    // none of its own. The photo sentence, FOUNDATION_PHOTO_SENTENCE, is cut
    // while photo links are refused to real owners (photo_links).
    expect(html.match(/[^.>]*(We build|build your site|send you)[^.<]*/gi)?.map((m) => m.trim())).toEqual([
      // v6 order (15.2): who, then how it works, then what you get and the
      // later bands; the sentences are the same approved ones.
      "Who we build for",
      "We build your site first",
      ...(realOwnerConditionsMet() ? ["We send you a link so you can add photos from your phone"] : []),
      "We build the site and host it",
      // Issue #139: the pricing answer to "Do I see the site before I pay?" repeats step 1's words.
      "We build your site first",
      // The pricing panel now lists the TIER_LINEUPS items, so the card no
      // longer repeats the photo sentence.
      "Once your plan is serving the site we build, anyone with its address can open it",
    ]);
  });
});

/**
 * Landing v2 against docs/03 "Ruling 2026-09-29 (sprint kk3): landing v2 copy".
 * The ruling pins each line as `Approved: "..."`; the page builds only from
 * those, from the constants the ruling names as approved elsewhere, and from
 * the lines it keeps by reference (8.2 panel, 8.3 strip, 8.5 steps 1 and 2,
 * answers 4 to 6, the ladder). Every text node the page renders, in every
 * coupling branch, must be whole sentences of those lines, in order. A new
 * sentence fails. Nothing here is skippable.
 */
const SPEC = referenceDoc("docs/copy-funnel-spec.md")
  .replace(/^>\s?/gm, "")
  .replace(/\*\*/g, "")
  .replace(/\s+/g, " ");
const PINNED = [...KK3.matchAll(/Approved: "([^"]+)"/g)].map((m) => m[1] as string);

/** The kk3 lines the page uses, each a constant in landing-copy.ts. */
const K3_LINES: string[] = [
  HERO_EYEBROW,
  HERO_SUBHEAD,
  heroPriceLine(tierById("foundation").priceUsd),
  GET_PAGES,
  GET_PHONE_EVERY_PAGE,
  GET_PHONE_IF_ANY,
  GET_CHECKED,
  GET_HOSTING,
  GET_PHOTO_LINK,
  STEP_PAY_LIVE.title,
  STEP_PAY_LIVE.body,
  STEP_PAY_TEST.title,
  STEP_PAY_TEST.body,
  STEP_AFTER.title,
  STEP_AFTER.cancel,
  PRICING_LINE,
  WILL_NOT_HEADING,
  ...WILL_NOT_BEFORE_DOMAIN,
  ...WILL_NOT_AFTER_DOMAIN,
  FAQ_GOOGLE.q,
  FAQ_GOOGLE.a,
  FAQ_CALLS.q,
  FAQ_CALLS.a,
  FAQ_CANCEL.a,
  FAQ_AI.q,
  FAQ_AI.a,
  FAQ_TIME.q,
  FAQ_LOCATIONS.q,
  FAQ_LOCATIONS.a,
  FAQ_TERMS.q,
  FAQ_TERMS.a,
  FORM_FINE_PRINT,
  FORM_SENT_HEADING,
  FOOTER_NOT_GOOGLE,
];

/** "Constants approved elsewhere ... are imported and not pinned again." Name as the ruling lists it, then the values. */
const IMPORTED: [string, string[]][] = [
  ["DISCLOSURE_GBP", [DISCLOSURE_GBP]],
  ["LADDER_LINE", [LADDER_LINE.ship, LADDER_LINE.coming]],
  [
    "TIER_LINEUPS",
    TIERS.flatMap((t) => [
      TIER_LINEUPS[t.id].promise,
      TIER_LINEUPS[t.id].promiseUntil?.text ?? "",
      TIER_LINEUPS[t.id].leadIn ?? "",
      ...TIER_LINEUPS[t.id].features.map((feature) => feature.text),
    ]).filter(Boolean),
  ],
  ["PRICING_PAGE", pricingPageLines()],
  ["DOMAIN_IF_WE_REGISTER", [DOMAIN_IF_WE_REGISTER]],
  ["EXPORT_PROFILE", [EXPORT_PROFILE]],
  ["OFFER_EXPORT_SITE", [OFFER_EXPORT_SITE]],
  ["FOUNDATION_PHOTO_SENTENCE", [FOUNDATION_PHOTO_SENTENCE]],
  ["INTEREST_BEFORE_SUBMIT", [INTEREST_BEFORE_SUBMIT]],
  ["INTEREST_AFTER_SUBMIT", [INTEREST_AFTER_SUBMIT]],
];

/** Sprint gg re-cuts, quoted in docs/03's gg status, asserted there in the tests above and again here. */
const GG_LINES = [OWN_PANEL_TITLE, PROOF_OWNERSHIP_CELL.figure, PROOF_OWNERSHIP_CELL.caption];

/** Kept by reference: each is checked against the spec's text, and each group's reference sentence against the ruling. */
const BY_REFERENCE: { ruling: string; lines: string[] }[] = [
  {
    // 12.1 PASS; the spec's 12.1 keeps the panel and the strip as shipped.
    ruling: "**12.1, page order: PASS.**",
    lines: [
      PANEL_SITE_ROW,
      PANEL_PROFILE_ROW,
      STRIP_CELLS.noCall.figure,
      STRIP_CELLS.noCall.caption,
      STRIP_CELLS.cancel.figure,
      STRIP_CELLS.cancel.caption,
      STRIP_CELLS.priceCaption,
    ],
  },
  { ruling: "**12.5, what you get the day you pay.** Heading approved as drafted.", lines: [WHAT_YOU_GET_HEADING] },
  {
    ruling: "Until version L, the page runs 8.5 step 1, approved. The next step is 8.5 step 2 verbatim.",
    // Steps 1 and 2's other lines were re-cut in future tense (issue #26) and are in ISSUE_26_LINES.
    lines: [STEP_LOOK.title],
  },
  {
    ruling: "Answers 4 to 6 are unchanged and approved",
    lines: [FAQ_DOMAIN.q, FAQ_DOMAIN.rest, FAQ_CANCEL.q, FAQ_RANKINGS.q, FAQ_RANKINGS.first, FAQ_RANKINGS.after],
  },
  // The pricing panel keeps the footer line imported from the spec.
  { ruling: "The pricing panel no longer repeats the two ladder lines; it renders the CustomerReady lineup imported from `TIER_LINEUPS`.", lines: [LADDER_FOOTER] },
];

/** Names, not sentences: nav, section and field labels, tier names and prices, step numbers, alt and aria text. */
const LABELS = new Set<string>([
  "Coming soon",
  "Pricing",
  "Questions",
  "How it works",
  "Menu",
  "Sign in",
  "Samples",
  "Sample sites",
  "Terms",
  "Privacy",
  "Get started",
  "Sent",
  "Business name",
  "Email address",
  "City (optional)",
  // Issue #35: the waitlist form's required State select.
  "State",
  "Pick one",
  ...US_STATE_LIST.map((s) => s.name),
  "Domain",
  "Site",
  "Google profile",
  COPY.OPERATOR_NAME,
  COPY.OPERATOR_ADDRESS_LINE_1,
  COPY.OPERATOR_ADDRESS_LINE_2,
  COPY.OPERATOR_PHONE,
  COPY.OPERATOR_EMAIL,
  "Main",
  // Issue #422: the header's skip link, the same label every sample site's renderer uses.
  "Skip to content",
  "Footer",
  "CustomerReady",
  "CustomerReady, home",
  "Planned",
  // Issue #625: Growth and Command are off sale until their features are live; their pill, column status and disabled button read the issue #72 label.
  TIER_NOT_FOR_SALE,
  // Issue #26: the hero and Foundation card buttons, both landing on the waitlist form.
  HERO_BUTTON,
  WAITLIST_BUTTON_LABEL,
  "/mo",
  ...TIERS.flatMap((t) => [t.name, tierButtonLabel(t.name), `$${t.priceUsd}`, `$${t.priceUsd}/mo`]),
  // 14.4's figures and the run's date, from LANDING_PROOF_RUN, never typed
  // (kk4 C1 and C2, ruling ll1 V5-P5).
  ...proofLabels(LANDING_PROOF_RUN),
  "1",
  "2",
  "3",
  "4",
  "5",
  "6",
  // MM1-F2, issue #82: the names a committed shot puts on the page today
  // (trade, made-up name, the two alt texts, the address), not sentences.
  ...SAMPLE_SHOTS.flatMap((shot) => [shot.trade, shot.name, heroShotAlt(shot.trade), thumbnailAlt(shot.trade), sampleAddress(shot.slug)]),
]);

/** Every kk4 line the page renders or may render, each a constant in landing-copy.ts. */
const K4_LINES: string[] = [
  COPY.WHO_HEADING,
  ...COPY.WHO_ROWS.flatMap((r) => [r.kinds, r.site]),
  COPY.WHO_ANY_KINDS,
  COPY.LISTING_HEADING,
  COPY.LISTING_PROFILE.label,
  COPY.LISTING_PROFILE.noWork,
  COPY.LISTING_SITE.label,
  COPY.LISTING_SITE.build,
  COPY.CHECKED_HEADING,
  COPY.CHECKED_OFFHOST,
  COPY.CHECKED_NOTE,
  COPY.ASK_HEADING,
  COPY.ASK_DOMAIN,
  COPY.ASK_NOTICE,
  COPY.ASK_WRITING,
  COPY.ASK_PRICE.q,
  COPY.ASK_PRICE.a,
  COPY.TURNS_AWAY_HEADING,
  ...COPY.TURNS_AWAY,
  COPY.TURNS_AWAY_CLOSE,
  COPY.GET_CHECKED_HOME,
];
const PINNED_KK4 = [...KK4.matchAll(/Approved: "([^"]+)"/g)].map((m) => m[1] as string).filter((l) => l !== "...");

/** Every v5 line, each one constant in landing-copy.ts, each quoted in the ll1 ruling as Approved. */
const V5_NOW: string[] = [
  COPY.PHONE_HEADING,
  COPY.PHONE_LEAD,
  COPY.PHONE_CALL_FOLLOWS_IF_ANY,
  COPY.PHONE_TEXT,
  COPY.PHONE_SPEED,
  COPY.STEP_CHECK.title,
  COPY.STEP_CHECK.wrong,
  COPY.STEP_CHECK_HELD,
  COPY.WHO_LEAD_V5,
];
/** Approved, behind a flag that is false today: none renders now. */
const V5_GATED: string[] = [
  COPY.PHONE_CALL_FOLLOWS,
  COPY.SAMPLES_INTRO_V5,
  COPY.WILL_NOT_SELL_REQUESTS,
];
/** Approved, under `LEADS_REACH_OWNER` (and `LEAD_COUNT_LIVE` where the ruling says): none renders now. */
const V5_LEADS: string[] = [
  COPY.HERO_HEADLINE_LEADS,
  COPY.PHONE_QUOTE_FORM,
  COPY.REQUESTS_TO_EMAIL,
  COPY.REQUESTS_WEEKLY,
  COPY.REQUESTS_NOT_CALLS,
  COPY.STEP_LIVE_TITLE,
  COPY.GET_QUOTE_FORM,
  COPY.FAQ_CALLS_COUNT,
];
const V5_LINES = [...V5_NOW, ...V5_GATED, ...V5_LEADS];
/** `Approved: "..."`, and the gated form `Approved, under \`FLAG\`: "..."` the ll1 ruling also uses. */
const PINNED_LL1 = [...LL1.matchAll(/Approved(?:, [^:"]*)?: "([^"]+)"/g)].map((m) => m[1] as string);

/** Every kk10 line the page or its footer renders or may render, each a constant in landing-copy.ts. */
const K10_LINES: string[] = [
  COPY.FOUNDER_HEADING,
  COPY.FOUNDER_INTRO,
  COPY.FOUNDER_SIGNATURE,
  COPY.FOOTER_ENTITY_LINE,
  COPY.FOOTER_DBA_LINE,
  COPY.FOOTER_SERVICE_LINE,
];
const OPERATOR_LINES = [
  COPY.OPERATOR_NAME,
  COPY.OPERATOR_ADDRESS_LINE_1,
  COPY.OPERATOR_ADDRESS_LINE_2,
  COPY.OPERATOR_PHONE,
  COPY.OPERATOR_PHONE_HREF,
  COPY.OPERATOR_EMAIL,
];
const PINNED_KK10 = [...KK10.matchAll(/Approved: "([^"]+)"/g)].map((m) => m[1] as string);

/**
 * The labels 14.4 prints from the record: the speed range (V5-P5's figure,
 * with no per-design medians since ll1), "0" and the run's date. Empty while
 * both rows are off.
 */
function proofLabels(run: ProofRun | null): string[] {
  const out: string[] = [];
  const speed = speedRow(run);
  if (speed) out.push(speedFigure(speed));
  if (offHostRow(run)) out.push("0");
  if (run && (speed || offHostRow(run))) out.push(proofDateLabel(run.date));
  return out;
}

/** v6 (mm1): the two lines that render today, then the gated ones, each one constant, each quoted in the mm1 ruling as Approved. */
const V6_NOW: string[] = [COPY.PHONE_BUTTONS_LABEL, COPY.LISTING_EYEBROW];
const V6_GATED: string[] = [
  COPY.QUOTE_FORM_LABEL,
  COPY.REQUESTS_HEADING,
  COPY.REQUEST_STEPS.fill,
  COPY.REQUEST_STEPS.see.title,
  COPY.REQUEST_STEPS.see.landed,
  COPY.REQUEST_STEPS.see.urgent,
  COPY.REQUEST_STEPS.reply,
  COPY.REQUEST_STEPS.account.title,
  COPY.REQUEST_STEPS.account.list,
  COPY.REQUEST_STEPS.you.title,
  COPY.REQUEST_STEPS.you.never,
  COPY.OWN_REQUESTS_ROW.label,
  COPY.OWN_REQUESTS_ROW.text,
];
const V6_LINES = [...V6_NOW, ...V6_GATED];
const PINNED_MM1 = [...MM1.matchAll(/Approved(?:, [^:"]*)?: "([^"]+)"/g)].map((m) => m[1] as string);
/** The sample surfaces' lines, approved elsewhere and imported: SG4(a)'s label and K3-S2. */
// Issue #378: the /samples stock-photo note, word for word, also heads the home sample row.
const SAMPLE_LINES: string[] = [SAMPLE_LABEL, SAMPLE_CARD_LINK, SAMPLES_PHOTO_NOTE];

/**
 * Issue #26 copy fixes, not quoted in a docs/03 ruling: the rankings answer
 * without its orphaned opener, and the hero button that replaced K3-H5. The
 * hero button is also in LABELS, beside the Foundation card's waitlist label.
 * Then Keeper's review of PR #27: the hero headline that replaced K3-H2,
 * K3-D1 without its preview clause, steps 1 and 2 in future tense, the two
 * time answers in future tense, and the form's heading and button. Each is
 * pinned word for word below, so a change here fails until it is re-reviewed.
 */
/** The waitlist side of the hero and form lines (issue #53 pins both sides). */
const ISSUE_26_LINES: string[] = [
  FAQ_RANKINGS.before,
  COPY.HERO_BUTTON_WAITLIST,
  HERO_HEADLINE,
  GET_WEBSITE,
  COPY.FORM_WAITLIST,
  COPY.FORM_WAITLIST,
];
const ISSUE_26_PINNED: string[] = [
  "Moving a site can cost you search position, and anybody who promises you otherwise is guessing.",
  "Join the waitlist",
  "Websites for local businesses.",
  "A website written from what is public about your business. No made-up reviews, awards or licenses.",
  "Join the waitlist",
  "Join the waitlist",
];

/**
 * Issue #139: plans are for sale, and a plan is chosen only on /account for a
 * claimed site (reached from its preview link) whose facts the owner has
 * confirmed, so the four issue #26 lines that said "When we open" are present
 * tense. Pinned word for word; Brendan's visual pass may re-cut them.
 */
const ISSUE_139_LINES: string[] = [STEP_BUILD.title, FAQ_TIME.withAddress, FAQ_TIME.checkFacts, COPY.STEP_CHECK.before];
const ISSUE_139_PINNED: string[] = [
  "We build your site first.",
  "You look at your site and tell us if a fact is wrong. We haven't timed that with a real owner yet, so we won't give you a number.",
  "You look at your site and check its facts before you pay. After that, we host it, and you don't have to touch it. We haven't timed the first part with a real owner yet, so we won't give you a number.",
  "Before you pay, you check each fact your site is built from.",
];

/** Issue #53: the lines keyed on START_FORM_LIVE, both sides, quoted as Approved in the kk3 amendments. */
const ISSUE_53_LINES: string[] = [COPY.HERO_BUTTON_WAITLIST, COPY.HERO_BUTTON_START, COPY.FORM_WAITLIST, COPY.FORM_START];
const ISSUE_53_PINNED: string[] = ["Join the waitlist", "Get your site started", "Join the waitlist", "Tell us about your business"];

/**
 * Issue #131, Path A: the lines that replace the waitlist words while live
 * billing has the pill at "For sale now" and the start form is still off.
 * Pinned word for word; Brendan's visual pass may re-cut them.
 */
const ISSUE_131_LINES: string[] = [COPY.HERO_BUTTON_SALE, COPY.FORM_SALE, COPY.INTEREST_BEFORE_SUBMIT_SALE, COPY.INTEREST_AFTER_SUBMIT_SALE];
const ISSUE_131_PINNED: string[] = [
  "Request your site",
  "Request your site",
  "Leave your business and your email, and we'll email you once about starting your site.",
  "Thanks, we saved your request. Nothing is charged. We'll email you once about starting your site.",
];

/**
 * Issue #128: since PUBLISH_LIVE, outreach sites are public before the owner
 * sees them (ADR-0034 amendment), so the lines that called the site private
 * were re-cut to the approved outreach notice's facts. Pinned word for word;
 * Legal and Brendan's visual pass may re-cut them.
 */
const ISSUE_128_LINES: string[] = [STEP_BUILD.body, STEP_LOOK.body, STEP_AFTER.stays, RANKINGS_NOTHING_MOVES];
const ISSUE_128_PINNED: string[] = [
  "We will put together a real site for your business and may publish it on a customerready.app address, before anyone talks to you.",
  "While your site is not published, your preview is at a private link. Only people with the link can see it. You can look at it before you pay, and nothing is charged. We may publish it on a customerready.app address before you pay. The site says you have not reviewed it, and search engines are told not to list it. If you ask us to take it down, we aim to do that within 5 business days of confirming the request is from your business. If you ask us to remove one photo, we replace it with a plain placeholder right away while we look into it.",
  "If we published your site before you paid, the note saying you have not reviewed it comes off. Nothing new goes public until you look it over and confirm.",
  "Signing up does not change your current site. Once your plan is serving the site we build, anyone with its address can open it. Search engines are told not to list it unless we have approved that site for indexing.",
];

const CORPUS = [
  HERO_LOOK_FIRST,
  // Issue #476: under each plan card's button while it opens /start.
  START_BUTTON_NOTE,
  ...ISSUE_26_LINES,
  ...ISSUE_139_LINES,
  ...ISSUE_128_LINES,
  ...ISSUE_53_LINES,
  ...ISSUE_131_LINES,
  ...V6_LINES,
  ...SAMPLE_LINES,
  ...V5_LINES,
  ...K10_LINES,
  ...OPERATOR_LINES,
  ...K4_LINES,
  // Approved Dec 24, 2026: shown only once profile changes work.
  COPY.LISTING_PROFILE.onPlans,
  ...K3_LINES,
  ...IMPORTED.flatMap(([, values]) => values),
  ...GG_LINES,
  ...BY_REFERENCE.flatMap((g) => g.lines),
  // K3-Q1's second sentence, derived from the constant.
  firstSentence(DISCLOSURE_GBP),
];

/** Not the real inbox, so a test that passes proves the view renders what it is given, not a literal. */
const FAKE_INBOX = "owner@example.com";

const BASE: LandingState = landingStateFromEnv({ sent: false }, {});
const ALL_ON: LandingState = {
  sent: false,
  gate: "live",
  stripeCheckoutBuilt: true,
  privacyPage: true,
  termsPage: true,
  pageSetConfirmed: true,
  qaEveryPageConfirmed: true,
  phoneEveryPageConfirmed: true,
  samplesGallery: true,
  sampleShots: [],
  inbox: CONTACT_INBOX,
  dbaFiled: true,
  factConfirmStep: true,
  leadCaptureLive: true,
  leadCountLive: true,
  leadsReachOwner: true,
  profileManagement: true,
  photoLinks: true,
};

/** The landing as it was before MM1-F2 flipped (issue #82): no shot listed, so the hero keeps the wireframe and band 4 does not render. */
const NO_SHOTS: Partial<LandingState> = { sampleShots: [] };

function view(state: Partial<LandingState> = {}): string {
  return renderToStaticMarkup(createElement(Landing, { state: { ...BASE, ...state } }));
}

/** Every piece of text a visitor or a screen reader meets: text nodes, then alt, aria-label, title and placeholder values. */
function renderedTexts(html: string): string[] {
  const body = html
    .replace(/<style>[\s\S]*?<\/style>/g, "")
    .replace(/<!-- -->/g, "")
    // A "Who we build for" row links some of its words; it is still one sentence to read.
    .replace(/<p class="who-kinds">(.*?)<\/p>/g, (_, inner: string) => `<p>${inner.replace(/<[^>]+>/g, "")}</p>`);
  const attrs = [...body.matchAll(/\s(?:aria-label|alt|title|placeholder)="([^"]*)"/g)].map((m) => m[1] as string);
  return [...attrs, ...body.split(/<[^>]+>/)]
    .map((t) => text(t).trim())
    .filter((t) => t !== "");
}

function sentenceStarts(s: string): number[] {
  const out = [0];
  for (let i = 0; i < s.length - 1; i++) if (/[.?!]/.test(s[i] as string) && s[i + 1] === " ") out.push(i + 2);
  return out;
}
function sentenceEnds(s: string): Set<number> {
  const out = new Set([s.length]);
  for (let i = 0; i < s.length - 1; i++) if (/[.?!]/.test(s[i] as string) && s[i + 1] === " ") out.add(i + 1);
  return out;
}

/**
 * Null when the node is whole sentences of approved lines, run after run,
 * each run starting and ending on a sentence boundary of both the node and
 * the line it came from. Otherwise the first text that is not.
 */
function unapproved(node: string, corpus: readonly string[]): string | null {
  const nodeEnds = sentenceEnds(node);
  let pos = 0;
  while (pos < node.length) {
    let best = 0;
    for (const line of corpus) {
      const lineEnds = sentenceEnds(line);
      for (const k of sentenceStarts(line)) {
        let n = 0;
        while (pos + n < node.length && k + n < line.length && node[pos + n] === line[k + n]) n++;
        for (let len = n; len > best; len--) {
          if (nodeEnds.has(pos + len) && lineEnds.has(k + len)) {
            best = len;
            break;
          }
        }
      }
    }
    if (best === 0) return node.slice(pos);
    pos += best;
    if (node[pos] === " ") pos++;
  }
  return null;
}

function strayText(html: string, extraLabels: readonly string[] = []): string[] {
  const labels = new Set([...LABELS, ...extraLabels]);
  return renderedTexts(html)
    .filter((t) => !labels.has(t))
    .map((t) => unapproved(t, CORPUS))
    .filter((t): t is string => t !== null);
}

const GATES: BillingGate[] = ["unconfigured", "test", "live_disabled", "live"];

describe("kk3: the approved list itself", () => {
  itWithReference("the ruling is where the test reads it, and pins dozens of lines", () => {
    expect(KK3.length).toBeGreaterThan(5000);
    expect(PINNED.length).toBeGreaterThanOrEqual(50);
  });

  itWithReference("every kk3 constant the page uses is quoted in the ruling as Approved, word for word", () => {
    for (const line of K3_LINES) expect(PINNED, line).toContain(line);
  });

  it("issue #26 and Keeper's PR #27 lines are pinned word for word, and none promises a preview today", () => {
    expect(ISSUE_26_LINES).toEqual(ISSUE_26_PINNED);
    for (const line of ISSUE_26_LINES) {
      if (/before you pay/i.test(line)) expect(line, line).toMatch(/^(When we open|You will)/);
      expect(line, line).not.toMatch(/finished (site|website)|not a proposal|you can see all of it/i);
    }
  });

  it("issue #139: the present-tense lines are pinned, and none says when we open or promises a finished site", () => {
    expect(ISSUE_139_LINES).toEqual(ISSUE_139_PINNED);
    for (const line of ISSUE_139_LINES) {
      expect(line, line).not.toMatch(/when we open|waitlist|finished (site|website)|not a proposal|you can see all of it/i);
    }
  });

  it("issue #128: the re-cut lines are pinned, and none calls the site private", () => {
    expect(ISSUE_128_LINES).toEqual(ISSUE_128_PINNED);
    // Issue #476: step 2 opens with Terms section 1's preview link sentences; the site we may publish is still never called private.
    const preview = "While your site is not published, your preview is at a private link. Only people with the link can see it. ";
    expect(STEP_LOOK.body.startsWith(preview)).toBe(true);
    for (const line of ISSUE_128_LINES) expect(line.replace(preview, ""), line).not.toMatch(/private|nothing about it is public/i);
  });

  it("issue #128: the take-down time matches the take-down page's approved words", () => {
    expect(TAKEDOWN_COPY.sentBody).toContain("within 5 business days");
    expect(STEP_LOOK.body).toContain("within 5 business days of confirming the request is from your business");
  });

  it("issue #53: both sides of the START_FORM_LIVE lines are pinned and quoted in the ruling as Approved", () => {
    expect(ISSUE_53_LINES).toEqual(ISSUE_53_PINNED);
    withReference((e) => {
      for (const line of ISSUE_53_LINES) e(PINNED, line).toContain(line);
    });
    expect(COPY.HERO_BUTTON).toBe(START_FORM_LIVE ? COPY.HERO_BUTTON_START : COPY.HERO_BUTTON_WAITLIST);
    expect(COPY.FORM_HEADING).toBe(START_FORM_LIVE ? COPY.FORM_START : COPY.FORM_WAITLIST);
    expect(COPY.FORM_BUTTON).toBe(START_FORM_LIVE ? COPY.HERO_BUTTON_START : COPY.FORM_WAITLIST);
  });

  it("issue #131: the sale lines are pinned, never say waitlist or not building, and render only with live billing", () => {
    expect(ISSUE_131_LINES).toEqual(ISSUE_131_PINNED);
    for (const line of ISSUE_131_LINES) {
      expect(line, line).not.toMatch(/waitlist|not building|when we open/i);
      expect(line, line).not.toMatch(/\blink\b/i);
    }
    expect(COPY.heroButton(true, false)).toBe(COPY.HERO_BUTTON_SALE);
    expect(COPY.heroButton(false, false)).toBe(COPY.HERO_BUTTON_WAITLIST);
    expect(COPY.heroButton(true, true)).toBe(COPY.HERO_BUTTON_START);
    expect(COPY.formHeading(true, false)).toBe(COPY.FORM_SALE);
    expect(COPY.formHeading(false, false)).toBe(COPY.FORM_WAITLIST);
    expect(COPY.formHeading(true, true)).toBe(COPY.FORM_START);
    expect(COPY.formButton(true, true)).toBe(COPY.HERO_BUTTON_START);
    expect(COPY.formButton(true, false)).toBe(COPY.FORM_SALE);
    expect(COPY.formButton(false, false)).toBe(COPY.FORM_WAITLIST);
    expect(COPY.interestBeforeSubmit(true)).toBe(COPY.INTEREST_BEFORE_SUBMIT_SALE);
    expect(COPY.interestBeforeSubmit(false)).toBe(INTEREST_BEFORE_SUBMIT);
    expect(COPY.interestAfterSubmit(true)).toBe(COPY.INTEREST_AFTER_SUBMIT_SALE);
    expect(COPY.interestAfterSubmit(false)).toBe(INTEREST_AFTER_SUBMIT);
  });

  it("the hero price line is pinned at today's Foundation price, so a price change fails until it is ruled", () => {
    expect(tierById("foundation").priceUsd).toBe(149);
    withReference((e) => e(PINNED).toContain(heroPriceLine(tierById("foundation").priceUsd)));
  });

  itWithReference("the constants approved elsewhere are the ones the ruling names", () => {
    for (const [name] of IMPORTED) expect(KK3, name).toContain(`\`${name}\``);
    expect(GG_STATUS.length).toBeGreaterThan(1000);
    for (const line of GG_LINES) expect(GG_STATUS, line).toContain(`"${line}"`);
  });

  itWithReference("the by-reference lines are the spec's shipped words, and the ruling still makes each reference", () => {
    expect(SPEC).toContain('The approved "What we never own" panel (8.2) and the approved proof strip (8.3) stay as shipped.');
    for (const group of BY_REFERENCE) {
      expect(KK3, group.ruling).toContain(group.ruling);
      for (const line of group.lines) expect(SPEC, line).toContain(line);
    }
  });

  it("no label is a sentence", () => {
    for (const label of LABELS) expect(label, label).not.toMatch(/[.?!]$|[.?!] /);
  });

  it("every string landing-copy.ts exports is in the approved list, so a new unpinned constant fails", () => {
    const strings: string[] = [];
    const walk = (v: unknown): void => {
      if (typeof v === "string") strings.push(v);
      else if (Array.isArray(v)) v.forEach(walk);
      else if (v && typeof v === "object") Object.values(v).forEach(walk);
    };
    for (const [name, value] of Object.entries(COPY)) if (name !== "heroPriceLine") walk(value);
    for (const s of strings) expect(CORPUS, s).toContain(s);
  });
});

describe("kk3: every rendered sentence is approved, in every coupling branch", () => {
  it("today's page, both form states", async () => {
    for (const html of [await landing(), await landing("1")]) {
      expect(renderedTexts(html).length).toBeGreaterThan(80);
      expect(strayText(html)).toEqual([]);
    }
  });

  it("each gate, each flag, alone and all together, both form states", () => {
    const branches: Partial<LandingState>[] = [
      ...GATES.flatMap((gate) => [{ gate }, { gate, stripeCheckoutBuilt: true }]),
      { privacyPage: true },
      { termsPage: true },
      { privacyPage: true, termsPage: true },
      { pageSetConfirmed: true },
      { qaEveryPageConfirmed: true },
      { phoneEveryPageConfirmed: true },
      { samplesGallery: true },
      { inbox: CONTACT_INBOX },
      { inbox: FAKE_INBOX },
      { dbaFiled: true },
      ALL_ON,
    ];
    for (const branch of branches) {
      for (const sent of [false, true]) {
        const html = view({ ...branch, sent });
        expect(strayText(html, [CONTACT_INBOX, FAKE_INBOX]), JSON.stringify({ ...branch, sent })).toEqual([]);
      }
    }
  });

  it("the check bites: a sentence of our own, or an approved line cut mid-sentence, is caught", () => {
    const planted = view().replace(`<h1 class="np-display">${HERO_HEADLINE}</h1>`, "<h1>See your site first. We are the best.</h1>");
    expect(strayText(planted)).toEqual(["See your site first. We are the best."]);
    const clipped = view().replace(firstSentence(HERO_SUBHEAD), "We write it from what is public about your business");
    expect(strayText(clipped)).toEqual(["We write it from what is public about your business"]);
    const glued = view().replace(`<p class="np-lead hero-sub">${firstSentence(HERO_SUBHEAD)}</p>`, `<p>${firstSentence(HERO_SUBHEAD)} Guaranteed.</p>`);
    expect(strayText(glued)).toEqual(["Guaranteed."]);
  });
});

describe("kk3: the page, section by section", () => {
  it("12.3 hero: eyebrow, K3-H2, the first K3-H3 sentence, the interim button, then the price line", async () => {
    const html = await landing();
    const at = (s: string) => html.indexOf(s);
    // K3-H1 as amended 2026-10-17 (issue #35): nationwide, and nowhere a Michigan or Metro Detroit line.
    // Amended 2026-11-16 (issue #218): the only shops /start accepts are auto repair and marine service.
    // Amended 2026-11-16 (issue #240): /start takes any local business, so the eyebrow names no trade.
    expect(HERO_EYEBROW).toBe("For local businesses across the US");
    expect(html).not.toMatch(/Metro Detroit/);
    expect(html).toContain(`<p class="np-eyebrow hero-eyebrow">${HERO_EYEBROW}</p><h1 class="np-display">${HERO_HEADLINE}</h1>`);
    expect(html).toContain(`<p class="np-lead hero-sub">${firstSentence(HERO_SUBHEAD)}</p>`);
    expect(html).not.toContain(`<p class="np-lead hero-sub">${HERO_SUBHEAD}</p>`);
    expect(html).toContain(`<a class="np-btn np-btn-primary hero-cta" href="${WAITLIST_HREF}">${HERO_BUTTON}</a>`);
    const price = heroPriceLine(tierById("foundation").priceUsd);
    const [lead, rest] = [price.slice(0, price.indexOf(". ") + 1), price.slice(price.indexOf(". ") + 2)];
    expect(html).toContain(`<p class="hero-price"><span class="hero-price-lead">${lead}</span> <span>${rest}</span></p>`);
    expect(at(HERO_BUTTON)).toBeLessThan(at(lead));
    // The one line under the button, above the price line.
    expect(HERO_LOOK_FIRST).toBe("You can look at it before you pay, and nothing is charged.");
    expect(html).toContain(`${HERO_BUTTON}</a><p class="hero-look">${HERO_LOOK_FIRST}</p><p class="hero-price">`);
    expect(html).not.toContain(`<p class="np-disclosure hero-disclosure"`);
    // The ownership panel left the hero for band 10 (mm1, question 1).
    const hero = html.slice(at('<section class="np-section hero">'), at('class="np-section on-ink tight strip"'));
    expect(hero).not.toContain(OWN_PANEL_TITLE);
    expect(hero).not.toContain("own-");
    // A dl group holds only dt then dd (axe definition-list, Lighthouse a11y 100); the dt holds the icon's drawing container.
    const panel = html.slice(at('<dl class="own-list own-list-2">'), at("</dl>"));
    expect(panel.match(/<div class="own-row"><dt>/g)).toHaveLength(2);
    expect(panel.match(/<div class="own-row">/g)).toHaveLength(2);
    expect(panel.match(/<\/dt><dd>/g)).toHaveLength(2);
  });

  it("FX2: no sample row and no product shot while the gallery is closed; the only image is the logo", () => {
    for (const html of [view({ samplesGallery: false }), view({ samplesGallery: false, sent: true })]) {
      expect(html).not.toContain('id="samples"');
      expect(html).not.toContain("Look at this sample");
      expect(html).not.toContain("Every business below is made up.");
      expect(html.match(/<img /g)).toHaveLength(1);
      expect(html).toContain('alt="CustomerReady"');
    }
  });

  it("12.5: D1, D3's fallback, D5, D6 under photo_links; D2 and D4 wait on the pipeline's confirmations", async () => {
    const html = await landing();
    expect(html.includes(GET_PHOTO_LINK)).toBe(realOwnerConditionsMet());
    for (const line of [GET_WEBSITE, GET_HOSTING, ...(realOwnerConditionsMet() ? [GET_PHOTO_LINK] : [])]) {
      const cut = line.indexOf(". ");
      const lead = cut < 0 ? line : line.slice(0, cut + 1);
      expect(html, line).toContain(`<p class="get-lead">${lead}</p>`);
      if (cut >= 0) expect(html, line).toContain(`<p class="get-rest">${line.slice(cut + 2)}</p>`);
    }
    // K3-D3 is on since #78's visual approval, so today's phone line is the full one; the fallback is off.
    const phoneLine = PHONE_EVERY_PAGE_CONFIRMED ? GET_PHONE_EVERY_PAGE : GET_PHONE_IF_ANY;
    const phoneOff = PHONE_EVERY_PAGE_CONFIRMED ? GET_PHONE_IF_ANY : GET_PHONE_EVERY_PAGE;
    for (const off of [GET_PAGES, phoneOff, GET_CHECKED.split(". ")[0] as string]) expect(html, off).not.toContain(off);
    // 14.7: the phone line moved to 14.4 and is printed once, there.
    expect(html.split(phoneLine)).toHaveLength(2);
    expect(html).toContain(`<p>${phoneLine}</p>`);
    expect(html.indexOf(phoneLine)).toBeLessThan(html.indexOf('id="what-you-get"'));
    const on = text(view({ pageSetConfirmed: true, qaEveryPageConfirmed: true }));
    expect(on).toContain(GET_PAGES);
    expect(on).toContain(GET_CHECKED.split(". ")[1]);
  });

  it("K3-D3: the full phone line only with the designer's line and the no-phone refusal test, else the fallback", () => {
    expect(text(view({ phoneEveryPageConfirmed: false }))).toContain(GET_PHONE_IF_ANY);
    expect(text(view({ phoneEveryPageConfirmed: false }))).not.toContain(GET_PHONE_EVERY_PAGE);
    expect(text(view({ phoneEveryPageConfirmed: true }))).toContain(GET_PHONE_EVERY_PAGE.slice(0, -1));
    expect(text(view({ phoneEveryPageConfirmed: true }))).not.toContain("if you have one");
    // The flag cannot turn on without the refusal test on disk.
    if (PHONE_EVERY_PAGE_CONFIRMED) expect(existsSync(join(process.cwd(), NO_PHONE_REFUSAL_TEST))).toBe(true);
    // On since #78's visual approval: today's page carries the full line.
    expect(text(view(BASE))).toContain(PHONE_EVERY_PAGE_CONFIRMED ? GET_PHONE_EVERY_PAGE.slice(0, -1) : GET_PHONE_IF_ANY);
  });

  it("12.6 and 14.6: 8.5 steps 1 and 2, V5-W1 to W4 while the confirm step gates checkout, the pay step, then after you pay; no step on corrections", async () => {
    const html = await landing();
    const order = [STEP_BUILD.title, STEP_LOOK.title, COPY.STEP_CHECK.title, STEP_PAY_TEST.title, STEP_AFTER.title].map((t) =>
      html.indexOf(`<h3 class="np-h3">${t}</h3>`),
    );
    for (const i of order) expect(i).toBeGreaterThan(0);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(html.match(/<li class="how-step">/g)).toHaveLength(5);
    expect(html).toContain(
      `<h3 class="np-h3">${COPY.STEP_CHECK.title}</h3><p class="how-body">${COPY.STEP_CHECK.before}</p><p class="how-body">${COPY.STEP_CHECK.wrong}</p><p class="how-body">${COPY.STEP_CHECK_HELD}</p>`,
    );
    // Off with the flag: four steps, and none of V5-W1 to W4.
    const off = text(view({ factConfirmStep: false }));
    expect(off.match(/<li class="how-step">/g)).toHaveLength(4);
    for (const line of [COPY.STEP_CHECK.title, COPY.STEP_CHECK.before, COPY.STEP_CHECK.wrong, COPY.STEP_CHECK_HELD]) expect(off).not.toContain(line);
    expect(html).toContain(`<h3 class="np-h3">${STEP_AFTER.title}</h3><p class="how-body">${STEP_AFTER.stays}</p>`);
    expect(html.includes(`<p class="how-body">${STEP_AFTER.stays}</p><p class="how-body">${FOUNDATION_PHOTO_SENTENCE}</p>`)).toBe(
      realOwnerConditionsMet(),
    );
    for (const gone of ["You fix what's wrong", "Tell us before you pay", "You ask.", "We build it.</h3>", "for now", "For now"]) {
      expect(html, gone).not.toContain(gone);
    }
  });

  it("K3-W1 renders only when the live gate would create a live checkout session; K3-W2 otherwise", () => {
    for (const gate of GATES) {
      for (const built of [false, true]) {
        const html = text(view({ gate, stripeCheckoutBuilt: built }));
        const live = gate === "live" && built;
        expect(liveCheckoutWouldOpen(gate, built)).toBe(live);
        expect(html.includes(`<h3 class="np-h3">${STEP_PAY_LIVE.title}</h3><p class="how-body">${STEP_PAY_LIVE.body}</p>`), `${gate} ${built}`).toBe(live);
        expect(html.includes(`<h3 class="np-h3">${STEP_PAY_TEST.title}</h3><p class="how-body">${STEP_PAY_TEST.body}</p>`), `${gate} ${built}`).toBe(!live);
      }
    }
  });

  it("no live checkout exists yet: the flag stays off while Stripe's createCheckoutSession still throws", () => {
    const stripe = readFileSync(join(process.cwd(), "src/lib/providers/billing/stripe.ts"), "utf8").replace(/\s+/g, " ");
    const stillThrows = stripe.includes('async createCheckoutSession() { throw new BillingError("not_configured", NOT_IMPLEMENTED); }');
    if (stillThrows) expect(STRIPE_CHECKOUT_BUILT).toBe(false);
    // The decision reads the gate, never NODE_ENV or the host.
    const conditions = readFileSync(join(process.cwd(), "src/app/control/_components/landing-conditions.ts"), "utf8")
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/\/\/.*$/gm, "");
    expect(conditions).not.toMatch(/NODE_ENV|headers\(|\bhost\b/i);
    expect(conditions).toContain("billingGateOf(env)");
  });

  it("FOUNDATION_PHOTO_SENTENCE and K3-D6 ride photo_links (L10-gg2) in every billing mode, and the sentence is imported, never retyped", () => {
    expect(BASE.photoLinks).toBe(realOwnerConditionsMet());
    for (const gate of GATES) {
      const on = text(view({ gate, photoLinks: true }));
      expect(on, gate).toContain(`<p class="get-lead">${GET_PHOTO_LINK}</p>`);
      expect(on, gate).toContain(`<p class="how-body">${FOUNDATION_PHOTO_SENTENCE}</p>`);
      const off = text(view({ gate, photoLinks: false }));
      expect(off, gate).not.toContain(GET_PHOTO_LINK);
      expect(off, gate).not.toContain(FOUNDATION_PHOTO_SENTENCE);
    }
    for (const file of ["_components/landing.tsx", "_components/landing-copy.ts", "_components/landing-conditions.ts", "page.tsx"]) {
      const body = readFileSync(join(process.cwd(), "src/app/control", file), "utf8");
      expect(body, file).not.toContain(FOUNDATION_PHOTO_SENTENCE);
    }
  });

  it("12.7: K3-P1 above the ladder", async () => {
    const html = await landing();
    expect(html).toContain(`<h2 class="np-h1 sec-title">Pricing</h2><p class="np-lead sec-lead">${PRICING_LINE}</p>`);
    expect(html.indexOf(PRICING_LINE)).toBeLessThan(html.indexOf('data-tier="foundation"'));
  });

  it("12.8: the heading, without duplicated issue 9 lines, in order", async () => {
    const html = await landing();
    const lines = [WILL_NOT_BEFORE_DOMAIN[0], WILL_NOT_BEFORE_DOMAIN[1], ...WILL_NOT_AFTER_DOMAIN.slice(1), ...(LEAD_CAPTURE_LIVE ? [COPY.WILL_NOT_SELL_REQUESTS] : [])];
    expect(html).toContain(`<h2 class="np-h1 sec-title">${WILL_NOT_HEADING}</h2>`);
    const section = html.slice(html.indexOf('id="will-not"'), html.indexOf('id="questions"'));
    expect([...section.matchAll(/<p>([^<]*)<\/p>/g)].map((m) => m[1])).toEqual(lines);
  });

  it("K3-N6's coupling: the strip's No sales call cell and the form's no sales call line render beside it", async () => {
    const html = await landing();
    expect(html).toContain("We will not call you to sell you something.");
    expect(html).toContain(`<p class="np-h2 stat-figure">${STRIP_CELLS.noCall.figure}</p>`);
    expect(html).toContain(`<p class="np-small fine">${FORM_FINE_PRINT}</p>`);
    expect(FORM_FINE_PRINT).toBe("Sending the form is free and needs no card. We will not call you to sell you something. Plans are month to month.");
  });

  it("issue #267: Organization, WebSite and one Product per plan as JSON-LD, prices from the tiers, and nothing else scripted", async () => {
    const html = await homeMarkup();
    const blocks = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => JSON.parse(m[1] ?? "") as Record<string, unknown>);
    // Issue #625: one Service per tier for sale; Growth and Command carry no offer while off sale.
    expect(blocks.map((b) => b["@type"])).toEqual(["Organization", "WebSite", ...TIERS.filter((t) => t.available).map(() => "Service")]);
    expect(blocks.slice(2)).toHaveLength(1);
    const prices = blocks.slice(2).map((b) => (b.offers as { price: string }).price);
    expect(prices).toEqual(TIERS.filter((t) => t.available).map((t) => t.priceUsd.toFixed(2)));
    expect(html.replace(LD_JSON_BLOCK, "")).not.toMatch(/<script/);
  });

  it("12.10: a script-free accordion of Q1, Q2, 4, 5, 6, Q8 (K3-Q8's long answer while the inbox renders, else V5-Q8) and Q9; Q3 and Q10 wait on their conditions; no Q7", async () => {
    const html = await landing();
    expect(html).not.toMatch(/<script|onclick|onClick/);
    const qs = [...html.matchAll(/<summary><span class="faq-q">([^<]*)<\/span><\/summary>/g)].map((m) => m[1]);
    expect(qs).toEqual([FAQ_GOOGLE.q, FAQ_CALLS.q, FAQ_DOMAIN.q, FAQ_CANCEL.q, FAQ_RANKINGS.q, FAQ_TIME.q, FAQ_LOCATIONS.q, FAQ_TERMS.q]);
    expect(html.match(/<details class="faq-item">/g)).toHaveLength(qs.length);
    expect(html).toContain(`<div class="faq-a"><p>${FAQ_GOOGLE.a}</p></div>`);
    expect(html).not.toContain(`<div class="faq-a"><p>${FAQ_GOOGLE.a} ${firstSentence(DISCLOSURE_GBP)}</p></div>`);
    // CONTACT_INBOX_LIVE is on since #134, so the inbox renders and K3-Q8's long answer rides with it (KK10-C1).
    expect(html).toContain(`<div class="faq-a"><p>${FAQ_TIME.withAddress}</p></div>`);
    expect(html).not.toContain(FAQ_TIME.checkFacts);
    expect(html).toContain(`<div class="faq-a"><p>${FAQ_LOCATIONS.a}</p></div>`);
    expect(html).not.toContain(FAQ_AI.q);
    expect(html).toContain(FAQ_TERMS.q);
    // Issue #476: the cancel answer says there is no money-back guarantee (Terms section 8); nothing else speaks of one.
    expect(html.replace("There is no money-back guarantee.", "")).not.toMatch(/money-back|guarantee/i);
  });

  it("K3-Q3 renders only with the every-page gate confirmation, as K3-D4 does", () => {
    expect(text(view({ qaEveryPageConfirmed: false }))).not.toContain(FAQ_AI.q);
    const on = text(view({ qaEveryPageConfirmed: true }));
    expect(on).toContain(`<summary><span class="faq-q">${FAQ_AI.q}</span></summary><div class="faq-a"><p>${FAQ_AI.a}</p></div>`);
  });

  it("K3-Q8's full answer only while the inbox renders on the page, and the footer renders it (KK10-C1)", () => {
    const without = text(view({ inbox: null }));
    expect(without).toContain(FAQ_TIME.checkFacts);
    expect(without).not.toContain("you tell us if a fact is wrong");
    expect(without).toContain('class="np-footer-contact"');
    // Issue #26: the address shows once as the operator contact; the separate inbox block stays off.
    expect(COPY.OPERATOR_EMAIL).toBe(CONTACT_INBOX);
    expect(without).toContain(`<a href="mailto:${COPY.OPERATOR_EMAIL}">${COPY.OPERATOR_EMAIL}</a>`);
    expect(without).not.toContain('class="np-footer-inbox"');
    expect(without).not.toContain(FAQ_TIME.withAddress);
    for (const inbox of [CONTACT_INBOX, FAKE_INBOX]) {
      const withAddress = text(view({ inbox }));
      expect(withAddress).toContain(`<div class="faq-a"><p>${FAQ_TIME.withAddress}</p></div>`);
      // #318: an inbox equal to the operator email is not printed twice; a different one keeps its own line.
      if (inbox === COPY.OPERATOR_EMAIL) expect(withAddress).not.toContain('class="np-footer-inbox"');
      else expect(withAddress).toContain(`<p class="np-footer-inbox"><a href="mailto:${inbox}">${inbox}</a></p>`);
    }
    // Committed on since #134: the page's own state carries the one constant.
    expect(BASE.inbox).toBe(CONTACT_INBOX);
  });

  it("K3-Q10 ships only with both page flags on", () => {
    expect(text(view({ privacyPage: true, termsPage: false }))).not.toContain(FAQ_TERMS.q);
    expect(text(view({ privacyPage: false, termsPage: true }))).not.toContain(FAQ_TERMS.q);
    const both = text(view({ privacyPage: true, termsPage: true }));
    expect(both).toContain(`<div class="faq-a"><p>${FAQ_TERMS.a}</p></div>`);
    expect(both).toContain('href="/terms"');
    expect(both).toContain('href="/privacy"');
  });

  it("12.11 version T: no placeholder, the pinned heading, button and fine print; the sent state is K3-F4 and the office's line", async () => {
    // With /start on, band 18 is the link to /start (landing-retired.test.ts); the form below is the flag-off side.
    const live = await landing();
    expect(live).not.toContain("placeholder=");
    expect(live).toContain(`<h2 class="np-h1">${FORM_HEADING}</h2>`);
    expect(live).toContain(`href="/start">${FORM_BUTTON}</a>`);
    const form = await landingWaitlist();
    expect(form).not.toContain("placeholder=");
    expect(form).toContain(`<h2 class="np-h1">${COPY.FORM_WAITLIST}</h2>`);
    expect(form).toContain(`>${COPY.FORM_WAITLIST}</button>`);
    expect(form).not.toContain("Already claimed your site?");
    const sent = await landingWaitlist("1");
    expect(sent).toContain(`<h2 class="np-h1">${FORM_SENT_HEADING}</h2><p class="np-lead">${INTEREST_AFTER_SUBMIT}</p>`);
    expect(sent).not.toContain("Questions? Write to");
  });

  it("12.12: K3-G1 renders in the footer now", async () => {
    expect(await landing()).toContain(`<p class="np-footer-google">${FOOTER_NOT_GOOGLE}</p>`);
  });

  it("the Brendan items still out are never a placeholder", async () => {
    for (const html of [await landing(), await landing("1")]) {
      expect(html).not.toMatch(/\[[A-Z][A-Z ,.()]+\]/);
      expect(html).not.toMatch(/\{[a-z_]+\}/);
    }
  });

  it("the withdrawn and refused lines are absent in every branch", () => {
    const refused = [
      "See Yours First",
      "We write it from facts you confirm",
      "No contract.",
      "No fact goes on it that you didn't give us.",
      "A page for each service you confirm",
      "that you didn't confirm",
      "They say the same thing this page does.",
      "Software writes it",
      "with its own email",
      "linked at the bottom of every page",
      "for now",
      "For now",
      "The site is yours, and so is your Google profile.",
      "What this page says is the deal.",
      "It's yours when you say so.",
      "Is there a money-back guarantee?",
      "Hibu",
      "twelve-month",
      "e.g. Vandenberg Roofing",
    ];
    for (const branch of [BASE, ALL_ON, { ...BASE, sent: true }, { ...ALL_ON, sent: true }]) {
      const html = text(view(branch));
      for (const line of refused) expect(html, line).not.toContain(line);
    }
    for (const line of ["We write it from facts you confirm", "No fact goes on it that you didn't give us.", "They say the same thing this page does."]) {
      expect(filesContaining(line), line).toEqual([]);
    }
  });

  it("each pinned string lives in landing-copy.ts only; the view and the chrome import it", () => {
    for (const file of ["_components/landing.tsx", "page.tsx", "_components/site-chrome.tsx", "_components/landing-conditions.ts", "_components/sample-shots.ts"]) {
      const body = readFileSync(join(process.cwd(), "src/app/control", file), "utf8").replace(/&apos;/g, "'").replace(/\s+/g, " ");
      for (const line of [...K3_LINES, ...K10_LINES, ...V6_LINES]) expect(body.includes(line), `${file}: ${line}`).toBe(false);
    }
  });
});

/**
 * Every `.ts`/`.tsx` file under src/ whose text, read the way it renders
 * (whitespace collapsed, JSX's `&apos;` decoded), contains the line. This
 * file, the notices test and the renderer test, which name retired lines only
 * to assert them absent, are skipped.
 */
function filesContaining(line: string): string[] {
  const skip = new Set([
    join(process.cwd(), "src/app/control/page.test.ts"),
    join(process.cwd(), "src/app/_lib/accounts/notices.test.ts"),
    join(process.cwd(), "src/lib/render/html.test.ts"),
  ]);
  return sourceFiles(join(process.cwd(), "src")).filter((file) => {
    if (skip.has(file)) return false;
    const body = readFileSync(file, "utf8").replace(/&apos;/g, "'").replace(/\s+/g, " ");
    return body.includes(line);
  });
}

function sourceFiles(root: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(root)) {
    const path = join(root, name);
    if (statSync(path).isDirectory()) out.push(...sourceFiles(path));
    else if (/\.(ts|tsx)$/.test(name)) out.push(path);
  }
  return out;
}

/**
 * docs/03 "Status 2026-09-29 (sprint kk5)": the hero wireframe and the theme
 * showcase. The rendered-sentence check cannot see either condition: a digit
 * in the art would pass it as a label, and CSS generated content is not in
 * the markup at all.
 */
const HERO_ART_OPEN = '<div class="hero-art" aria-hidden="true">';

/** The outer HTML of the div that opens at `open`, by counting div depth. */
function divAt(html: string, open: string): string | null {
  const start = html.indexOf(open);
  if (start < 0) return null;
  const tags = /<(\/?)div\b[^>]*>/g;
  tags.lastIndex = start;
  let depth = 0;
  for (let m = tags.exec(html); m; m = tags.exec(html)) {
    depth += m[1] ? -1 : 1;
    if (depth === 0) return html.slice(start, m.index + m[0].length);
  }
  return null;
}

/** W1: every way the art could come to show a word, a number or a picture. Empty when it cannot. */
function heroArtViolations(html: string): string[] {
  const out: string[] = [];
  const opens = html.match(/<[^>]*class="hero-art"[^>]*>/g) ?? [];
  if (opens.length !== 1 || opens[0] !== HERO_ART_OPEN) out.push(`hero-art open tag: ${JSON.stringify(opens)}`);
  const art = divAt(html, HERO_ART_OPEN);
  if (art === null) return [...out, "hero-art not found"];
  const words = art.replace(/<!-- -->/g, "").replace(/<[^>]+>/g, "").trim();
  if (words !== "") out.push(`text node: ${words}`);
  for (const m of art.matchAll(/<(img|picture|svg|text|tspan|foreignObject|source|canvas|video|iframe|object)\b/gi)) out.push(`element: ${m[1]}`);
  for (const m of art.matchAll(/\s(alt|title|aria-label|aria-labelledby|aria-describedby|role|src|srcset|href)="/gi)) out.push(`attribute: ${m[1]}`);
  // aria-hidden stays on the root and nothing inside undoes it.
  if (/aria-hidden="false"/.test(art)) out.push("aria-hidden undone inside");
  return out;
}

/**
 * S1: every non-empty CSS `content:` value. Not `align-content` or
 * `justify-content`. The "Aa" specimen left with the showcase (ll1), so no
 * value is allowed any more.
 */
function cssContentViolations(css: string): string[] {
  return [...css.matchAll(/(?<![-\w])content\s*:\s*([^;}]*)/g)]
    .map((m) => (m[1] as string).trim())
    .filter((v) => !['""', "''"].includes(v));
}

function styleBlocks(html: string): string[] {
  return [...html.matchAll(/<style>([\s\S]*?)<\/style>/g)].map((m) => text(m[1] as string));
}

describe("kk5 W1: the hero art is a wireframe, never a product shot", () => {
  it("renders no text node, no image, picture or svg text, and stays aria-hidden, in every branch and both form states", async () => {
    // Today the hero is the sample shot (MM1-F2, issue #82); every state without a listed shot keeps the wireframe.
    for (const html of [view(NO_SHOTS), view({ ...NO_SHOTS, sent: true }), view({ samplesGallery: false }), view(ALL_ON), view({ ...ALL_ON, sent: true })]) {
      expect(heroArtViolations(html)).toEqual([]);
    }
  });

  it("the check bites: a word, a digit, an image, svg text, a label, or a dropped aria-hidden is caught", () => {
    const html = view(NO_SHOTS);
    const inside = (s: string) => html.replace(HERO_ART_OPEN, HERO_ART_OPEN + s);
    expect(heroArtViolations(inside("<i>Roofing</i>"))).toEqual(["text node: Roofing"]);
    expect(heroArtViolations(inside("<i>5</i>"))).toEqual(["text node: 5"]);
    expect(heroArtViolations(inside('<img src="/x.webp" alt=""/>'))).toEqual(["element: img", "attribute: src", "attribute: alt"]);
    expect(heroArtViolations(inside("<picture></picture>"))).toEqual(["element: picture"]);
    expect(heroArtViolations(inside("<svg><text></text></svg>"))).toEqual(["element: svg", "element: text"]);
    expect(heroArtViolations(inside('<i aria-label="A finished site"></i>'))).toEqual(["attribute: aria-label"]);
    expect(heroArtViolations(html.replace(HERO_ART_OPEN, '<div class="hero-art">')).length).toBeGreaterThan(0);
  });
});

describe("kk5 S1: CSS generated content in the landing and chrome sheets is empty", () => {
  it("no content value carries a string, in the sheets and as rendered", async () => {
    for (const css of [LANDING_CSS, LANDING_FONT_CSS, SITE_CHROME_CSS]) expect(cssContentViolations(css)).toEqual([]);
    for (const html of [await landing(), await landing("1")]) {
      const blocks = styleBlocks(html);
      expect(blocks.join("")).toContain(LANDING_CSS);
      expect(blocks.join("")).toContain(SITE_CHROME_CSS);
      for (const css of blocks) expect(cssContentViolations(css)).toEqual([]);
    }
    // Generated boxes are there (the arrow, the dot, the rings), so the rule is not passing on a sheet without any.
    expect(LANDING_CSS).toContain('content:""');
  });

  it("the check bites: any other string, a counter or an attr() is caught; align-content and justify-content are not content", () => {
    expect(cssContentViolations('.a{content:"Licensed"}')).toEqual(['"Licensed"']);
    expect(cssContentViolations(".a::before{content:'5 stars'}")).toEqual(["'5 stars'"]);
    expect(cssContentViolations(".a::before{content:counter(x)}")).toEqual(["counter(x)"]);
    expect(cssContentViolations(".a::before{content:attr(data-x)}")).toEqual(["attr(data-x)"]);
    expect(cssContentViolations('.a{justify-content:space-between;align-content:start}.b::after{content:""}')).toEqual([]);
    expect(cssContentViolations(LANDING_CSS.replace('content:""', 'content:"Aa Roofing"'))).toEqual(['"Aa Roofing"']);
    // The retired specimen is no longer allowed either.
    expect(cssContentViolations('.a::before{content:"Aa"}')).toEqual(['"Aa"']);
  });
});

/** Issue #218: the 13.2 row headings as rendered, in order. */
function whoKinds(html: string): string[] {
  // A row may link some of its words; the text compared is what the visitor reads.
  return [...html.matchAll(/<p class="who-kinds">(.*?)<\/p>/g)].map((m) => (m[1] as string).replace(/<[^>]+>/g, ""));
}

/** One row heading as the trades it names: "Auto repair, marine service." to ["auto repair", "marine service"]. */
function whoTerms(kinds: string): string[] {
  return kinds
    .replace(/\.$/, "")
    .split(/,\s*/)
    .map((t) => t.trim().toLowerCase())
    .filter(Boolean);
}

/**
 * The /start trade a row term names, or null. Read from `INTAKE_TRADES`, the
 * select's own source, never a copy: a term matches a trade's id, its label,
 * or its label without the parenthetical, allowing a plural and the
 * emergency row's "emergency" qualifier.
 */
function intakeTradeFor(term: string): string | null {
  const forms = new Set([term, term.replace(/^emergency /, "")]);
  for (const f of [...forms]) if (f.endsWith("s")) forms.add(f.slice(0, -1));
  for (const t of INTAKE_TRADES) {
    const label = t.label.toLowerCase();
    const names = [t.id.replace(/_/g, " "), label, label.replace(/\s*\([^)]*\)\s*$/, "")];
    if (names.some((n) => forms.has(n))) return t.id;
  }
  return null;
}

/**
 * docs/03 "Ruling 2026-09-29 (sprint kk4)": section 13. Every line is a kk4
 * pin; the counts are computed; the measured rows print only from a complete
 * run read under the F1 rule; the refused lines never render.
 */
describe("kk4: section 13, pinned lines, computed counts, measured rows", () => {
  itWithReference("the ruling is where the test reads it, and every kk4 line the page uses is quoted there as Approved", () => {
    expect(KK4.length).toBeGreaterThan(3000);
    for (const line of K4_LINES) expect(PINNED_KK4, line).toContain(line);
  });

  it("ll1: 13.3 and 13.5 rows 2 and 3 are retired; no design name, caption, count or per-design score renders, in any branch", async () => {
    const retired = [
      "Five designs, made by hand",
      "Each design comes in",
      "It does not make up colors or layouts.",
      "A dark page with heavy capitals.",
      "A warm white page with serif headings.",
      "A white page with rounded cards.",
      "Warm paper and a centered crest.",
      "Tight type and price tables.",
      "Phone speed score, middle of three runs, for each design.",
      "Versions of our designs that pass the AA contrast test for readable text.",
      " of 135",
    ];
    for (const html of [text(await landing()), text(await landing("1")), text(view(ALL_ON))]) {
      for (const line of retired) expect(html, line).not.toContain(line);
      for (const id of THEME_IDS) expect(html, id).not.toMatch(new RegExp(`\\b${THEMES[id].label}\\b`));
      expect(html).not.toContain('id="designs"');
      expect(html).not.toContain('class="chk-designs"');
    }
    for (const line of retired.slice(0, -1)) expect(filesContaining(line), line).toEqual([]);
    // The landing reads no tenant theme: the showcase and the foundry wireframe were its only uses.
    const source = readFileSync(join(process.cwd(), "src/app/control/_components/landing.tsx"), "utf8");
    expect(source).not.toMatch(/@\/lib\/design\/(themes|variation|contrast)/);
  });

  it("15.2 order, today: the strip, on a phone, who, how it works, what you get, own, checked, listing, pricing, the refusals, about, ask, questions, the form", async () => {
    const html = await landing();
    const at = (s: string) => html.indexOf(s);
    const order = [
      'class="stats"',
      'id="on-a-phone"',
      'id="who-we-build-for"',
      'id="how-it-works"',
      'id="what-you-get"',
      'id="own"',
      'id="checked"',
      'id="listing"',
      'id="pricing"',
      'id="will-not"',
      // 15.2: "Who is behind it" moved before the Ask band.
      'id="about"',
      'id="ask-anyone"',
      'id="questions"',
      'id="get-started"',
    ].map(at);
    for (const i of order) expect(i).toBeGreaterThan(0);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it("13.6 is never next to the ladder or the cards: a whole band sits between them", async () => {
    const html = await landing();
    const sections = [...html.matchAll(/<section class="[^"]*" id="([^"]+)"/g)].map((m) => m[1]);
    const ask = sections.indexOf("ask-anyone");
    const pricing = sections.indexOf("pricing");
    expect(Math.abs(ask - pricing)).toBeGreaterThan(1);
    expect(html.slice(html.indexOf('id="ask-anyone"'), html.indexOf('id="questions"'))).not.toContain("tier-ladder");
  });

  it("13.5 row 5 stays off: it shipped off with the bookkeeping row, and turning it on is its own review (issue #218)", async () => {
    const html = text(await landing());
    expect(html).not.toContain("Grade 7");
    expect(html).not.toContain("The reading level we write your home page to");
  });

  it("issue #218, amended by #240: every trade a card names is a /start option, and the 'Any other local business' card links to /start", async () => {
    for (const html of [await landing(), await landing("1"), view(ALL_ON)]) {
      const rows = whoKinds(html);
      expect(rows).toEqual(COPY.WHO_ROWS.map((r) => r.kinds));
      for (const kinds of rows) {
        const terms = whoTerms(kinds);
        expect(terms.length, kinds).toBeGreaterThan(0);
        for (const term of terms) expect(intakeTradeFor(term), `${kinds}: "${term}" has no /start option`).not.toBeNull();
      }
      // The fourth card is not a trade list: it names no trade, and its one link is /start.
      const any = html.slice(html.indexOf('<li class="who-card who-any">'), html.indexOf("</ul>", html.indexOf('<li class="who-card who-any">')));
      expect(any).toContain(COPY.WHO_ANY_KINDS);
      expect([...any.matchAll(/href="([^"]+)"/g)].map((m) => m[1])).toEqual([WAITLIST_HREF]);
    }
  });

  it("links the three words that have a trade page, and no others", async () => {
    const html = await landing();
    const links = [...html.matchAll(/<p class="who-kinds">(.*?)<\/p>/g)].flatMap((m) => [...(m[1] as string).matchAll(/<a href="([^"]+)">([^<]+)<\/a>/g)].map((a) => [a[2], a[1]]));
    expect(links).toEqual([
      ["Plumbing", "/websites-for-plumbers"],
      ["emergency heating and cooling", "/websites-for-hvac"],
      ["Roofing", "/websites-for-roofers"],
    ]);
  });

  it("issue #218: the retired trades are gone from the band and the hero, and the check bites on each", async () => {
    const html = await landing();
    const band = text(html.slice(html.indexOf('id="who-we-build-for"'), html.indexOf("</section>", html.indexOf('id="who-we-build-for"'))));
    for (const gone of ["concrete", "collision", "Flooring", "furniture", "kitchen and bath", "lighting", "Bookkeeping", "brands you carry", "posts your fees"]) {
      expect(band, gone).not.toContain(gone);
    }
    expect(text(html)).not.toMatch(/local shops/);
    // The retired rows each name a trade /start cannot take, so the check above would fail on them.
    for (const retired of ["Roofing, siding, windows, concrete, remodeling.", "Auto repair, collision, marine service.", "Flooring, furniture, kitchen and bath, lighting.", "Bookkeeping."]) {
      expect(whoTerms(retired).some((t) => intakeTradeFor(t) === null), retired).toBe(true);
    }
  });

  it("issue #240: after the three example cards, an 'Any other local business' card links to /start, and the email line is gone", async () => {
    expect(COPY.WHO_ANY_KINDS).toBe("Any other local business");
    expect(COPY.WHO_ANY_CTA).toBe("Get your site started");
    expect(WAITLIST_HREF).toBe("/start");
    for (const html of [await landing(), await landing("1"), view(ALL_ON), view({ inbox: CONTACT_INBOX }), view({ inbox: null })]) {
      const band = html.slice(html.indexOf('id="who-we-build-for"'), html.indexOf("</section>", html.indexOf('id="who-we-build-for"')));
      // Three example cards, then the fourth, last in the list.
      expect((band.match(/<li class="who-card"/g) ?? []).length).toBe(3);
      const any = band.slice(band.indexOf('<li class="who-card who-any">'));
      expect(band.indexOf('<li class="who-card who-any">')).toBeGreaterThan(band.lastIndexOf('<li class="who-card">'));
      expect(any).toContain(`<p class="who-any-kinds">${COPY.WHO_ANY_KINDS}</p>`);
      expect(any).toContain(`<a class="np-btn np-btn-primary" href="${WAITLIST_HREF}">${COPY.WHO_ANY_CTA}</a>`);
      expect(any.indexOf("</li>")).toBeLessThan(any.indexOf("</ul>"));
      // The #218 email line is retired: no inbox in the band, in any branch.
      expect(band).not.toContain('class="who-other"');
      expect(band).not.toContain("Other trades");
      expect(band).not.toContain("mailto:");
    }
  });

  it("the refused lines never render: row 1, the traceable-claim line, accounting and insurance", async () => {
    for (const html of [text(await landing()), text(view(ALL_ON))]) {
      expect(html).not.toMatch(/Accessibility score/i);
      expect(html).not.toContain("A claim we can't trace to a fact about your business.");
      // "license, insurance, warranty" is the contractor proof line in TIER_LINEUPS, not the refused practice area.
      expect(html).not.toMatch(/Bookkeeping, accounting|\binsurance\b(?!, warranty)/i);
      expect(html).not.toMatch(/Lighthouse/);
    }
  });

  it("K3-D4 stays off; growth's home-page line renders in its place", async () => {
    const html = await landing();
    expect(html).toContain(`<p class="get-lead">${COPY.GET_CHECKED_HOME}</p>`);
    const on = text(view({ qaEveryPageConfirmed: true }));
    expect(on).not.toContain(COPY.GET_CHECKED_HOME);
  });

  it("the F1 rule: median 97 or more, at most one run under 97, at least three runs", () => {
    expect(meetsF1([91, 100, 100])).toBe(true);
    expect(meetsF1([96, 98, 98])).toBe(true);
    expect(meetsF1([96, 96, 100])).toBe(false);
    expect(meetsF1([97, 96, 95])).toBe(false);
    expect(meetsF1([100, 100])).toBe(false);
    expect(median([91, 100, 99])).toBe(99);
  });

  it("the measured rows print only from a complete run that meets the bar, with its date; never otherwise", () => {
    const full = { ironwood: [99, 100, 100], harbor: [99, 99, 100], foundry: [100, 100, 96], heritage: [98, 98, 97], dispatch: [98, 99, 98] };
    const good: ProofRun = { date: "2026-09-29", build: "x", runDir: "x", speed: full, priorSubBar: [], loads: 40, offHostRequests: 0, networkLogStamped: true };
    expect(speedRow(good)?.map((r) => r.median)).toEqual([100, 99, 100, 98, 98]);
    expect(speedFigure(speedRow(good)!)).toBe("98 to 100");
    expect(offHostRow(good)).toBe(true);
    expect(speedRow({ ...good, speed: { ...full, heritage: [96, 96, 99] } })).toBeNull();
    expect(speedRow({ ...good, speed: { ...full, dispatch: [99, 99] } })).toBeNull();
    // A sub-97 run in this set and the one before it fails, even with a passing median.
    expect(speedRow({ ...good, priorSubBar: ["foundry"] })).toBeNull();
    expect(speedRow({ ...good, priorSubBar: ["ironwood"] })).not.toBeNull();
    expect(offHostRow({ ...good, offHostRequests: 1 })).toBe(false);
    expect(offHostRow({ ...good, loads: 0 })).toBe(false);
    // C2-R: a pass whose log lacks origin and time per load does not print row 4, unless it is the one pre-C2-R pass.
    expect(offHostRow({ ...good, networkLogStamped: false })).toBe(false);
    expect(offHostRow({ ...good, networkLogStamped: false, runDir: PRE_C2R_RUN_DIR })).toBe(true);
    expect(speedRow(null)).toBeNull();
    expect(offHostRow(null)).toBe(false);
    expect(proofDateLabel("2026-09-29")).toBe("September 29, 2026");
  });

  it("today's fallback record prints 97 to 100 over V5-P5's caption, with no per-design list; 0; the run's date", async () => {
    const speed = speedRow();
    expect(speed?.map((r) => [r.theme, r.median])).toEqual([
      ["ironwood", 100],
      ["harbor", 99],
      ["foundry", 100],
      ["heritage", 97],
      ["dispatch", 100],
    ]);
    expect(offHostRow()).toBe(true);
    const html = text(await landing());
    expect(html).toContain(`<p class="chk-figure">97 to 100</p><p class="chk-caption">${COPY.PHONE_SPEED}</p>`);
    expect(html.match(/<p class="chk-figure">/g)).toHaveLength(2);
    expect(html).not.toContain("chk-designs");
    expect(html).toContain(`<p class="chk-figure">0</p><p class="chk-caption">${COPY.CHECKED_OFFHOST}</p>`);
    expect(html).toContain('<time dateTime="2026-10-01">October 1, 2026</time>');
    expect(LANDING_PROOF_RUN?.build).toContain("Project record fallback");
  });

  it("the page renders exactly the record: the speed row, row 4 and the date from LANDING_PROOF_RUN, and nothing when it is absent", async () => {
    const html = text(await landing());
    const speed = speedRow();
    expect(html.includes(COPY.PHONE_SPEED)).toBe(speed !== null);
    if (speed) expect(html).toContain(`<p class="chk-figure">${speedFigure(speed)}</p>`);
    expect(html.includes(COPY.CHECKED_OFFHOST)).toBe(offHostRow());
    if (LANDING_PROOF_RUN && (speed || offHostRow())) {
      expect(html).toContain(`<time dateTime="${LANDING_PROOF_RUN.date}">${proofDateLabel(LANDING_PROOF_RUN.date)}</time>`);
      expect(html).toContain(COPY.CHECKED_NOTE);
    } else {
      expect(html).not.toContain(COPY.CHECKED_NOTE);
    }
  });

  it("the record agrees with the run files, wherever the run files are present (compliance reads them before push)", () => {
    const run = LANDING_PROOF_RUN;
    if (!run) return;
    const dir = join(process.cwd(), run.runDir);
    if (!existsSync(dir)) return; // out/ is gitignored; the check runs where the files are.
    const summary = JSON.parse(readFileSync(join(dir, "summary.json"), "utf8")) as {
      date: string;
      speed: Record<string, number[]>;
      loads: number;
      offHostRequests: number;
      priorSubBar: string[];
      runs: { theme: string; file: string; performance: number }[];
    };
    expect(summary.date).toBe(run.date);
    expect(summary.loads).toBe(run.loads);
    expect(summary.offHostRequests).toBe(run.offHostRequests);
    expect([...summary.priorSubBar].sort()).toEqual([...run.priorSubBar].sort());
    for (const id of PROOF_THEME_IDS) {
      expect(summary.speed[id], id).toEqual([...run.speed[id]]);
      // And each number is the one in its Lighthouse file.
      const files = summary.runs.filter((r) => r.theme === id);
      expect(files.length, id).toBe(run.speed[id].length);
      for (const f of files) {
        const lh = JSON.parse(readFileSync(join(dir, f.file), "utf8")) as { categories: { performance: { score: number } } };
        expect(Math.round(lh.categories.performance.score * 100), f.file).toBe(f.performance);
      }
      expect(files.map((f) => f.performance)).toEqual([...run.speed[id]]);
    }
    // C2-R: the network log carries origin and time on every load, or the record says it does not and is the one pre-C2-R pass.
    const log: unknown = JSON.parse(readFileSync(join(dir, "network-log.json"), "utf8"));
    const checked = checkNetworkLog(run, log);
    if (run.networkLogStamped) {
      expect(checked.ok ? [] : checked.problems).toEqual([]);
    } else {
      expect(run.runDir).toBe(PRE_C2R_RUN_DIR);
      expect(checked.ok).toBe(false);
    }
  });
});

/**
 * docs/03 "Ruling 2026-09-30 (sprint kk10)": the founder note (12.9 version A),
 * the footer's entity lines (KK10-E1 now, KK10-E2 behind the filing) and the
 * contact block (KK10-C1 behind `CONTACT_INBOX_LIVE`). Every line is read from
 * the ruling; the filing flag is pinned off and the inbox flag on (#134); the checks are shown to bite.
 */

/** Everything kk10 forbids in one render, given the state it was rendered from. Empty when clean. */
function kk10Violations(html: string, state: Pick<LandingState, "inbox" | "dbaFiled">): string[] {
  const out: string[] = [];
  // Issue #26: the same address is the operator contact, so the check reads the separate inbox block, not the address.
  if (!state.inbox && html.includes('class="np-footer-inbox"')) out.push("the CustomerReady inbox renders while the inbox is off");
  if (!state.dbaFiled && /doing business as/i.test(html)) out.push("doing business as renders before the filing is recorded");
  if (html.includes(COPY.FOOTER_SERVICE_LINE) && !html.includes(COPY.FOOTER_DBA_LINE)) out.push("the brand line renders without E2");
  if (state.dbaFiled && html.includes(COPY.FOOTER_ENTITY_LINE)) out.push("E1 renders beside E2");
  if (html.includes("a product of The North")) out.push("the retired footer line renders");
  return out;
}

describe("kk10: the founder note, the footer entity lines, the contact block", () => {
  itWithReference("the ruling is where the test reads it, and every kk10 line the page uses is quoted there as Approved", () => {
    expect(KK10.length).toBeGreaterThan(3000);
    for (const line of K10_LINES) expect(PINNED_KK10, line).toContain(line);
    // The retired footer line is not approved for this footer any more; E1 replaced it.
    expect(KK10).toContain('It replaces "CustomerReady, a product of The North." on the control-host footer only.');
  });

  it("the filing flag is off and the inbox flag is on (#134) in the committed code, and the page's state reads them", () => {
    expect(ASSUMED_NAME_FILING_RECORDED).toBe(false);
    expect(CONTACT_INBOX_LIVE).toBe(true);
    expect(BASE.dbaFiled).toBe(false);
    expect(BASE.inbox).toBe(CONTACT_INBOX);
    expect(CONTACT_INBOX).toBe("support@customerready.app");
    withReference((e) => e(KK10).toContain(`\`${CONTACT_INBOX}\` is one constant`));
  });

  it("12.9 version A: heading, KK10-N1, K3-N4's first sentence, then KK10-N2; K3-H2 as a statement is cut", async () => {
    const sentences = founderNoteSentences();
    expect(sentences).toEqual([COPY.FOUNDER_INTRO, "We will not make up a fact about your business."]);
    // Imported, never retyped: K3-N4's first sentence. K3-H2's statement left
    // with K3-H2 (Keeper on PR #27): no visitor sees a site before paying today.
    expect(sentences[1]).toBe(firstSentence(WILL_NOT_AFTER_DOMAIN[0]));
    expect(sentences.join(" ")).not.toMatch(/before you pay|finished/i);
    expect("asStatement" in COPY).toBe(false);
    for (const html of [await landing(), await landing("1")]) {
      expect(html).toContain(
        `<section class="np-section tone-alt" id="about"><div class="np-container"><div class="about-card"><h2 class="about-title">${COPY.FOUNDER_HEADING}</h2><p class="about-note">${sentences.join(" ")}</p><p class="about-sign">${COPY.FOUNDER_SIGNATURE}</p></div></div></section>`,
      );
    }
  });

  it("the note is a quiet card: no photo, no icon, no link, no address, in every branch", () => {
    for (const state of [BASE, ALL_ON]) {
      const html = view(state);
      const about = html.slice(html.indexOf('id="about"'), html.indexOf('id="questions"'));
      expect(about).not.toMatch(/<(img|picture|svg|a)\b/);
      expect(about).not.toContain("@");
    }
  });

  it("KK10-E1 renders now in the footer; with the filing recorded, growth's line and E2 replace it; one suffix line either way", async () => {
    const today = await landing();
    expect(today).toContain(`<p class="np-footer-line">${COPY.FOOTER_ENTITY_LINE}</p>`);
    expect(kk10Violations(today, BASE)).toEqual([]);
    const filed = view({ dbaFiled: true });
    expect(filed).toContain(`<p class="np-footer-line">${COPY.FOOTER_SERVICE_LINE}</p>`);
    expect(filed).toContain(`<p class="np-footer-entity">${COPY.FOOTER_DBA_LINE}</p>`);
    expect(kk10Violations(filed, { ...BASE, dbaFiled: true })).toEqual([]);
  });

  it("KK10-C1: with the flag off the inbox block is in no served HTML, on any branch; on, it is the footer's and K3-Q8's long answer rides with it", async () => {
    // Served today: the flag is on (#134), but the inbox equals the operator email, so the footer prints it once (#318).
    for (const html of [await landing(), await landing("1")]) {
      expect(html).not.toContain('class="np-footer-inbox"');
      // Only the operator contact pair (issue #26). The 13.2 other-trades pair (issue #218) retired with issue #240.
      expect(html.split(CONTACT_INBOX).length - 1).toBe(2);
      expect(kk10Violations(html, BASE)).toEqual([]);
    }
    // Off, by injection: no inbox block on any branch, and the address renders once, as the operator contact.
    const off = view({ inbox: null });
    expect(off).not.toContain('class="np-footer-inbox"');
    expect(off.split(CONTACT_INBOX).length - 1).toBe(2);
    for (const branch of [{ inbox: null }, { dbaFiled: true, inbox: null }, { ...ALL_ON, inbox: null }, {}, { dbaFiled: true }]) {
      for (const sent of [false, true]) {
        const state = { ...BASE, ...branch, sent };
        expect(kk10Violations(view(state), state), JSON.stringify(branch)).toEqual([]);
      }
    }
    const on = view({ inbox: CONTACT_INBOX });
    // #318: the inbox equals the operator email, so only the operator contact pair renders (issue #26).
    expect(on.split(CONTACT_INBOX).length - 1).toBe(2);
    expect(kk10Violations(on, { ...BASE, inbox: CONTACT_INBOX })).toEqual([]);
  });

  it("the address is spelled only as the inbox constant, the operator constant and the two legal files (issue #26)", () => {
    const legal = ["docs/legal/privacy.md", "docs/legal/terms.md"].filter((f) =>
      readFileSync(join(process.cwd(), f), "utf8").includes(CONTACT_INBOX),
    );
    expect(legal).toEqual(["docs/legal/privacy.md", "docs/legal/terms.md"]);
    expect(COPY.OPERATOR_EMAIL).toBe(CONTACT_INBOX);
    expect(filesContaining(CONTACT_INBOX).map((f) => f.slice(process.cwd().length + 1)).sort()).toEqual([
      "src/app/control/_components/landing-copy.ts",
      "src/app/control/_components/launch-flags.ts",
    ]);
  });

  it("the checks bite: a planted address, an early d/b/a, a lone brand line, E1 beside E2 and the retired line are each caught", () => {
    // The planted-address check needs the inbox off, so this render injects it off (committed on since #134).
    const OFF: LandingState = { ...BASE, inbox: null };
    const base = view(OFF);
    const footerLine = `<p class="np-footer-line">${COPY.FOOTER_ENTITY_LINE}</p>`;
    expect(base).toContain(footerLine);
    const planted = base.replace(footerLine, `${footerLine}<p class="np-footer-inbox"><a href="mailto:${CONTACT_INBOX}">${CONTACT_INBOX}</a></p>`);
    expect(kk10Violations(planted, OFF)).toEqual(["the CustomerReady inbox renders while the inbox is off"]);
    const early = base.replace(footerLine, `${footerLine}<p class="np-footer-entity">${COPY.FOOTER_DBA_LINE}</p>`);
    expect(kk10Violations(early, BASE)).toEqual(["doing business as renders before the filing is recorded"]);
    const lone = base.replace(footerLine, `<p class="np-footer-line">${COPY.FOOTER_SERVICE_LINE}</p>`);
    expect(kk10Violations(lone, BASE)).toEqual(["the brand line renders without E2"]);
    const both = view({ dbaFiled: true }).replace(
      `<p class="np-footer-line">${COPY.FOOTER_SERVICE_LINE}</p>`,
      `<p class="np-footer-line">${COPY.FOOTER_ENTITY_LINE}</p>`,
    );
    expect(kk10Violations(both, { ...BASE, dbaFiled: true })).toEqual(["E1 renders beside E2"]);
    const retired = base.replace(footerLine, `${footerLine}<p>CustomerReady, a product of The North.</p>`);
    expect(kk10Violations(retired, BASE)).toEqual(["the retired footer line renders"]);
    // And the sentence check: a line of the note retyped with one word changed is caught.
    const intro = COPY.FOUNDER_INTRO.replace(/'/g, "&#x27;");
    expect(base).toContain(intro);
    const retyped = base.replace(intro, "I&#x27;m Brendan, and I built CustomerReady at The North Consulting.");
    // The check reports the node from the first unapproved sentence on.
    expect(strayText(retyped)).toEqual([["I'm Brendan, and I built CustomerReady at The North Consulting.", ...founderNoteSentences().slice(1)].join(" ")]);
  });

  it("the pinned email lines are unchanged: the retired footer line stays where it is pinned, off this footer", () => {
    const sources = filesContaining("CustomerReady, a product of The North.").filter((f) => !f.endsWith(".test.ts"));
    expect(sources.map((f) => f.slice(process.cwd().length + 1)).sort()).toEqual([
      "src/app/_lib/accounts/notices.ts",
      "src/app/_lib/photos/copy.ts",
      "src/lib/providers/outbound/templates.ts",
    ]);
  });
});

/**
 * docs/03 "Ruling 2026-10-01 (sprint ll1)", Part 1: landing v5. Every v5 line
 * is one constant quoted there as Approved; the refused lines and growth's
 * un-recut drafts are in no source file; every line the ruling puts behind
 * `LEADS_REACH_OWNER` (and `LEAD_COUNT_LIVE`) or `LEAD_CAPTURE_LIVE` is
 * absent while those are false, and lands where 14 puts it when they are on.
 */
describe("ll1 ruling: landing v5", () => {
  it("the ruling is where the test reads it, and every v5 line is quoted there as Approved, verbatim", () => {
    withReference((e) => e(LL1.length).toBeGreaterThan(3000));
    withReference((e) => {
      for (const line of V5_LINES) if (line !== COPY.PHONE_SPEED) e(PINNED_LL1, line).toContain(line);
    });
    expect(COPY.PHONE_SPEED).toContain("one test site");
    // Issue #404: the 97 to 100 figure is a range of five medians, and the caption says so.
    expect(COPY.PHONE_SPEED).toContain("five designs");
    expect(COPY.PHONE_SPEED).toContain("the middle of three runs each");
    expect(Object.keys(LANDING_PROOF_RUN?.speed ?? {})).toHaveLength(5);
  });

  it("the refused lines and the drafts the office re-cut are in no source file", () => {
    for (const line of [
      "We build your website. You answer the phone.",
      "After you pay, your site goes public on your own domain.",
      "Built for the phone call",
      "Who else gets my quote requests?",
      "Where do quote requests go?",
      "a Call button stays at the bottom of the screen",
      "Phone speed score out of 100, the middle of three runs.",
      "asks for their name, their number and what they need",
      "Each request goes to your email.",
      "Each week you see how many requests came in.",
      "A quote form on your site sends each request to your email.",
      "We will not sell your quote requests or send them to anyone else.",
      "Your site counts its quote requests, and you see the number each week.",
      // 14.16, removed: the kk4 lead, K3-Q8's short answer, K3-S1's second sentence.
      "Each kind of business gets its own page order and its own must-haves.",
      "You look at your site. We haven't timed that with a real owner yet, so we won't give you a number.",
      "Each site uses the designs and page order we use for that trade.",
    ]) {
      expect(filesContaining(line), line).toEqual([]);
    }
  });

  it("the flags: LEAD_CAPTURE_LIVE on since issue #259, LEAD_COUNT_LIVE off, LEADS_REACH_OWNER derived and never set by hand, the page reads all four", () => {
    expect(LEAD_CAPTURE_LIVE).toBe(true);
    expect(LEAD_COUNT_LIVE).toBe(false);
    expect(LEADS_REACH_OWNER).toBe(LEAD_CAPTURE_LIVE && PURCHASE_INCLUDES_DOMAIN_FLOW);
    expect(LEADS_REACH_OWNER).toBe(false);
    const flags = readFileSync(join(process.cwd(), "src/app/control/_components/launch-flags.ts"), "utf8");
    expect(flags).toContain("export const LEADS_REACH_OWNER: boolean = LEAD_CAPTURE_LIVE && PURCHASE_INCLUDES_DOMAIN_FLOW;");
    expect(BASE.leadCaptureLive).toBe(LEAD_CAPTURE_LIVE);
    expect(BASE.leadCountLive).toBe(LEAD_COUNT_LIVE);
    expect(BASE.leadsReachOwner).toBe(LEADS_REACH_OWNER);
    expect(BASE.factConfirmStep).toBe(FACT_CONFIRM_STEP_ENABLED);
  });

  it("today: the v5 lines that may render do, and no gated line renders, in either form state", async () => {
    // V5-P3 follows K3-D3, which is on since #78's visual approval.
    const follows = PHONE_EVERY_PAGE_CONFIRMED ? COPY.PHONE_CALL_FOLLOWS : COPY.PHONE_CALL_FOLLOWS_IF_ANY;
    for (const html of [text(await landing()), text(await landing("1"))]) {
      for (const line of V5_NOW.map((l) => (l === COPY.PHONE_CALL_FOLLOWS_IF_ANY ? follows : l))) expect(html, line).toContain(line);
      // The inbox renders since #134, so K3-Q8's long answer takes Q8's place (KK10-C1); V5-Q8 returns whenever it is off.
      expect(html).toContain(COPY.FAQ_TIME.withAddress);
      expect(html).not.toContain(COPY.FAQ_TIME.checkFacts);
      // MM1-F2 flipped (issue #82): band 4 renders today, and V5-S1 with it.
      expect(html).toContain(COPY.SAMPLES_INTRO_V5);
      // V5-N1 renders under LEAD_CAPTURE_LIVE (on since issue #259); every other gated line stays off.
      expect(html).toContain(COPY.WILL_NOT_SELL_REQUESTS);
      for (const line of [...V5_GATED.filter((l) => l !== COPY.SAMPLES_INTRO_V5 && l !== follows && l !== COPY.WILL_NOT_SELL_REQUESTS), ...V5_LEADS]) expect(html, line).not.toContain(line);
      expect(html).toContain(`<h1 class="np-display">${HERO_HEADLINE}</h1>`);
    }
  });

  it("LEADS_REACH_OWNER lines stay off whenever it is false, whatever else is on", () => {
    for (const state of [
      { ...ALL_ON, leadsReachOwner: false },
      { ...ALL_ON, leadsReachOwner: false, leadCountLive: true, leadCaptureLive: true },
      { leadCaptureLive: true },
      { leadCountLive: true },
    ]) {
      const html = text(view(state));
      for (const line of V5_LEADS) expect(html, `${JSON.stringify(state)} ${line}`).not.toContain(line);
    }
  });

  it("under LEADS_REACH_OWNER: V5-H1 in the hero headline's place and nowhere else, P6 and P7 in 14.4, D1 in what you get, W5 with P7; P8, P9 and Q2 only with the count", () => {
    const on = text(view({ leadsReachOwner: true, leadCountLive: false, leadCaptureLive: true }));
    expect(on).toContain(`<h1 class="np-display">${COPY.HERO_HEADLINE_LEADS}</h1>`);
    expect(on).not.toContain(`<h1 class="np-display">${HERO_HEADLINE}</h1>`);
    expect(on).not.toContain(HERO_HEADLINE);
    expect(on).toContain(`<p class="np-eyebrow ph-label">${COPY.QUOTE_FORM_LABEL}</p><ul class="ph-rows"><li><p>${COPY.PHONE_QUOTE_FORM}</p></li></ul>`);
    expect(on).toContain(`<p class="get-lead">${COPY.GET_QUOTE_FORM}</p>`);
    expect(on).toContain(`<h3 class="np-h3">${COPY.STEP_LIVE_TITLE}</h3><p class="how-body">${COPY.REQUESTS_TO_EMAIL}</p>`);
    expect(on).not.toContain(STEP_AFTER.title);
    for (const line of [COPY.REQUESTS_WEEKLY, COPY.REQUESTS_NOT_CALLS, COPY.FAQ_CALLS_COUNT]) expect(on, line).not.toContain(line);
    const counted = text(view({ leadsReachOwner: true, leadCountLive: true, leadCaptureLive: true }));
    // 15.7: P7 to P9 left the phone band for band 9; How it works keeps them in the last step.
    const phone = counted.slice(counted.indexOf('id="on-a-phone"'), counted.indexOf('id="who-we-build-for"'));
    for (const line of [COPY.REQUESTS_TO_EMAIL, COPY.REQUESTS_WEEKLY, COPY.REQUESTS_NOT_CALLS]) expect(phone, line).not.toContain(line);
    const path = counted.slice(counted.indexOf('id="requests"'), counted.indexOf('id="own"'));
    expect(path).toContain(`<p>${COPY.REQUESTS_WEEKLY}</p><p>${COPY.REQUESTS_NOT_CALLS}</p>`);
    expect(counted).toContain(`<p class="how-body">${COPY.REQUESTS_WEEKLY}</p><p class="how-body">${COPY.REQUESTS_NOT_CALLS}</p>`);
    expect(counted).toContain(`<div class="faq-a"><p>${FAQ_CALLS.a}</p><p>${COPY.FAQ_CALLS_COUNT}</p></div>`);
  });

  it("V5-N1 only under LEAD_CAPTURE_LIVE, after K3-N7", () => {
    expect(text(view({ leadCaptureLive: false }))).not.toContain(COPY.WILL_NOT_SELL_REQUESTS);
    const html = view({ leadCaptureLive: true });
    const section = html.slice(html.indexOf('id="will-not"'), html.indexOf('id="ask-anyone"'));
    expect([...section.matchAll(/<p>([^<]*)<\/p>/g)].map((m) => m[1]).at(-1)).toBe(COPY.WILL_NOT_SELL_REQUESTS);
  });

  it("V5-P3 under PHONE_EVERY_PAGE_CONFIRMED, V5-P3b otherwise; the phone line and P4 in 14.4", () => {
    const off = text(view({ phoneEveryPageConfirmed: false }));
    expect(off).toContain(`<p>${COPY.PHONE_CALL_FOLLOWS_IF_ANY}</p>`);
    expect(off).not.toContain(COPY.PHONE_CALL_FOLLOWS);
    const on = text(view({ phoneEveryPageConfirmed: true }));
    expect(on).toContain(`<p>${COPY.PHONE_CALL_FOLLOWS}</p>`);
    expect(on).not.toContain(COPY.PHONE_CALL_FOLLOWS_IF_ANY);
    const phone = off.slice(off.indexOf('id="on-a-phone"'), off.indexOf('id="who-we-build-for"'));
    for (const line of [GET_PHONE_IF_ANY, COPY.PHONE_CALL_FOLLOWS_IF_ANY, COPY.PHONE_TEXT]) expect(phone, line).toContain(line);
  });

  it("V5-W4 is its own constant, never sliced from the account's FACTS_HELD_LINE", () => {
    const copy = readFileSync(join(process.cwd(), "src/app/control/_components/landing-copy.ts"), "utf8");
    expect(copy).toContain(`export const STEP_CHECK_HELD = "${COPY.STEP_CHECK_HELD}";`);
    for (const file of ["_components/landing.tsx", "_components/landing-copy.ts"]) {
      expect(readFileSync(join(process.cwd(), "src/app/control", file), "utf8"), file).not.toContain("FACTS_HELD_LINE");
    }
  });

  it("DISCLOSURE_GBP renders once on the landing, under the ladder, and not in the footer", async () => {
    for (const html of [await landing(), await landing("1")]) {
      expect(html.split(DISCLOSURE_GBP)).toHaveLength(2);
      expect(html).not.toContain(`<p class="np-disclosure hero-disclosure">${DISCLOSURE_GBP}</p>`);
      expect(html).not.toContain(`<p class="np-disclosure stats-disclosure">${DISCLOSURE_GBP}</p>`);
      const ladder = html.slice(html.indexOf('<div class="tier-ladder">'), html.indexOf('id="will-not"'));
      expect(ladder).toContain(`<p class="np-disclosure">${DISCLOSURE_GBP}</p>`);
      expect(html.slice(html.indexOf('<footer class="np-footer">'))).not.toContain(DISCLOSURE_GBP);
    }
  });

  it("the motif and the wireframe: no live call control, and the rings never move", async () => {
    for (const html of [await landing(), await landing("1"), view(ALL_ON)]) {
      const main = html.slice(html.indexOf('<main class="lp" id="main">'), html.indexOf("</main>"));
      expect(main).not.toMatch(/href="(tel|sms):/);
    }
    const animated = [...LANDING_CSS.matchAll(/([^{}]+)\{[^{}]*animation[^{}]*\}/g)].map((m) => m[1] as string);
    expect(animated.length).toBeGreaterThan(0);
    for (const selector of animated) expect(selector).not.toMatch(/hv-rings|get-started|hv-pill|hv-dot/);
  });
});

/**
 * docs/03 "Ruling 2026-10-01 (sprint mm1): landing v6", built to spec 15 and
 * docs/design/landing-v6-visuals.md. Only V6-C1 and V6-L1 render today; every
 * other v6 line, band 4, band 9 and the fourth ownership row are code that
 * renders nothing while its flag is false. Every drawing is in one container
 * under W1 to W3; the rings never share a band with a sample image (MM1-F1);
 * no sample image is in a served path (MM1-F2); the address bar's host is read,
 * never typed (MM1-F3).
 */
const shotOf = (slug: string, name: string): SampleShot => {
  const fixture = SAMPLE_FIXTURES.find((f) => f.slug === slug);
  if (!fixture) throw new Error(`no sample ${slug}`);
  return {
    slug,
    trade: fixture.trade,
    name,
    laptop: { w640: `${SAMPLE_SHOT_ROOT}${slug}-laptop-640.webp`, w1280: `${SAMPLE_SHOT_ROOT}${slug}-laptop.webp` },
    phone: { w240: `${SAMPLE_SHOT_ROOT}${slug}-phone-240.webp`, w390: `${SAMPLE_SHOT_ROOT}${slug}-phone.webp` },
  };
};
/** Planted shots, the way the flip commit will list them. Test data only: none exists, and none is served (MM1-F2). */
const PLANTED: SampleShot[] = [shotOf(HERO_SAMPLE_SLUG, "Tessaloma Plumbing"), shotOf("cobbanridge-roofing", "Cobbanridge Roofing")];
const WITH_SHOTS: Partial<LandingState> = { samplesGallery: true, sampleShots: PLANTED };
/** Names, not sentences, that a shot puts on the page: the trade, the made-up name, the alt texts and the address. */
const SHOT_LABELS = PLANTED.flatMap((s) => [s.trade, s.name, heroShotAlt(s.trade), thumbnailAlt(s.trade), sampleAddress(s.slug)]);

/** Each `<section>` of the main element, its class and its markup, in order. */
function bands(html: string): { cls: string; id: string; body: string }[] {
  const main = html.slice(html.indexOf('<main class="lp" id="main">'), html.indexOf("</main>"));
  return main
    .split(/(?=<section )/)
    .filter((part) => part.startsWith("<section "))
    .map((body) => ({ cls: /^<section class="([^"]*)"/.exec(body)?.[1] ?? "", id: /^<section [^>]*id="([^"]+)"/.exec(body)?.[1] ?? "", body }));
}

function tone(cls: string): "ink" | "alt" | "surface" {
  return /\bon-ink\b/.test(cls) ? "ink" : /\btone-alt\b/.test(cls) ? "alt" : "surface";
}

const DRAW_OPEN = /<([a-z]+)\b[^>]*\bclass="lp-draw\b[^"]*"[^>]*>/g;

/** W1 to W3 over every `.lp-draw` container (mm1, question 3). Empty when each is a text-free, image-free, aria-hidden div. */
function drawViolations(html: string): string[] {
  const out: string[] = [];
  for (const m of html.matchAll(DRAW_OPEN)) {
    const open = m[0];
    if (m[1] !== "div") out.push(`not a div: ${open}`);
    if (!/\saria-hidden="true"/.test(open)) out.push(`not aria-hidden: ${open}`);
    const art = divAt(html.slice(m.index), open);
    if (art === null) {
      out.push(`unclosed: ${open}`);
      continue;
    }
    const words = art.replace(/<!-- -->/g, "").replace(/<[^>]+>/g, "").trim();
    if (words !== "") out.push(`text node: ${words}`);
    for (const e of art.matchAll(/<(img|picture|text|tspan|foreignObject|source|canvas|video|iframe|object|title|desc|label|input|button)\b/gi)) out.push(`element: ${e[1]}`);
    for (const a of art.matchAll(/\s(alt|title|aria-label|aria-labelledby|aria-describedby|role|src|srcset|href)="/gi)) out.push(`attribute: ${a[1]}`);
    if (/aria-hidden="false"/.test(art)) out.push("aria-hidden undone inside");
  }
  return out;
}

const V6_BRANCHES: Partial<LandingState>[] = [
  {},
  { sent: true },
  { leadsReachOwner: true, leadCaptureLive: true },
  { leadsReachOwner: true, leadCaptureLive: true, leadCountLive: true, termsPage: true },
  { phoneEveryPageConfirmed: true },
  WITH_SHOTS,
  ALL_ON,
  { ...ALL_ON, ...WITH_SHOTS },
  { ...ALL_ON, ...WITH_SHOTS, sent: true },
];

describe("mm1 ruling: landing v6", () => {
  it("the ruling is where the test reads it, and every v6 line is quoted there as Approved, verbatim", () => {
    withReference((e) => e(MM1.length).toBeGreaterThan(3000));
    withReference((e) => {
      for (const line of V6_LINES) e(PINNED_MM1, line).toContain(line);
    });
    // The two re-cuts, as the office wrote them (MM1-F4, MM1-F5).
    expect(COPY.REQUEST_STEPS.you.never).toBe("We never call, text or email the person who asked, unless they write to us first.");
    expect(COPY.OWN_REQUESTS_ROW.text).toBe("You collect them. We store them and send them to you, and your account lets you download them all.");
  });

  it("the drafts the office re-cut are in no source file", () => {
    for (const line of ["We never call, text or email the person who asked.", "You collect them, not us."]) {
      expect(filesContaining(line), line).toEqual([]);
    }
  });

  it("today: V6-C1 and V6-L1 render, and nothing gated does, in either form state", async () => {
    for (const html of [await landing(), await landing("1")]) {
      for (const line of V6_NOW) expect(html, line).toContain(line);
      for (const line of V6_GATED) expect(html, line).not.toContain(line);
      // MM1-F2 flipped (issue #82): the sample row and the one hero shot render today.
      expect(html).toContain('id="samples"');
      expect(html.match(/<figure class="shot">/g)).toHaveLength(1);
      expect(html).not.toContain('id="requests"');
      expect(html.match(/<div class="own-row">/g)).toHaveLength(2);
    }
  });

  it("every rendered sentence is approved with the gated bands on, the shots planted included", () => {
    for (const branch of V6_BRANCHES) {
      expect(strayText(view(branch), [CONTACT_INBOX, ...SHOT_LABELS]), JSON.stringify(Object.keys(branch))).toEqual([]);
    }
  });

  it("V6-C1 renders with K3-D3 or its fallback, V5-P3 or P3b, and V5-P4 directly under it, once", () => {
    for (const [state, d3, p3] of [
      [{ phoneEveryPageConfirmed: false }, GET_PHONE_IF_ANY, COPY.PHONE_CALL_FOLLOWS_IF_ANY],
      [{ phoneEveryPageConfirmed: true }, GET_PHONE_EVERY_PAGE, COPY.PHONE_CALL_FOLLOWS],
      [ALL_ON, GET_PHONE_EVERY_PAGE, COPY.PHONE_CALL_FOLLOWS],
    ] as [Partial<LandingState>, string, string][]) {
      const html = text(view(state));
      // Issue #53: the tap-to-call row left the pricing table, so the label carries no tag in any state.
      expect(html).toContain(
        `<p class="np-eyebrow ph-label">${COPY.PHONE_BUTTONS_LABEL}</p><ul class="ph-rows"><li><p>${d3}</p></li><li><p>${p3}</p></li><li><p>${COPY.PHONE_TEXT}</p></li></ul>`,
      );
      expect(html.split(COPY.PHONE_BUTTONS_LABEL)).toHaveLength(2);
    }
  });

  it("V6-L1 sits only over the listing band, directly above its heading", async () => {
    for (const html of [await landing(), view(ALL_ON)]) {
      expect(html.split(COPY.LISTING_EYEBROW)).toHaveLength(2);
      const listing = html.slice(html.indexOf('id="listing"'), html.indexOf('id="pricing"'));
      expect(listing).toContain(`<div class="sec-head"><p class="np-eyebrow">${COPY.LISTING_EYEBROW}</p><h2 class="np-h1 sec-title">${COPY.LISTING_HEADING}</h2></div>`);
    }
  });

  it("15.2: the 19 bands in order with every flag on, header first and footer last", () => {
    const html = view({ ...ALL_ON, ...WITH_SHOTS });
    expect(bands(html).map((b) => b.id || (b.cls.includes("hero") ? "hero" : b.cls.includes("strip") ? "strip" : b.cls))).toEqual([
      "hero",
      "strip",
      "samples",
      "on-a-phone",
      "who-we-build-for",
      "how-it-works",
      "what-you-get",
      "requests",
      "own",
      "checked",
      "listing",
      "pricing",
      "will-not",
      "about",
      "ask-anyone",
      "questions",
      "get-started",
    ]);
    expect(html.indexOf('<header class="np-header"')).toBeLessThan(html.indexOf('<main class="lp" id="main">'));
    expect(html.indexOf("</main>")).toBeLessThan(html.indexOf('<footer class="np-footer">'));
  });

  it("band tones: no two neighbours match and at most three ink bands, in every branch", () => {
    for (const branch of V6_BRANCHES) {
      const tones = bands(view(branch)).map((b) => tone(b.cls));
      for (let i = 1; i < tones.length; i++) expect(tones[i], `${JSON.stringify(Object.keys(branch))} band ${i}`).not.toBe(tones[i - 1]);
      expect(tones.filter((t) => t === "ink").length).toBeLessThanOrEqual(3);
    }
  });

  it("band 10: the ownership panel as its own band, two rows; V6-O1 and V6-O2 only under LEADS_REACH_OWNER and TERMS_PAGE_APPROVED", () => {
    const rows = (state: Partial<LandingState>) => {
      const html = text(view(state));
      return html.slice(html.indexOf('id="own"'), html.indexOf('id="checked"'));
    };
    for (const state of [
      {},
      { leadsReachOwner: true, termsPage: false },
      { termsPage: true },
      { ...ALL_ON, leadsReachOwner: false },
      { ...ALL_ON, termsPage: false },
    ]) {
      const own = rows(state);
      expect(own.match(/<div class="own-row">/g), JSON.stringify(state)).toHaveLength(2);
      expect(own).not.toContain(COPY.OWN_REQUESTS_ROW.label);
    }
    const four = rows({ leadsReachOwner: true, termsPage: true });
    expect(four.match(/<div class="own-row">/g)).toHaveLength(3);
    expect(four).toMatch(new RegExp(`<\\/div>${COPY.OWN_REQUESTS_ROW.label}</dt><dd>${COPY.OWN_REQUESTS_ROW.text}</dd>`));
    expect(four).toContain('class="ico ico-download"');
  });

  it("DISCLOSURE_GBP keeps its one landing placement under the ladder, with the panel moved and every flag on", () => {
    for (const branch of V6_BRANCHES) {
      const html = text(view(branch));
      expect(html.split(DISCLOSURE_GBP), JSON.stringify(Object.keys(branch))).toHaveLength(2);
      expect(html).not.toContain(`<p class="np-disclosure hero-disclosure">${DISCLOSURE_GBP}</p>`);
      expect(html).not.toContain(`<p class="np-disclosure stats-disclosure">${DISCLOSURE_GBP}</p>`);
      expect(html.slice(html.indexOf('<div class="tier-ladder">'), html.indexOf('id="will-not"'))).toContain(DISCLOSURE_GBP);
    }
  });

  it("band 9 only under LEADS_REACH_OWNER: R0, then the five steps with R1 to R9; P8 and P9 in step 4 only with the count", () => {
    expect(view({ leadCaptureLive: true, termsPage: true })).not.toContain('id="requests"');
    const path = (state: Partial<LandingState>) => {
      const html = text(view(state));
      return html.slice(html.indexOf('id="requests"'), html.indexOf('id="own"'));
    };
    const on = path({ leadsReachOwner: true, leadCaptureLive: true });
    const S = COPY.REQUEST_STEPS;
    const ordered = [COPY.REQUESTS_HEADING, S.fill, S.see.title, S.see.landed, S.see.urgent, COPY.REQUESTS_TO_EMAIL, S.reply, S.account.title, S.account.list, S.you.title, S.you.never];
    const at = ordered.map((l) => on.indexOf(l));
    for (const [i, a] of at.entries()) expect(a, ordered[i]).toBeGreaterThan(0);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    expect(on.match(/<li class="req-step">/g)).toHaveLength(5);
    for (const line of [COPY.REQUESTS_WEEKLY, COPY.REQUESTS_NOT_CALLS]) expect(on, line).not.toContain(line);
    const counted = path({ leadsReachOwner: true, leadCaptureLive: true, leadCountLive: true });
    expect(counted).toContain(`<p>${S.account.list}</p><p>${COPY.REQUESTS_WEEKLY}</p><p>${COPY.REQUESTS_NOT_CALLS}</p>`);
  });

  it("W1 to W3: every drawing is one .lp-draw container with no text, image, svg text or label, aria-hidden, in every branch", async () => {
    for (const html of [await landing(), await landing("1"), ...V6_BRANCHES.map((b) => view(b))]) {
      expect(drawViolations(html)).toEqual([]);
    }
    // There are drawings to check: band 5's phone, the three pack icons and
    // fragments (issue #218), a drawing per step and per card, and band 10's three icons.
    // The photo card counts here, so the count is taken with photo links on.
    expect((view({ photoLinks: true }).match(DRAW_OPEN) ?? []).length).toBeGreaterThanOrEqual(1 + 6 + 5 + 3 + 3);
    expect((view({ photoLinks: true }).match(DRAW_OPEN) ?? []).length - (view({ photoLinks: false }).match(DRAW_OPEN) ?? []).length).toBe(1);
    // With the gates on: band 5's form, band 9's five tiles, band 10's fourth icon.
    const gated = view({ leadsReachOwner: true, leadCaptureLive: true, termsPage: true });
    expect((gated.match(DRAW_OPEN) ?? []).length - (view().match(DRAW_OPEN) ?? []).length).toBeGreaterThanOrEqual(1 + 5 + 1);
  });

  it("the drawing check bites: a word, a digit, an image, svg text, a label, a link or a dropped aria-hidden is caught", () => {
    const html = view(NO_SHOTS);
    const open = '<div class="lp-draw d-phone" aria-hidden="true">';
    expect(html).toContain(open);
    const inside = (s: string) => html.replace(open, open + s);
    expect(drawViolations(inside("<i>Call</i>"))).toEqual(["text node: Call"]);
    expect(drawViolations(inside("<b>23</b>"))).toEqual(["text node: 23"]);
    expect(drawViolations(inside('<img src="/x.webp" alt=""/>'))).toEqual(["element: img", "attribute: src", "attribute: alt"]);
    expect(drawViolations(inside("<svg><text></text></svg>"))).toEqual(["element: text"]);
    expect(drawViolations(inside('<i aria-label="Dan"></i>'))).toEqual(["attribute: aria-label"]);
    expect(drawViolations(inside('<a href="tel:+1"></a>'))).toEqual(["attribute: href"]);
    expect(drawViolations(html.replace(open, '<div class="lp-draw d-phone">')).length).toBeGreaterThan(0);
    expect(drawViolations(html.replace(open, '<span class="lp-draw d-phone" aria-hidden="true">')).length).toBeGreaterThan(0);
  });

  it("the Text pill is the empty speech bubble, only in the column that states V5-P4", () => {
    const html = view();
    const phone = html.slice(html.indexOf('id="on-a-phone"'), html.indexOf('id="who-we-build-for"'));
    const column = phone.slice(phone.indexOf('<div class="ph-col">'), phone.indexOf('<div class="chk-proof">'));
    expect(column).toContain(COPY.PHONE_TEXT);
    const pill = /<span class="dp-text">(<svg [^>]*>(.*?)<\/svg>)<\/span>/.exec(column);
    expect(pill).not.toBeNull();
    // One outline path: no dots, no lines inside, no badge.
    expect(pill?.[2]).toMatch(/^<path d="[^"]+"><\/path>$|^<path d="[^"]+"\/>$/);
    expect(html.match(/class="dp-text"/g)).toHaveLength(1);
  });

  it("C3: the form drawing is the text-free outline in band 5 and band 9; no label, value, cursor or button word", () => {
    const html = view({ leadsReachOwner: true, leadCaptureLive: true });
    const forms = [...html.matchAll(/<div class="lp-draw d-form[^"]*" aria-hidden="true">/g)].map((m) => divAt(html.slice(m.index), m[0]) as string);
    expect(forms).toHaveLength(2);
    for (const f of forms) {
      expect(f.replace(/<[^>]+>/g, "")).toBe("");
      expect(f).not.toMatch(/Send Request|Name|Phone/);
    }
  });

  it("MM1-F1: with no shot the hero keeps the wireframe and its rings; with the sample shot (today) the hero has no rings, and no band pairs rings with a sample image", async () => {
    const hero = bands(view(NO_SHOTS))[0]?.body ?? "";
    expect(hero).toContain(HERO_ART_OPEN);
    expect(hero).toContain('<i class="hv-rings">');
    const today = bands(await landing())[0]?.body ?? "";
    expect(today).toContain('<figure class="shot">');
    expect(today).not.toMatch(/rings/);
    for (const branch of V6_BRANCHES) {
      for (const band of bands(view(branch))) {
        if (/<img /.test(band.body)) expect(band.body, `${JSON.stringify(Object.keys(branch))} ${band.id || band.cls}`).not.toMatch(/rings/);
      }
    }
    const shotHero = bands(view(WITH_SHOTS))[0]?.body ?? "";
    expect(shotHero).toContain('<figure class="shot">');
    expect(shotHero).not.toContain("hero-art");
    expect(shotHero).not.toMatch(/rings/);
    // The check bites: rings planted beside the shot are caught.
    const planted = shotHero.replace('<figure class="shot">', '<i class="hv-rings"></i><figure class="shot">');
    expect(/<img /.test(planted) && /rings/.test(planted)).toBe(true);
  });

  it("MM1-F2, flipped by issue #82: one shot per served sample, every file present, sample images only under the shot root, and nothing under src/app/control imports one", () => {
    expect(SAMPLE_SHOTS.map((s) => s.slug)).toEqual(SAMPLE_FIXTURES.map((f) => f.slug));
    expect(BASE.sampleShots).toEqual(SAMPLE_SHOTS);
    expect(SAMPLE_SHOTS.some((s) => s.slug === HERO_SAMPLE_SLUG)).toBe(true);
    for (const shot of SAMPLE_SHOTS) {
      const fixture = SAMPLE_FIXTURES.find((f) => f.slug === shot.slug);
      expect(shot.trade).toBe(fixture?.trade);
      for (const path of [shot.laptop.w640, shot.laptop.w1280, shot.phone.w240, shot.phone.w390]) {
        expect(path.startsWith(`${SAMPLE_SHOT_ROOT}${shot.slug}/`), path).toBe(true);
        expect(path.endsWith(".webp"), path).toBe(true);
        expect(existsSync(join(process.cwd(), "public", path)), path).toBe(true);
      }
    }
    const publicFiles = (dir: string): string[] =>
      readdirSync(dir).flatMap((n) => (statSync(join(dir, n)).isDirectory() ? publicFiles(join(dir, n)) : [join(dir, n)]));
    const root = join(process.cwd(), "public", SAMPLE_SHOT_ROOT);
    for (const file of publicFiles(join(process.cwd(), "public"))) {
      for (const f of SAMPLE_FIXTURES) if (file.includes(f.slug)) expect(file.startsWith(join(root, f.slug) + "/"), file).toBe(true);
      // Only served samples have images; a test fixture has none.
      if (file.startsWith(root)) expect(SAMPLE_FIXTURES.some((f) => file.startsWith(join(root, f.slug) + "/")), file).toBe(true);
    }
    const imports = sourceFiles(join(process.cwd(), "src/app/control"))
      .filter((f) => !/\.test\.tsx?$/.test(f))
      .flatMap((f) => [...readFileSync(f, "utf8").matchAll(/from\s+["']([^"']+\.(?:webp|png|jpe?g|avif|gif|svg))["']/g)].map((m) => m[1] as string));
    expect(imports).toEqual(["../../../../public/brand/customerready-lockup.webp"]);
  });

  it("MM1-F3: the address bar's host is the control host's own, read, never typed", () => {
    expect(sampleAddress("thornquay-auto-repair", "https://example.test")).toBe("example.test/samples/thornquay-auto-repair");
    expect(sampleAddress("thornquay-auto-repair")).toBe(`${new URL(defaultControlUrl()).host}/samples/thornquay-auto-repair`);
    for (const file of ["_components/landing.tsx", "_components/sample-shots.ts"]) {
      expect(readFileSync(join(process.cwd(), "src/app/control", file), "utf8"), file).not.toContain("customerready.app");
    }
    expect(text(view(WITH_SHOTS))).toContain(`<span class="shot-addr">${sampleAddress(HERO_SAMPLE_SLUG)}</span>`);
  });

  it("#394: the hero address bar scales on phones and ends in an ellipsis, never a mid-word cut", () => {
    const css = LANDING_CSS.replace(/\s+/g, " ");
    expect(css).toMatch(/\.shot-addr\{[^}]*white-space:nowrap;overflow:hidden;text-overflow:ellipsis\}/);
    const phone = css.slice(css.lastIndexOf("@media (max-width:640px)"));
    expect(phone).toContain(".shot-addr{margin-left:0;padding:4px 8px;font-size:clamp(9px,calc(4vw - 3.5px),12px)}");
  });

  it("FX2 under the flip: one sample, laptop and phone, the label as the figure's caption, FX2's alt with the trade; never with the flag off", () => {
    withReference((e) => e(DOC).toContain('"A sample CustomerReady site for a made-up roofing business, on a laptop"'));
    expect(heroShotAlt("roofing")).toBe("A sample CustomerReady site for a made-up roofing business, on a laptop");
    const html = text(view(WITH_SHOTS));
    expect(html.match(/<figure class="shot">/g)).toHaveLength(1);
    const figure = html.slice(html.indexOf('<figure class="shot">'), html.indexOf("</figure>") + "</figure>".length);
    expect(figure.endsWith(`<figcaption class="shot-caption">${SAMPLE_LABEL}</figcaption></figure>`)).toBe(true);
    const hero = PLANTED[0] as SampleShot;
    expect(figure).toContain(`alt="${heroShotAlt(hero.trade)}"`);
    // React writes srcSet and fetchPriority in camel case; HTML attribute names are case-insensitive.
    expect(figure).toContain(`srcSet="${hero.laptop.w640} 640w, ${hero.laptop.w1280} 1280w"`);
    expect(figure).toMatch(/<div class="shot-phone" aria-hidden="true"><img [^>]*alt=""/);
    // In main, the laptop shot is the one high-priority image (the header's logo keeps its own).
    const main = html.slice(html.indexOf('<main class="lp" id="main">'), html.indexOf("</main>"));
    expect(main.match(/fetchpriority="high"/gi)).toHaveLength(1);
    expect(figure).toMatch(/<div class="shot-laptop">.*fetchPriority="high"/);
    for (const m of html.matchAll(/<img [^>]*src="([^"]+)"/g)) if (!(m[1] as string).startsWith("/_next/")) expect(m[1]).toMatch(new RegExp(`^${SAMPLE_SHOT_ROOT}`));
    // Only the named hero sample: without it, the wireframe stays and its rings with it.
    const other = text(view({ samplesGallery: true, sampleShots: [PLANTED[1] as SampleShot] }));
    expect(other).not.toContain('<figure class="shot">');
    expect(other).toContain(HERO_ART_OPEN);
    // Flag off: nothing of the shots renders, whatever is planted.
    const off = text(view({ samplesGallery: false, sampleShots: PLANTED }));
    expect(off).not.toContain('<figure class="shot">');
    expect(off).not.toContain('id="samples"');
    expect(off.match(/<img /g)).toHaveLength(1);
  });

  it("band 4 under the flip: every card carries the SG4(a) label, SG4(c)'s alt and K3-S2, lazy; no count anywhere", () => {
    withReference((e) => e(DOC).toContain('"Sample site for a made-up {trade} business"'));
    expect(thumbnailAlt("plumbing")).toBe("Sample site for a made-up plumbing business");
    const html = text(view(WITH_SHOTS));
    const row = html.slice(html.indexOf('id="samples"'), html.indexOf('id="on-a-phone"'));
    expect(row).toContain(`<p class="np-lead sec-lead">${COPY.SAMPLES_INTRO_V5}</p>`);
    expect(row.match(/<li><a class="smp-card"/g)).toHaveLength(PLANTED.length);
    for (const s of PLANTED) {
      expect(row).toContain(
        `<img src="${s.laptop.w640}" width="640" height="400" loading="lazy" decoding="async" alt="${thumbnailAlt(s.trade)}"/></span><span class="np-eyebrow smp-trade">${s.trade}</span><span class="smp-name">${s.name}</span><span class="smp-label">${SAMPLE_LABEL}</span><span class="smp-go">${SAMPLE_CARD_LINK}</span>`,
      );
    }
    expect(row).toContain('<p class="smp-all"><a href="/samples">Sample sites</a></p>');
    expect(row.replace(/<[^>]+>/g, " ")).not.toMatch(/\d/);
  });
});

describe("home with large text on a phone (#689)", () => {
  it("lets the how-it-works paragraphs break a long address instead of scrolling sideways", () => {
    const css = readFileSync(join(process.cwd(), "src/app/control/_components/landing.tsx"), "utf8");
    expect(css).toMatch(/\n\.how-body\{[^}]*overflow-wrap:break-word/);
  });
});


describe("home drawings in Windows high contrast (#700)", () => {
  it("keeps the filled drawings' own colours so the phone does not go blank", () => {
    const css = readFileSync(join(process.cwd(), "src/app/control/_components/landing.tsx"), "utf8");
    expect(css).toContain("@media (forced-colors:active){.lp-draw:not(.tile):not(.d-own){forced-color-adjust:none}}");
  });
});
