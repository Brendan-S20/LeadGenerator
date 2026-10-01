import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { describe, expect, it, vi } from "vitest";
import { TIERS, tierById, type BillingGate } from "@/lib/providers/billing";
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
  COMING_PREFIX,
  FOUNDATION_PHOTO_SENTENCE,
  LADDER_LINE,
  mayRecommend,
  NOTHING_MORE_YET,
  PRIVATE_LINK_ONLY as BILLING_PRIVATE_LINK_ONLY,
  TIER_SUMMARIES,
  tierButtonLabel,
  tierSummary,
} from "@/app/_lib/billing/copy";
import { AccountStatusLine, stateLine } from "./account/status";
import * as COPY from "./_components/landing-copy";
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
  type ProofRun,
} from "./_components/landing-proof";
import { SITE_CHROME_CSS } from "./_components/site-chrome";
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

const DOC = readFileSync(join(process.cwd(), "docs/03-compliance.md"), "utf8").replace(/\s+/g, " ");
const RULING = DOC.slice(DOC.indexOf("**Ruling 2026-09-27 (sprint gg)"), DOC.indexOf("## INV-29:"));
/** docs/03 "Ruling 2026-09-29 (sprint kk3): landing v2 copy", to the pre-launch checklist. */
const KK3 = DOC.slice(DOC.indexOf("## Ruling 2026-09-29 (sprint kk3): landing v2 copy"), DOC.indexOf("## Pre-launch checklist"));
/** docs/03 "Ruling 2026-09-30 (sprint kk10)": the founder note, the footer entity lines, the contact block. */
const KK10 = DOC.slice(DOC.indexOf("## Ruling 2026-09-30 (sprint kk10)"), DOC.indexOf("## Pre-launch checklist"));
/** docs/03 "Ruling 2026-09-29 (sprint kk4)": landing v3 additions, section 13, to the kk5 status. */
const KK4 = DOC.slice(DOC.indexOf("## Ruling 2026-09-29 (sprint kk4)"), DOC.indexOf("**Status 2026-09-29 (sprint kk5"));
/** docs/03 "Ruling 2026-10-01 (sprint ll1)", Part 1: landing v5. */
const LL1 = DOC.slice(DOC.indexOf("## Ruling 2026-10-01 (sprint ll1)"), DOC.indexOf("### Part 2. ADR-0028"));

