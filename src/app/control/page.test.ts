import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { TIERS } from "@/lib/providers/billing";
import {
  DISCLOSURE_GBP,
  DOMAIN_IF_WE_REGISTER,
  EXPORT_PROFILE,
  EXPORT_SITE,
  EXPORT_SITE_NO_DOMAIN,
  OFFER_EXPORT_SITE,
  PREVIEW_BANNER_LINE,
  PRIVATE_LINK_ONLY,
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
  tierSummary,
} from "@/app/_lib/billing/copy";
import { AccountStatusLine, stateLine } from "./account/status";
import {
  INTEREST_AFTER_SUBMIT,
  INTEREST_BEFORE_SUBMIT,
  OWN_PANEL_TITLE,
  PROOF_OWNERSHIP_CELL,
  RANKINGS_NOTHING_MOVES,
} from "./_components/landing-copy";
import { REFUSAL_LINES } from "@/app/_lib/photos/copy";
import { LIVE_OWNER_PHOTOS_PER_TENANT } from "@/app/_lib/photos/token";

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
vi.mock("@/app/control/checkout/fake/[sessionId]/actions", () => ({ approveCheckoutAction: async () => undefined }));

const DOC = readFileSync(join(process.cwd(), "docs/03-compliance.md"), "utf8").replace(/\s+/g, " ");
const RULING = DOC.slice(DOC.indexOf("**Ruling 2026-09-27 (sprint gg)"), DOC.indexOf("## INV-29:"));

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
    expect(html).toContain(
      `<dt>What if I cancel?</dt><dd><p>Cancel from your account. No fee, no notice period.</p><p class="qa-exit">${EXPORT_PROFILE}</p><p class="qa-exit">${EXPORT_SITE_NO_DOMAIN}</p></dd>`,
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
  it("renders the approved re-cuts", async () => {
    const answer1 = `${DOMAIN_IF_WE_REGISTER} You can check that at the registrar yourself. If you bring your own, it stays where it is. We never hold it. The site and the writing are yours too, and every photo you send us stays yours.`;
    const step3 = `Like it, pick a plan, and it's yours. ${DOMAIN_IF_WE_REGISTER} Don't like it, close the tab. Nothing happens either way.`;
    approved(answer1);
    approved("It's yours when you say so.");
    approved(step3);
    const html = await landing();
    expect(html).toContain(`<dt>Who owns the domain?</dt><dd>${answer1}</dd>`);
    expect(html).toContain(`<h3 class="np-h3">It's yours when you say so.</h3><p class="np-body">${step3}</p>`);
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
  it("the ladder line is two elements, approved text, rendered once above the cards", async () => {
    approved(LADDER_LINE.ship);
    approved(LADDER_LINE.coming);
    const html = await landing();
    expect(html).toContain(
      `<div class="ladder-line"><p class="np-body ladder-ship">${LADDER_LINE.ship}</p><p class="np-small ladder-coming">${LADDER_LINE.coming}</p></div>`,
    );
    expect(html.split(LADDER_LINE.ship)).toHaveLength(2);
    expect(html.indexOf(LADDER_LINE.coming)).toBeLessThan(html.indexOf('data-tier="foundation"'));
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
  it("the landing hero and panel rows are the approved lines", async () => {
    const headline = "The site is yours, and so is your Google profile. We build the site and host it.";
    approved(headline);
    approved("Stays yours. We never ask to own it.");
    const html = await landing();
    expect(html).toContain(`<h1 class="np-display">${headline}</h1>`);
    expect(html).toContain(`<dt>Domain</dt><dd>${DOMAIN_IF_WE_REGISTER}</dd>`);
    expect(html).toContain("<dt>Google profile</dt><dd>Stays yours. We never ask to own it.</dd>");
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
      // The pair: profile first, then the site sentence, never merged.
      expect(html.indexOf(EXPORT_PROFILE)).toBeLessThan(html.indexOf(EXPORT_SITE_NO_DOMAIN));
    }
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

  it("one footer, with the approved first line and DISCLOSURE_GBP", async () => {
    const html = await landing();
    expect(html.match(/<footer class="np-footer">/g)).toHaveLength(1);
    expect(html).toContain('<p class="np-footer-line">CustomerReady, a product of The North.</p>');
    expect(html).toContain(`<p class="np-footer-disclosure">${DISCLOSURE_GBP}</p>`);
  });

  it("while the privacy, terms and samples flags are off, nothing links to them, the form included", async () => {
    for (const html of [await landing(), await landing("1")]) {
      expect(html).not.toContain('href="/privacy"');
      expect(html).not.toContain('href="/terms"');
      expect(html).not.toContain('href="/samples"');
    }
  });

  it("still no new build promise: the hero button and How it works are the approved words", async () => {
    const html = await landing();
    expect(html).toContain('href="#get-started">See Yours First</a>');
    expect(html).toContain('<h3 class="np-h3">We build it first.</h3>');
    // Every build or send sentence on the page is an approved one that was
    // here before sprint kk; the chrome adds none.
    expect(html.match(/[^.>]*(We build|build your site|send you)[^.<]*/gi)?.map((m) => m.trim())).toEqual([
      "We build the site and host it",
      "We send you a link so you can add photos from your phone",
      "We build it first",
      "We don't change anything on your current site, and the site we build for you stays at a private link",
    ]);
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