/** The line is quoted in the sprint gg ruling, word for word. */
function approved(text: string): void {
  expect(RULING.length).toBeGreaterThan(1000);
  expect(RULING, text).toContain(`"${text}`);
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

async function landing(sent?: string): Promise<string> {
  const { default: ControlHome } = await import("./page");
  return text(renderToStaticMarkup(await ControlHome({ searchParams: Promise.resolve(sent ? { sent } : {}) })));
}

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

describe("item 2, the blocker: the landing FAQ 'What if I cancel?'", () => {
  it("answers in three paragraphs: the approved sentence, EXPORT_PROFILE, then the offer site sentence", async () => {
    approved("Cancel from your account. No fee, no notice period.");
    const html = await landing();
    // Landing v2 (kk3): the questions are a native accordion; the answer is unchanged.
    expect(html).toContain(
      `<summary><span class="faq-q">What if I cancel?</span></summary><div class="faq-a"><p>Cancel from your account. No fee, no notice period.</p><p class="qa-exit">${EXPORT_PROFILE}</p><p class="qa-exit">${EXPORT_SITE_NO_DOMAIN}</p></div>`,
    );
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
    const step3 = `Like it, pick a plan, and it's yours. ${DOMAIN_IF_WE_REGISTER} Don't like it, close the tab. Nothing happens either way.`;
    approved(answer1);
    approved("It's yours when you say so.");
    approved(step3);
    const html = await landing();
    expect(html).toContain(`<summary><span class="faq-q">Who owns the domain?</span></summary><div class="faq-a"><p>${answer1}</p></div>`);
    expect(KK3).toContain("Dropping 8.5 step 3 is accepted.");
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
  it("the ladder line is two elements, approved text, above the cards and once more in 12.5 (kk3: approved)", async () => {
    approved(LADDER_LINE.ship);
    approved(LADDER_LINE.coming);
    const html = await landing();
    expect(html).toContain(
      `<div class="ladder-line"><p class="np-body ladder-ship">${LADDER_LINE.ship}</p><p class="np-small ladder-coming">${LADDER_LINE.coming}</p></div>`,
    );
    expect(KK3).toContain("The two ladder lines render here and again above the cards: approved.");
    expect(html.split(LADDER_LINE.ship)).toHaveLength(3);
    expect(html.split(LADDER_LINE.coming)).toHaveLength(3);
    const whatYouGet = html.indexOf('id="what-you-get"');
    const pricing = html.indexOf('id="pricing"');
    expect(html.indexOf(LADDER_LINE.ship, whatYouGet)).toBeLessThan(pricing);
    expect(html.indexOf(LADDER_LINE.coming, pricing)).toBeLessThan(html.indexOf('data-tier="foundation"'));
  });

  it("the three cards are the approved ship and Coming lines, as separate elements", async () => {
    approved("A site written for your business from the facts you confirm. We host it. We send you a link so you can add photos from your phone.");
    expect(TIER_SUMMARIES.foundation.ship).toBe(
      "A site written for your business from the facts you confirm. We host it. We send you a link so you can add photos from your phone.",
    );
    approved(NOTHING_MORE_YET);
    expect(TIER_SUMMARIES.growth.ship).toBe(NOTHING_MORE_YET);
    expect(TIER_SUMMARIES.command.ship).toBe(NOTHING_MORE_YET);
    for (const tier of TIERS) {
      const coming = TIER_SUMMARIES[tier.id].coming;
      expect(coming, tier.id).not.toBeNull();
      approved(coming as string);
      expect((coming as string).startsWith(`${COMING_PREFIX} `)).toBe(true);
      // PS3: no number, cadence, date or "soon" in a Coming line.
      expect(coming).not.toMatch(/\d|soon|weekly|monthly|quarter|every /i);
    }
    const html = await landing();
    for (const tier of TIERS) {
      const s = TIER_SUMMARIES[tier.id];
      expect(html).toContain(`<div class="terms"><p class="np-small summary">${s.ship}</p><p class="np-small coming">${s.coming}</p></div>`);
    }
  });

  it("the Foundation photo sentence is cut under live billing while U2 or U7 is unmet, and kept in test mode", () => {
    expect(tierSummary("foundation", { billingLive: false }).ship).toContain(FOUNDATION_PHOTO_SENTENCE);
    expect(tierSummary("foundation", { billingLive: true }).ship).toBe("A site written for your business from the facts you confirm. We host it.");
  });

  it("PS5: no recommendation, no highlight, on a tier whose ship line is PS4's", async () => {
    for (const tier of TIERS) expect(mayRecommend(tier), tier.id).toBe(false);
    const html = await landing();
    expect(html).not.toContain("Our recommendation");
    // Class attributes, not the ladder's CSS text, which still defines the classes.
    expect(html).not.toContain('class="tier tier-highlight"');
    expect(html).not.toContain('class="np-badge');
    expect(html.match(/<li class="tier" data-tier="/g)).toHaveLength(3);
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
    const growth = TIER_SUMMARIES.growth;
    const button = html.indexOf("<button");
    for (const line of [growth.ship, growth.coming as string, LADDER_LINE.ship, LADDER_LINE.coming]) {
      expect(html, line).toContain(line);
      expect(html.indexOf(line), line).toBeLessThan(button);
    }
    expect(html).toContain(`<p class="np-body terms-ship">${growth.ship}</p><p class="np-small terms-coming">${growth.coming}</p>`);
  });

  it("item 3's account line and the ladder line share their second sentence", () => {
    approved(ACCOUNT_PRIVATE_LINK_LINE);
    expect(ACCOUNT_PRIVATE_LINK_LINE.endsWith("Only people with the link can see it.")).toBe(true);
    expect(LADDER_LINE.ship.endsWith("Only people with the link can see it.")).toBe(true);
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
    // Landing v2: each dt carries its decorative icon first, then the label.
    expect(html).toMatch(new RegExp(`<dt><svg [^>]*aria-hidden="true"[^>]*>.*?</svg>Domain</dt><dd>${DOMAIN_IF_WE_REGISTER}</dd>`));
    expect(html).toMatch(/<dt><svg [^>]*aria-hidden="true"[^>]*>.*?<\/svg>Google profile<\/dt><dd>Stays yours. We never ask to own it.<\/dd>/);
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
  it("the panel title and aria-label are the approved words", async () => {
    expect(GG_STATUS.length).toBeGreaterThan(1000);
    expect(OWN_PANEL_TITLE).toBe("What we never own");
    expect(GG_STATUS).toContain(`Panel title and aria-label: "${OWN_PANEL_TITLE}"`);
    const html = await landing();
    expect(html).toContain(`<aside class="own-card" aria-label="${OWN_PANEL_TITLE}"><p class="own-title">${OWN_PANEL_TITLE}</p>`);
  });

  it("proof strip cell one is the approved figure over the approved caption", async () => {
    expect(PROOF_OWNERSHIP_CELL).toEqual({
      figure: "Yours, not ours",
      caption: "The site and the writing are yours. We never ask to own your Google profile.",
    });
    expect(GG_STATUS).toContain(`Proof strip cell one: "${PROOF_OWNERSHIP_CELL.figure}" over "${PROOF_OWNERSHIP_CELL.caption}"`);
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
    expect(RANKINGS_NOTHING_MOVES).toBe(
      "Today, signing up moves nothing. We don't change anything on your current site, and the site we build for you stays at a private link.",
    );
    expect(GG_STATUS).toContain(`becomes: "${RANKINGS_NOTHING_MOVES}"`);
    const html = await landing();
    expect(html).toContain(
      `<p>A website is different: moving a site can cost you search position, and anybody who promises you otherwise is guessing. ${RANKINGS_NOTHING_MOVES} If you are mid-term with someone else, the cheapest month to switch is usually the month your term ends.</p>`,
    );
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
    expect(GG_STATUS).toContain(`Approved: "${ACCOUNT_STATE_COPY.claimed}"`);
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
    expect(GG_STATUS).toContain(`Approved: "${PREVIEW_BANNER_LINE}"`);
    const billing = readFileSync(join(process.cwd(), "src/app/_lib/billing/copy.ts"), "utf8");
    expect(billing).not.toMatch(/const PRIVATE_LINK_ONLY\b/);
    expect(filesContaining('PRIVATE_LINK_ONLY = "')).toEqual(["src/lib/render/html.ts"].map((f) => join(process.cwd(), f)));
  });

  it("the landing disclosure is the approved DISCLOSURE_GBP", async () => {
    expect(DISCLOSURE_GBP.endsWith(" This fee is for the site, the writing, and the hosting, not for the profile itself.")).toBe(true);
    expect(await landing()).toContain(`<p class="np-disclosure stats-disclosure">${DISCLOSURE_GBP}</p>`);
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
    for (const html of [await landing(), await claimSent()]) {
      expect(html).toContain(EXPORT_SITE_NO_DOMAIN);
      expect(html).not.toContain(EXPORT_SITE);
      // The pair: profile first, then the site sentence, never merged. The
      // profile sentence never runs alone (INV-26); the site sentence may, as
      // kk4's 13.6 answer ("OFFER_EXPORT_SITE, alone"), so the order is read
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
    expect(F1_RULING.length).toBeGreaterThan(1000);
    expect(F1_RULING).toContain(`Before submit: "${INTEREST_BEFORE_SUBMIT}"`);
    expect(F1_RULING).toContain(`After submit: "${INTEREST_AFTER_SUBMIT}"`);
    for (const line of [INTEREST_BEFORE_SUBMIT, INTEREST_AFTER_SUBMIT]) expect(line).not.toMatch(/\blink\b/i);
  });

  it("the form renders the before-submit line, and the sent state the after-submit line", async () => {
    const form = await landing();
    expect(form).toContain(`<p class="np-lead">${INTEREST_BEFORE_SUBMIT}</p>`);
    expect(form).not.toContain(INTEREST_AFTER_SUBMIT);
    const sent = await landing("1");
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
describe("sprint kk: header nav, footer, anchors", () => {
  it("the header nav's anchors exist on the page", async () => {
    const html = await landing();
    expect(html).toContain('<section class="np-section" id="pricing">');
    expect(html).toContain('<section class="np-section" id="questions">');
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

  it("while the privacy, terms and samples flags are off, nothing links to them, the form included", async () => {
    for (const html of [await landing(), await landing("1")]) {
      expect(html).not.toContain('href="/privacy"');
      expect(html).not.toContain('href="/terms"');
      expect(html).not.toContain('href="/samples"');
    }
  });

  it("still no new build promise: the interim button, and How it works in approved words", async () => {
    const html = await landing();
    expect(html).toContain('href="#get-started">Ask for Yours</a>');
    expect(html).not.toContain("See Yours First");
    expect(html).toContain('<h3 class="np-h3">We build it first.</h3>');
    // Every build or send sentence on the page is an approved one; v2 adds
    // none of its own. The photo sentence is FOUNDATION_PHOTO_SENTENCE, on the
    // card and in step 4.
    expect(html.match(/[^.>]*(We build|build your site|send you)[^.<]*/gi)?.map((m) => m.trim())).toEqual([
      // v5 order (14.1): How it works now comes before what you get and the
      // kk4 bands; the sentences are the same approved ones.
      "We build it first",
      "We send you a link so you can add photos from your phone",
      "Who we build for",
      "We build the site and host it",
      "We don't change anything on your current site, and the site we build for you stays at a private link",
      "We send you a link so you can add photos from your phone",
      "We don't change anything on your current site, and the site we build for you stays at a private link",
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
const SPEC = readFileSync(join(process.cwd(), "docs/copy-funnel-spec.md"), "utf8")
  .replace(/^>\s?/gm, "")
  .replace(/\*\*/g, "")
  .replace(/\s+/g, " ");
const PINNED = [...KK3.matchAll(/Approved: "([^"]+)"/g)].map((m) => m[1] as string);

/** The kk3 lines the page uses, each a constant in landing-copy.ts. */
const K3_LINES: string[] = [
  HERO_EYEBROW,
  HERO_HEADLINE,
  HERO_SUBHEAD,
  heroPriceLine(tierById("foundation").priceUsd),
  HERO_BUTTON,
  GET_WEBSITE,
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
  STEP_AFTER.stays,
  STEP_AFTER.cancel,
  PRICING_LINE,
  WILL_NOT_HEADING,
  ...WILL_NOT_BEFORE_DOMAIN,
  ...WILL_NOT_AFTER_DOMAIN,
  FAQ_GOOGLE.q,
  FAQ_GOOGLE.a,
  FAQ_CALLS.q,
  FAQ_CALLS.a,
  FAQ_AI.q,
  FAQ_AI.a,
  FAQ_TIME.q,
  FAQ_TIME.withAddress,
  FAQ_LOCATIONS.q,
  FAQ_LOCATIONS.a,
  FAQ_TERMS.q,
  FAQ_TERMS.a,
  FORM_HEADING,
  FORM_BUTTON,
  FORM_FINE_PRINT,
  FORM_SENT_HEADING,
  FOOTER_NOT_GOOGLE,
];

/** "Constants approved elsewhere ... are imported and not pinned again." Name as the ruling lists it, then the values. */
const IMPORTED: [string, string[]][] = [
  ["DISCLOSURE_GBP", [DISCLOSURE_GBP]],
  ["LADDER_LINE", [LADDER_LINE.ship, LADDER_LINE.coming]],
  ["TIER_SUMMARIES", TIERS.flatMap((t) => [TIER_SUMMARIES[t.id].ship, TIER_SUMMARIES[t.id].coming ?? ""]).filter(Boolean)],
  ["DOMAIN_IF_WE_REGISTER", [DOMAIN_IF_WE_REGISTER]],
  ["EXPORT_PROFILE", [EXPORT_PROFILE]],
  ["OFFER_EXPORT_SITE", [OFFER_EXPORT_SITE]],
  ["FOUNDATION_PHOTO_SENTENCE", [FOUNDATION_PHOTO_SENTENCE]],
  ["INTEREST_BEFORE_SUBMIT", [INTEREST_BEFORE_SUBMIT]],
  ["INTEREST_AFTER_SUBMIT", [INTEREST_AFTER_SUBMIT]],
];

/** Sprint gg re-cuts, quoted in docs/03's gg status, asserted there in the tests above and again here. */
const GG_LINES = [OWN_PANEL_TITLE, PROOF_OWNERSHIP_CELL.figure, PROOF_OWNERSHIP_CELL.caption, RANKINGS_NOTHING_MOVES];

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
    lines: [STEP_BUILD.title, STEP_BUILD.body, STEP_LOOK.title, STEP_LOOK.body],
  },
  {
    ruling: "Answers 4 to 6 are unchanged and approved",
    lines: [FAQ_DOMAIN.q, FAQ_DOMAIN.rest, FAQ_CANCEL.q, FAQ_CANCEL.a, FAQ_RANKINGS.q, FAQ_RANKINGS.first, FAQ_RANKINGS.before, FAQ_RANKINGS.after],
  },
  // The ladder "exactly as approved and shipped" (spec 12.7), its footer line included.
  { ruling: "The two ladder lines render here and again above the cards: approved.", lines: [LADDER_FOOTER] },
];

/** Names, not sentences: nav, section and field labels, tier names and prices, step numbers, alt and aria text. */
const LABELS = new Set<string>([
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
  "Domain",
  "Site",
  "Google profile",
  "Main",
  "Footer",
  "CustomerReady",
  "CustomerReady, home",
  ...TIERS.flatMap((t) => [t.name, tierButtonLabel(t.name), `$${t.priceUsd}/mo`]),
  // 14.4's figures and the run's date, from LANDING_PROOF_RUN, never typed
  // (kk4 C1 and C2, ruling ll1 V5-P5).
  ...proofLabels(LANDING_PROOF_RUN),
  "1",
  "2",
  "3",
  "4",
  "5",
  "6",
]);

/** Every kk4 line the page renders or may render, each a constant in landing-copy.ts. */
const K4_LINES: string[] = [
  COPY.WHO_HEADING,
  ...COPY.WHO_ROWS.flatMap((r) => [r.kinds, r.site]),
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
  COPY.STEP_CHECK.before,
  COPY.STEP_CHECK.wrong,
  COPY.STEP_CHECK_HELD,
  COPY.WHO_LEAD_V5,
  COPY.FAQ_TIME.checkFacts,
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
const PINNED_KK10 = [...KK10.matchAll(/Approved: "([^"]+)"/g)].map((m) => m[1] as string);
/** K3-H2 "as a statement", which the ruling quotes as the sentence to import, derived from the headline. */
const FOUNDER_STATEMENT = COPY.asStatement(HERO_HEADLINE);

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

const CORPUS = [
  ...V5_LINES,
  ...K10_LINES,
  FOUNDER_STATEMENT,
  ...K4_LINES,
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
  inbox: CONTACT_INBOX,
  dbaFiled: true,
  factConfirmStep: true,
  leadCaptureLive: true,
  leadCountLive: true,
  leadsReachOwner: true,
};

function view(state: Partial<LandingState> = {}): string {
  return renderToStaticMarkup(createElement(Landing, { state: { ...BASE, ...state } }));
}

/** Every piece of text a visitor or a screen reader meets: text nodes, then alt, aria-label, title and placeholder values. */
function renderedTexts(html: string): string[] {
  const body = html.replace(/<style>[\s\S]*?<\/style>/g, "").replace(/<!-- -->/g, "");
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
  it("the ruling is where the test reads it, and pins dozens of lines", () => {
    expect(KK3.length).toBeGreaterThan(5000);
    expect(PINNED.length).toBeGreaterThanOrEqual(50);
  });

  it("every kk3 constant the page uses is quoted in the ruling as Approved, word for word", () => {
    for (const line of K3_LINES) expect(PINNED, line).toContain(line);
  });

  it("the hero price line is pinned at today's Foundation price, so a price change fails until it is ruled", () => {
    expect(tierById("foundation").priceUsd).toBe(149);
    expect(PINNED).toContain(heroPriceLine(tierById("foundation").priceUsd));
  });

  it("the constants approved elsewhere are the ones the ruling names", () => {
    for (const [name] of IMPORTED) expect(KK3, name).toContain(`\`${name}\``);
    expect(GG_STATUS.length).toBeGreaterThan(1000);
    for (const line of GG_LINES) expect(GG_STATUS, line).toContain(`"${line}"`);
  });

  it("the by-reference lines are the spec's shipped words, and the ruling still makes each reference", () => {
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
    const clipped = view().replace(HERO_SUBHEAD, "We write it from what is public about your business");
    expect(strayText(clipped)).toEqual(["We write it from what is public about your business"]);
    const glued = view().replace(`<p class="np-lead hero-sub">${HERO_SUBHEAD}</p>`, `<p>${HERO_SUBHEAD} Guaranteed.</p>`);
    expect(strayText(glued)).toEqual(["Guaranteed."]);
  });
});

describe("kk3: the page, section by section", () => {
  it("12.3 hero: eyebrow, K3-H2, K3-H3, the interim button, then the price line and DISCLOSURE_GBP after it", async () => {
    const html = await landing();
    const at = (s: string) => html.indexOf(s);
    expect(html).toContain(`<p class="np-eyebrow hero-eyebrow">${HERO_EYEBROW}</p><h1 class="np-display">${HERO_HEADLINE}</h1>`);
    expect(html).toContain(`<p class="np-lead hero-sub">${HERO_SUBHEAD}</p>`);
    expect(html).toContain(`<a class="np-btn np-btn-primary hero-cta" href="#get-started">${HERO_BUTTON}</a>`);
    const price = heroPriceLine(tierById("foundation").priceUsd);
    const [lead, rest] = [price.slice(0, price.indexOf(". ") + 1), price.slice(price.indexOf(". ") + 2)];
    expect(html).toContain(`<p class="hero-price"><span class="hero-price-lead">${lead}</span> <span>${rest}</span></p>`);
    expect(at(HERO_BUTTON)).toBeLessThan(at(lead));
    expect(at(lead)).toBeLessThan(at(`<p class="np-disclosure hero-disclosure">${DISCLOSURE_GBP}</p>`));
    expect(at(`<p class="np-disclosure hero-disclosure">`)).toBeLessThan(at('<aside class="own-card"'));
    // A dl group holds only dt then dd (axe definition-list, Lighthouse a11y 100).
    const panel = html.slice(at('<dl class="own-list">'), at("</dl>"));
    expect(panel.match(/<div class="own-row"><dt>/g)).toHaveLength(3);
    expect(panel.match(/<div/g)).toHaveLength(3);
  });

  it("FX2: no sample row and no product shot while the gallery is closed; the only image is the logo", async () => {
    for (const html of [await landing(), await landing("1")]) {
      expect(html).not.toContain('id="samples"');
      expect(html).not.toContain("Look at this sample");
      expect(html).not.toContain("Every business below is made up.");
      expect(html.match(/<img /g)).toHaveLength(1);
      expect(html).toContain('alt="CustomerReady"');
    }
  });

  it("12.5: D1, D3's fallback, D5, D6; D2 and D4 wait on the pipeline's confirmations", async () => {
    const html = await landing();
    for (const line of [GET_WEBSITE, GET_HOSTING, GET_PHOTO_LINK]) {
      const cut = line.indexOf(". ");
      const lead = cut < 0 ? line : line.slice(0, cut + 1);
      expect(html, line).toContain(`<p class="get-lead">${lead}</p>`);
      if (cut >= 0) expect(html, line).toContain(`<p class="get-rest">${line.slice(cut + 2)}</p>`);
    }
    for (const off of [GET_PAGES, GET_PHONE_EVERY_PAGE, GET_CHECKED.split(". ")[0] as string]) expect(html, off).not.toContain(off);
    // 14.7: the phone line moved to 14.4 and is printed once, there.
    expect(html.split(GET_PHONE_IF_ANY)).toHaveLength(2);
    expect(html).toContain(`<p>${GET_PHONE_IF_ANY}</p>`);
    expect(html.indexOf(GET_PHONE_IF_ANY)).toBeLessThan(html.indexOf('id="what-you-get"'));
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
    expect(PHONE_EVERY_PAGE_CONFIRMED).toBe(false);
    expect(text(view(BASE))).toContain(GET_PHONE_IF_ANY);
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
    expect(html).toContain(
      `<h3 class="np-h3">${STEP_AFTER.title}</h3><p class="how-body">${STEP_AFTER.stays}</p><p class="how-body">${FOUNDATION_PHOTO_SENTENCE}</p><p class="how-body">${STEP_AFTER.cancel}</p>`,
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

  it("FOUNDATION_PHOTO_SENTENCE and K3-D6 ride the L10-gg2 condition, and the sentence is imported, never retyped", () => {
    const test = text(view({ gate: "test" }));
    expect(test).toContain(`<p class="get-lead">${GET_PHOTO_LINK}</p>`);
    expect(test).toContain(`<p class="how-body">${FOUNDATION_PHOTO_SENTENCE}</p>`);
    const live = text(view({ gate: "live", stripeCheckoutBuilt: true }));
    if (!realOwnerConditionsMet()) {
      expect(live).not.toContain(GET_PHOTO_LINK);
      expect(live).not.toContain(FOUNDATION_PHOTO_SENTENCE);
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

  it("12.8: the heading, N1 to N3, DOMAIN_IF_WE_REGISTER, then N4 to N7, in that order", async () => {
    const html = await landing();
    const lines = [...WILL_NOT_BEFORE_DOMAIN, DOMAIN_IF_WE_REGISTER, ...WILL_NOT_AFTER_DOMAIN];
    expect(html).toContain(`<h2 class="np-h1 sec-title">${WILL_NOT_HEADING}</h2>`);
    const section = html.slice(html.indexOf('id="will-not"'), html.indexOf('id="questions"'));
    expect([...section.matchAll(/<p>([^<]*)<\/p>/g)].map((m) => m[1])).toEqual(lines);
  });

  it("K3-N6's coupling: the strip's No sales call cell and the form's Nobody will call you render beside it", async () => {
    const html = await landing();
    expect(html).toContain("We will not call you to sell you something.");
    expect(html).toContain(`<p class="np-h2 stat-figure">${STRIP_CELLS.noCall.figure}</p>`);
    expect(html).toContain(`<p class="np-small fine">${FORM_FINE_PRINT}</p>`);
  });

  it("12.10: a script-free accordion of Q1, Q2, 4, 5, 6, Q8 (V5-Q8 since ll1) and Q9; Q3 and Q10 wait on their conditions; no Q7", async () => {
    const html = await landing();
    expect(html).not.toMatch(/<script|onclick|onClick/);
    const qs = [...html.matchAll(/<summary><span class="faq-q">([^<]*)<\/span><\/summary>/g)].map((m) => m[1]);
    expect(qs).toEqual([FAQ_GOOGLE.q, FAQ_CALLS.q, FAQ_DOMAIN.q, FAQ_CANCEL.q, FAQ_RANKINGS.q, FAQ_TIME.q, FAQ_LOCATIONS.q]);
    expect(html.match(/<details class="faq-item">/g)).toHaveLength(qs.length);
    expect(html).toContain(`<div class="faq-a"><p>${FAQ_GOOGLE.a} ${firstSentence(DISCLOSURE_GBP)}</p></div>`);
    expect(DISCLOSURE_GBP.startsWith(`${firstSentence(DISCLOSURE_GBP)} `)).toBe(true);
    expect(firstSentence(DISCLOSURE_GBP)).toMatch(/free to create and manage yourself\.$/);
    expect(html).toContain(`<div class="faq-a"><p>${FAQ_TIME.checkFacts}</p></div>`);
    expect(html).toContain(`<div class="faq-a"><p>${FAQ_LOCATIONS.a}</p></div>`);
    expect(html).not.toContain(FAQ_AI.q);
    expect(html).not.toContain(FAQ_TERMS.q);
    expect(html).not.toMatch(/money-back|guarantee/i);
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
    expect(without).not.toContain('class="np-footer-contact"');
    for (const inbox of [CONTACT_INBOX, FAKE_INBOX]) {
      const withAddress = text(view({ inbox }));
      expect(withAddress).toContain(`<div class="faq-a"><p>${FAQ_TIME.withAddress}</p></div>`);
      expect(withAddress).toContain(`<p class="np-footer-inbox"><a href="mailto:${inbox}">${inbox}</a></p>`);
    }
    expect(BASE.inbox).toBeNull();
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
    const form = await landing();
    expect(form).not.toContain("placeholder=");
    expect(form).toContain(`<h2 class="np-h1">${FORM_HEADING}</h2>`);
    expect(form).toContain(`>${FORM_BUTTON}</button>`);
    expect(form).not.toContain("Already claimed your site?");
    const sent = await landing("1");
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
    for (const file of ["_components/landing.tsx", "page.tsx", "_components/site-chrome.tsx", "_components/landing-conditions.ts"]) {
      const body = readFileSync(join(process.cwd(), "src/app/control", file), "utf8").replace(/&apos;/g, "'").replace(/\s+/g, " ");
      for (const line of [...K3_LINES, ...K10_LINES]) expect(body.includes(line), `${file}: ${line}`).toBe(false);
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
    for (const html of [await landing(), await landing("1"), view(ALL_ON), view({ ...ALL_ON, sent: true })]) {
      expect(heroArtViolations(html)).toEqual([]);
    }
  });

  it("the check bites: a word, a digit, an image, svg text, a label, or a dropped aria-hidden is caught", () => {
    const html = view();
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

/**
 * docs/03 "Ruling 2026-09-29 (sprint kk4)": section 13. Every line is a kk4
 * pin; the counts are computed; the measured rows print only from a complete
 * run read under the F1 rule; the refused lines never render.
 */
describe("kk4: section 13, pinned lines, computed counts, measured rows", () => {
  it("the ruling is where the test reads it, and every kk4 line the page uses is quoted there as Approved", () => {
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

  it("13.1 and 14.1 order: the strip, 14.4, how it works, what you get, who, listing, checked, pricing, the refusals, ask, about, questions, the form", async () => {
    const html = await landing();
    const at = (s: string) => html.indexOf(s);
    const order = [
      'class="stats"',
      // v5 (14.1): 14.4 in the template band's slot, then how it works, what you get, who, listing.
      'id="on-a-phone"',
      'id="how-it-works"',
      'id="what-you-get"',
      'id="who-we-build-for"',
      'id="listing"',
      'id="checked"',
      'id="pricing"',
      'id="will-not"',
      'id="ask-anyone"',
      // 12.1 place 8, "Who is behind it", before the questions (kk10).
      'id="about"',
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

  it("13.2 carries bookkeeping, so row 5 stays off", async () => {
    const html = text(await landing());
    expect(html).toContain("Bookkeeping.");
    expect(html).not.toContain("Grade 7");
    expect(html).not.toContain("The reading level we write your home page to");
  });

  it("the refused lines never render: row 1, the traceable-claim line, accounting and insurance", async () => {
    for (const html of [text(await landing()), text(view(ALL_ON))]) {
      expect(html).not.toMatch(/Accessibility score/i);
      expect(html).not.toContain("A claim we can't trace to a fact about your business.");
      expect(html).not.toMatch(/Bookkeeping, accounting|\binsurance\b/i);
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

  it("today's record (KK8-R1 pass on the offer-work build): every build meets the bar, so 14.4 prints 99 to 100 over V5-P5's caption, with no per-design list; 0; the run's date", async () => {
    const speed = speedRow();
    expect(speed?.map((r) => [r.theme, r.median])).toEqual([
      ["ironwood", 100],
      ["harbor", 99],
      ["foundry", 100],
      ["heritage", 100],
      ["dispatch", 100],
    ]);
    expect(offHostRow()).toBe(true);
    const html = text(await landing());
    expect(html).toContain(`<p class="chk-figure">99 to 100</p><p class="chk-caption">${COPY.PHONE_SPEED}</p>`);
    expect(html.match(/<p class="chk-figure">/g)).toHaveLength(2);
    expect(html).not.toContain("chk-designs");
    expect(html).toContain(`<p class="chk-figure">0</p><p class="chk-caption">${COPY.CHECKED_OFFHOST}</p>`);
    expect(html).toContain('<time dateTime="2026-09-29">September 29, 2026</time>');
    expect(LANDING_PROOF_RUN?.runDir).toBe("out/kk-landing-v5/proof");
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
    expect(run.runDir).toMatch(/^out\//);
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
    for (const id of THEME_IDS) {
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
 * the ruling; both flags are pinned off; the checks are shown to bite.
 */

/** Everything kk10 forbids in one render, given the state it was rendered from. Empty when clean. */
function kk10Violations(html: string, state: Pick<LandingState, "inbox" | "dbaFiled">): string[] {
  const out: string[] = [];
  const footer = html.slice(html.indexOf('<footer class="np-footer">'));
  if (!state.inbox && /mailto:|@customerready\.app|[\w.+-]+@[\w-]+\.[a-z]{2,}/i.test(html)) out.push("an address renders while the inbox is off");
  const suffixed = [...footer.matchAll(/<p class="np-footer-(?:line|entity)">([^<]*)<\/p>/g)]
    .map((m) => m[1] as string)
    .filter((l) => l.includes("The North Consulting LLC"));
  if (suffixed.length !== 1) out.push(`${suffixed.length} footer lines carry the suffix`);
  if (!state.dbaFiled && /doing business as/i.test(html)) out.push("doing business as renders before the filing is recorded");
  if (html.includes(COPY.FOOTER_SERVICE_LINE) && !html.includes(COPY.FOOTER_DBA_LINE)) out.push("the brand line renders without E2");
  if (state.dbaFiled && html.includes(COPY.FOOTER_ENTITY_LINE)) out.push("E1 renders beside E2");
  if (html.includes("a product of The North")) out.push("the retired footer line renders");
  return out;
}

describe("kk10: the founder note, the footer entity lines, the contact block", () => {
  it("the ruling is where the test reads it, and every kk10 line the page uses is quoted there as Approved", () => {
    expect(KK10.length).toBeGreaterThan(3000);
    for (const line of K10_LINES) expect(PINNED_KK10, line).toContain(line);
    // The retired footer line is not approved for this footer any more; E1 replaced it.
    expect(KK10).toContain('It replaces "CustomerReady, a product of The North." on the control-host footer only.');
  });

  it("both flags are off in the committed code, and the page's state reads them", () => {
    expect(ASSUMED_NAME_FILING_RECORDED).toBe(false);
    expect(CONTACT_INBOX_LIVE).toBe(false);
    expect(BASE.dbaFiled).toBe(false);
    expect(BASE.inbox).toBeNull();
    expect(CONTACT_INBOX).toBe("support@customerready.app");
    expect(KK10).toContain(`\`${CONTACT_INBOX}\` is one constant`);
  });

  it("12.9 version A: heading, KK10-N1, the three imported sentences in the spec's order, then KK10-N2", async () => {
    const sentences = founderNoteSentences();
    expect(sentences).toEqual([COPY.FOUNDER_INTRO, FOUNDER_STATEMENT, "We will not make up a fact about your business.", OFFER_EXPORT_SITE]);
    // Imported, never retyped: K3-H2 as a statement, K3-N4's first sentence, OFFER_EXPORT_SITE by name.
    expect(FOUNDER_STATEMENT).toBe("You see your finished website before you pay for it.");
    expect(KK10).toContain(`K3-H2's sentence "${FOUNDER_STATEMENT}" as a statement`);
    expect(sentences[2]).toBe(firstSentence(WILL_NOT_AFTER_DOMAIN[0]));
    expect(KK10).toContain("K3-N4's first sentence, and `OFFER_EXPORT_SITE`");
    // The spec's version A, in order, with the offer constant where its name stands.
    expect(SPEC).toContain(`${sentences.slice(0, 3).join(" ")} [OFFER_EXPORT_SITE] ${COPY.FOUNDER_SIGNATURE}`);
    for (const html of [await landing(), await landing("1")]) {
      expect(html).toContain(
        `<section class="np-section" id="about"><div class="np-container"><div class="about-card"><h2 class="about-title">${COPY.FOUNDER_HEADING}</h2><p class="about-note">${sentences.join(" ")}</p><p class="about-sign">${COPY.FOUNDER_SIGNATURE}</p></div></div></section>`,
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
    expect(filed).toContain(
      `<p class="np-footer-line">${COPY.FOOTER_SERVICE_LINE}</p><div class="np-footer-contact"><p class="np-footer-entity">${COPY.FOOTER_DBA_LINE}</p></div>`,
    );
    expect(kk10Violations(filed, { ...BASE, dbaFiled: true })).toEqual([]);
  });

  it("KK10-C1: with the flag off the address is in no served HTML, on any branch; on, it is the footer's and K3-Q8's long answer rides with it", async () => {
    for (const html of [await landing(), await landing("1")]) {
      expect(html).not.toContain(CONTACT_INBOX);
      expect(kk10Violations(html, BASE)).toEqual([]);
    }
    for (const branch of [{}, { dbaFiled: true }, { ...ALL_ON, inbox: null }]) {
      for (const sent of [false, true]) {
        const state = { ...BASE, ...branch, sent };
        expect(kk10Violations(view(state), state), JSON.stringify(branch)).toEqual([]);
      }
    }
    const on = view({ inbox: CONTACT_INBOX });
    expect(on.split(CONTACT_INBOX).length - 1).toBe(2); // the href and the text, once, in the footer
    expect(kk10Violations(on, { ...BASE, inbox: CONTACT_INBOX })).toEqual([]);
  });

  it("the address is one constant: no other file in src/ or docs/legal/ spells it", () => {
    const legal = ["docs/legal/privacy.md", "docs/legal/terms.md"].filter((f) =>
      readFileSync(join(process.cwd(), f), "utf8").includes(CONTACT_INBOX),
    );
    expect(legal).toEqual([]);
    expect(filesContaining(CONTACT_INBOX).map((f) => f.slice(process.cwd().length + 1))).toEqual([
      "src/app/control/_components/launch-flags.ts",
    ]);
  });

  it("the checks bite: a planted address, an early d/b/a, a lone brand line, E1 beside E2 and the retired line are each caught", () => {
    const base = view();
    const footerLine = `<p class="np-footer-line">${COPY.FOOTER_ENTITY_LINE}</p>`;
    expect(base).toContain(footerLine);
    const planted = base.replace(footerLine, `${footerLine}<p class="np-footer-inbox"><a href="mailto:${CONTACT_INBOX}">${CONTACT_INBOX}</a></p>`);
    expect(kk10Violations(planted, BASE)).toEqual(["an address renders while the inbox is off"]);
    const early = base.replace(footerLine, `${footerLine}<p class="np-footer-entity">${COPY.FOOTER_DBA_LINE}</p>`);
    expect(kk10Violations(early, BASE)).toEqual(["2 footer lines carry the suffix", "doing business as renders before the filing is recorded"]);
    const lone = base.replace(footerLine, `<p class="np-footer-line">${COPY.FOOTER_SERVICE_LINE}</p>`);
    expect(kk10Violations(lone, BASE)).toEqual(["0 footer lines carry the suffix", "the brand line renders without E2"]);
    const both = view({ dbaFiled: true }).replace(
      `<p class="np-footer-line">${COPY.FOOTER_SERVICE_LINE}</p>`,
      `<p class="np-footer-line">${COPY.FOOTER_ENTITY_LINE}</p>`,
    );
    expect(kk10Violations(both, { ...BASE, dbaFiled: true })).toEqual(["2 footer lines carry the suffix", "E1 renders beside E2"]);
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
    expect(LL1.length).toBeGreaterThan(3000);
    for (const line of V5_LINES) expect(PINNED_LL1, line).toContain(line);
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

  it("the flags: both lead flags false, LEADS_REACH_OWNER derived and never set by hand, the page reads all four", () => {
    expect(LEAD_CAPTURE_LIVE).toBe(false);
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
    for (const html of [text(await landing()), text(await landing("1"))]) {
      for (const line of V5_NOW) expect(html, line).toContain(line);
      for (const line of [...V5_GATED, ...V5_LEADS]) expect(html, line).not.toContain(line);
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

  it("under LEADS_REACH_OWNER: V5-H1 in K3-H2's place with the founder note on K3-H2, P6 and P7 in 14.4, D1 in what you get, W5 with P7; P8, P9 and Q2 only with the count", () => {
    const on = text(view({ leadsReachOwner: true, leadCountLive: false, leadCaptureLive: true }));
    expect(on).toContain(`<h1 class="np-display">${COPY.HERO_HEADLINE_LEADS}</h1>`);
    expect(on).not.toContain(`<h1 class="np-display">${HERO_HEADLINE}</h1>`);
    expect(on).toContain(COPY.asStatement(HERO_HEADLINE));
    expect(on).toContain(`<li><svg class="ico ico-form"`);
    expect(on).toContain(`<p>${COPY.PHONE_QUOTE_FORM}</p>`);
    expect(on).toContain(`<p class="get-lead">${COPY.GET_QUOTE_FORM}</p>`);
    expect(on).toContain(`<h3 class="np-h3">${COPY.STEP_LIVE_TITLE}</h3><p class="how-body">${COPY.REQUESTS_TO_EMAIL}</p>`);
    expect(on).not.toContain(STEP_AFTER.title);
    for (const line of [COPY.REQUESTS_WEEKLY, COPY.REQUESTS_NOT_CALLS, COPY.FAQ_CALLS_COUNT]) expect(on, line).not.toContain(line);
    const counted = text(view({ leadsReachOwner: true, leadCountLive: true, leadCaptureLive: true }));
    expect(counted).toContain(`<p>${COPY.REQUESTS_WEEKLY} ${COPY.REQUESTS_NOT_CALLS}</p>`);
    expect(counted).toContain(`<div class="faq-a"><p>${FAQ_CALLS.a}</p><p>${COPY.FAQ_CALLS_COUNT}</p></div>`);
  });

  it("V5-N1 only under LEAD_CAPTURE_LIVE, after K3-N7", () => {
    expect(text(view())).not.toContain(COPY.WILL_NOT_SELL_REQUESTS);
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
    const phone = off.slice(off.indexOf('id="on-a-phone"'), off.indexOf('id="how-it-works"'));
    for (const line of [GET_PHONE_IF_ANY, COPY.PHONE_CALL_FOLLOWS_IF_ANY, COPY.PHONE_TEXT]) expect(phone, line).toContain(line);
  });

  it("V5-W4 is its own constant, never sliced from the account's FACTS_HELD_LINE", () => {
    expect(FACTS_HELD_LINE).toContain(COPY.STEP_CHECK_HELD);
    const copy = readFileSync(join(process.cwd(), "src/app/control/_components/landing-copy.ts"), "utf8");
    expect(copy).toContain(`export const STEP_CHECK_HELD = "${COPY.STEP_CHECK_HELD}";`);
    for (const file of ["_components/landing.tsx", "_components/landing-copy.ts"]) {
      expect(readFileSync(join(process.cwd(), "src/app/control", file), "utf8"), file).not.toContain("FACTS_HELD_LINE");
    }
  });

  it("DISCLOSURE_GBP renders wherever a price is stated, the hero, the proof strip and under the ladder, and not in the footer", async () => {
    for (const html of [await landing(), await landing("1")]) {
      expect(html.split(DISCLOSURE_GBP)).toHaveLength(4);
      expect(html).toContain(`<p class="np-disclosure hero-disclosure">${DISCLOSURE_GBP}</p>`);
      expect(html).toContain(`<p class="np-disclosure stats-disclosure">${DISCLOSURE_GBP}</p>`);
      const ladder = html.slice(html.indexOf('<div class="tier-ladder">'), html.indexOf('id="will-not"'));
      expect(ladder).toContain(`<p class="np-disclosure">${DISCLOSURE_GBP}</p>`);
      expect(html.slice(html.indexOf('<footer class="np-footer">'))).not.toContain(DISCLOSURE_GBP);
    }
  });

  it("the motif and the wireframe: no live call control, and the rings never move", async () => {
    for (const html of [await landing(), await landing("1"), view(ALL_ON)]) expect(html).not.toMatch(/href="(tel|sms):/);
    const animated = [...LANDING_CSS.matchAll(/([^{}]+)\{[^{}]*animation[^{}]*\}/g)].map((m) => m[1] as string);
    expect(animated.length).toBeGreaterThan(0);
    for (const selector of animated) expect(selector).not.toMatch(/hv-rings|get-started|hv-pill|hv-dot/);
  });
});
