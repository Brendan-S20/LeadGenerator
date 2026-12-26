import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { referenceDoc, withReference } from "@/test/reference-docs";
import { BusinessFacts, ProofFeed, SitePage, SitePlan } from "@/lib/schemas/site";
import type { StockImage } from "@/lib/photos/stock";
import { ownerMediaPath, type OwnerPhotoMap, type OwnerPhotoRender } from "@/lib/photos/owner";
import type { SlotKind } from "@/lib/photos/slots";
import { THEME_IDS, theme } from "@/lib/design/themes";
import { FONT_FILES } from "@/lib/design/fonts/manifest";
import {
  DISCLOSURE_GBP,
  defaultControlUrl,
  EXPORT_PROFILE,
  DOMAIN_IF_WE_REGISTER,
  EXPORT_SITE,
  EXPORT_SITE_NO_DOMAIN,
  OFFER_EXPORT_SITE,
  PREVIEW_BANNER_LINE,
  PRIVATE_LINK_ONLY,
  PURCHASE_INCLUDES_DOMAIN_FLOW,
  formatHours,
  headingIsSerif,
  hoursInWeekOrder,
  jsonForScript,
  renderSite,
  SAMPLE_REVIEWS_LEAD,
  SAMPLE_REVIEWS_TEXT,
  wrappedLines,
  openingHoursSpecification,
} from "./html";

/**
 * Provenance discipline in the template.
 *
 * The data layer learned to declare where a review came from (INV-22), and the
 * template was re-creating the exact mislabel that work had just removed: it
 * printed "87 Google reviews" over an aggregate the feed declared invented.
 * These tests hold the two surfaces that name a review source, the hero proof
 * plate and the reviews summary line, to what the feed actually claims.
 *
 * The negative assertions are the load bearing ones. A bare "87 reviews" is
 * still a measurement claim about a real business that nobody measured, so the
 * test checks for the count as well as for the word Google.
 */

const facts = BusinessFacts.parse({
  tenantId: "11111111-1111-4111-8111-111111111111",
  legalName: "Vandenberg Roofing LLC",
  displayName: "Vandenberg Roofing",
  phone: "(313) 884-0142",
  city: "Grosse Pointe Woods",
  region: "MI",
  yearFounded: 1998,
  jobsCompleted: 1412,
  licenses: [{ kind: "Michigan Residential Builder", number: "2102214887" }],
  services: [{ name: "Roof replacement" }],
});

const plan = SitePlan.parse({
  tone: "plainspoken",
  theme: "ironwood",
  pack: "trades_replacement",
  pages: [
    {
      path: "/",
      title: "Roofing in Grosse Pointe Woods",
      navLabel: "Home",
      purpose: "Home",
      sections: ["hero", "reviews"],
    },
  ],
});

const pages = [
  SitePage.parse({
    path: "/",
    title: "Roofing in Grosse Pointe Woods",
    metaDescription:
      "Roof replacement and repair in Grosse Pointe Woods, Michigan, from a family run crew working since 1998.",
    sections: [
      { kind: "hero", heading: "Roofing on the east side" },
      { kind: "reviews", heading: "What neighbors say" },
    ],
  }),
];

const body = {
  author: "Dale R.",
  town: "St. Clair Shores",
  jobType: "Roof replacement",
  rating: 5,
  date: "June 2026",
  body: "Pete came out the same week and showed me photos of the deck before anything came off.",
};

const feed = (extra: Record<string, unknown>) => ProofFeed.parse(extra);

const render = (proof: ProofFeed) =>
  renderSite({
    facts,
    plan,
    pages,
    activePath: "/",
    siteUrl: "https://example.test",
    proof,
  });

describe("review attribution follows the feed's declared provenance", () => {
  it("attributes an invented aggregate to nobody, and prints no count", () => {
    const html = render(
      feed({
        averageRating: 4.7,
        reviewCount: 87,
        aggregateProvenance: "invented_composite",
        reviews: [{ provenance: "invented_composite", ...body }],
      }),
    );
    expect(html).not.toContain("Google");
    // The count itself is gone, not just the word Google. The licence number
    // happens to end in 87, so the assertion is on the count in context.
    expect(html).not.toContain("87 reviews");
    expect(html).not.toContain("87 Google");
    expect(html).not.toContain("4.7");
    expect(html).not.toContain('<p class="rev-summary">');
    expect(html).not.toContain("Read them on Google");
    // The review bodies still render. Suppressing the aggregate is about the
    // measurement claim, not about the section.
    expect(html).toContain("St. Clair Shores");
  });

  it("closes the plate up to two cells rather than promoting a repeat into the slot", () => {
    const html = render(
      feed({
        averageRating: 4.7,
        reviewCount: 87,
        aggregateProvenance: "invented_composite",
        reviews: [{ provenance: "invented_composite", ...body }],
      }),
    );
    // The confirmed jobs figure is the obvious filler and is deliberately not
    // used: the trust bar one screen below already carries it, and the same
    // number twice under two labels reads as a template stutter.
    expect(html.match(/class="ps-item"/g)).toHaveLength(2);
    expect(html).toContain("Michigan Residential Builder");
    expect(html).toContain("Established");
  });

  it("names Google only when the aggregate is live Business Profile content", () => {
    const html = render(
      feed({
        averageRating: 4.7,
        reviewCount: 87,
        aggregateProvenance: "gbp_live",
        fetchedAt: "2026-09-21T00:00:00Z",
        profileUrl: "https://maps.example/profile",
        reviews: [{ provenance: "gbp_live", fetchedAt: "2026-09-21T00:00:00Z", ...body }],
      }),
    );
    expect(html).toContain("87 Google reviews");
    expect(html).toContain("from 87 Google reviews");
    expect(html).toContain("Read them on Google");
  });

  it("marks an owner supplied aggregate as the owner's claim, not a platform's", () => {
    const html = render(
      feed({
        averageRating: 4.7,
        reviewCount: 87,
        aggregateProvenance: "owner_supplied",
        reviews: [{ provenance: "owner_supplied", ...body }],
      }),
    );
    expect(html).toContain("87 reviews, owner reported");
    expect(html).toContain("as reported by the owner");
    expect(html).not.toContain("Google");
  });

  it("drops the profile link when the reviews on the page are not the profile's", () => {
    // A feed can be live in the aggregate while the page shows generated text.
    // "Read them on Google" under text we wrote sends the reader to check
    // something that is not there.
    const html = render(
      feed({
        averageRating: 4.7,
        reviewCount: 87,
        aggregateProvenance: "gbp_live",
        fetchedAt: "2026-09-21T00:00:00Z",
        profileUrl: "https://maps.example/profile",
        reviews: [{ provenance: "invented_composite", ...body }],
      }),
    );
    expect(html).toContain("87 Google reviews");
    expect(html).not.toContain("Read them on Google");
  });

  it("names no source at all when the feed carries no aggregate", () => {
    const html = render(feed({ reviews: [{ provenance: "invented_composite", ...body }] }));
    expect(html).not.toContain("Google");
    expect(html).not.toContain('<p class="rev-summary">');
  });
});

/**
 * The empty state. 10l, sprint 2026-09-21-c.
 *
 * A real prospect's preview carries no review data at all on day one, which
 * `bare-listing` stands in for. Section.reviews is retired, so the reviews
 * band has nothing of its own to fall back on: it renders only what the feed
 * carries, and this is the "the feed carries nothing" case.
 */
describe("the reviews section with no data in the feed", () => {
  const emptyProof = feed({ reviews: [] });

  it("draws an owner-addressed plate in preview, naming what fills the slot", () => {
    const html = renderSite({
      facts,
      plan,
      pages,
      activePath: "/",
      siteUrl: "https://example.test",
      proof: emptyProof,
      previewBanner: true,
    });
    expect(html).toContain('class="review-empty"');
    expect(html).toContain("Nothing here yet.");
    expect(html).toContain("Connect your Google Business Profile");
    // The section still occupies its slot in the page's IA: the heading the
    // pack chose still renders above the plate.
    expect(html).toContain("What neighbors say");
  });

  it("issue #763: leaves the whole section out when the same page is not a preview", () => {
    for (const proof of [emptyProof, undefined]) {
      const html = renderSite({
        facts,
        plan,
        pages,
        activePath: "/",
        siteUrl: "https://example.test",
        ...(proof ? { proof } : {}),
        previewBanner: false,
      });
      expect(html).not.toContain('<section id="reviews"');
      expect(html).not.toContain("What neighbors say");
      expect(html).not.toContain('href="#reviews"');
      expect(html).not.toContain("Nothing here yet.");
    }
  });

  it("issue #763: draws the section on a published page that has a review", () => {
    const html = render(feed({ reviews: [{ provenance: "owner_supplied", ...body }] }));
    expect(html).toContain('<section id="reviews"');
    expect(html).toContain("What neighbors say");
    expect(html).toContain(body.author);
  });

  it("draws the plate with no proof feed at all, not only an empty one", () => {
    const html = renderSite({
      facts,
      plan,
      pages,
      activePath: "/",
      siteUrl: "https://example.test",
      previewBanner: true,
    });
    expect(html).toContain('class="review-empty"');
  });

  it("issue #43: on a sample, the same plate says it has no reviews, never coming soon, with no star, preview or not", () => {
    for (const previewBanner of [true, false]) {
      const html = renderSite({
        facts: { ...facts, sample: true },
        plan,
        pages,
        activePath: "/",
        siteUrl: "https://example.test",
        proof: emptyProof,
        previewBanner,
      });
      expect(html).toContain('class="review-empty"');
      expect(html).toContain(`<strong>${SAMPLE_REVIEWS_LEAD}</strong> ${SAMPLE_REVIEWS_TEXT}`);
      // Issue #72: no Coming soon on any sample, and no promise of a Google review feed.
      expect(SAMPLE_REVIEWS_LEAD).toBe("Reviews go here.");
      expect(SAMPLE_REVIEWS_TEXT).toBe(
        "This business is made up, so it has no reviews. On a real business's site, its reviews show here, each labeled by where it came from.",
      );
      expect(html).not.toMatch(/coming soon/i);
      expect(html).not.toContain("Nothing here yet.");
      expect(html).not.toContain("★");
      // Issue #43 left the bar off a sample while the tap-to-call line was
      // upcoming; #78 confirmed the line and #196 puts the bar on the demos.
      if (facts.phone) expect(html).toContain('<div class="callbar">');
    }
    // A real preview keeps today's plate and its call bar.
    const real = renderSite({ facts, plan, pages, activePath: "/", siteUrl: "https://example.test", proof: emptyProof, previewBanner: true });
    expect(real).toContain("Nothing here yet.");
    expect(real).not.toContain(SAMPLE_REVIEWS_LEAD);
    if (facts.phone) expect(real).toContain('<div class="callbar">');
  });
});

/**
 * The owner block. `docs/copy-funnel-spec.md` section 1, growth's canonical
 * words, wired up sprint 2026-09-21-e. Home page, preview only: it is the
 * claim path entrance, and it is CustomerReady talking to the owner, not the
 * business talking to a customer, so it has no business on an interior page
 * or on a live site a customer reads.
 */
describe("the owner block, the claim path entrance", () => {
  const twoPagePlan = SitePlan.parse({
    tone: "plainspoken",
    theme: "ironwood",
    pack: "trades_replacement",
    pages: [
      { path: "/", title: "Roofing in Grosse Pointe Woods", navLabel: "Home", purpose: "Home", sections: ["hero"] },
      { path: "/about", title: "About", navLabel: "About", purpose: "About", sections: ["about"] },
    ],
  });
  const twoPages = [
    SitePage.parse({
      path: "/",
      title: "Roofing in Grosse Pointe Woods",
      metaDescription:
        "Roof replacement and repair in Grosse Pointe Woods, Michigan, from a family run crew since 1998.",
      sections: [{ kind: "hero", heading: "Roofing on the east side" }],
    }),
    SitePage.parse({
      path: "/about",
      title: "About Vandenberg Roofing",
      metaDescription: "Vandenberg Roofing has worked the east side of Grosse Pointe Woods since 1998.",
      sections: [{ kind: "about", heading: "Who we are" }],
    }),
  ];

  const renderPage = (
    activePath: string,
    opts: { previewBanner?: boolean; controlUrl?: string } = { previewBanner: true },
  ) =>
    renderSite({
      facts,
      plan: twoPagePlan,
      pages: twoPages,
      activePath,
      siteUrl: "https://vandenberg-roofing.customerready.app",
      ...opts,
    });

  it("renders on the preview home page, with the canonical headline and button", () => {
    const html = renderPage("/");
    expect(html).toContain('class="ownerblock"');
    expect(html).toContain("This is yours the day you say yes.");
    expect(html).toContain(
      "We built this from what is public about Vandenberg Roofing. No one else has this link, and no one here is going to call you to sell you something.",
    );
    expect(html).toContain("Plans start at $149/mo. Month to month. Cancel from your account, no notice period.");
    expect(html).toContain("Claim This Site");
  });

  /**
   * The registrant line, spec section 1's second paragraph, unlocked by
   * ADR-0013 (the customer is the registrant, Brendan in writing
   * 2026-09-23). The retired safe-now fallback claimed less on purpose and
   * must not come back through a "word swap": compliance F2's rule is that a
   * fallback claims less than the gated line, never the same thing in other
   * words. If the registrant decision is ever reversed, this block comes
   * back to growth for a rewrite, and this test is the tripwire.
   */
  it("carries the registrant line, not the retired fallback", () => {
    const html = renderPage("/");
    expect(html).toContain(
      "We do not offer domain registration yet. The site and the writing are yours too, and every photo you send us stays yours.",
    );
    expect(html).not.toContain("The site and its content are yours, and we export them when you ask.");
  });

  /**
   * INV-28 ruling 2026-09-27 (sprint gg) item 8: the owner block is a priced
   * surface, and the tier ladder labels "your own domain" Coming, so the
   * present-tense domain line is retired for the approved conditional, which
   * is the shared constant, never retyped.
   */
  it("says the domain sentence conditionally, from the shared constant, and never the retired present tense", () => {
    const html = renderPage("/");
    expect(DOMAIN_IF_WE_REGISTER).toBe("We do not offer domain registration yet.");
    expect(html).toContain(`<p class="ob-own">${DOMAIN_IF_WE_REGISTER} `);
    expect(html).not.toContain("The domain goes in your name, not ours.");
  });

  /**
   * INV-29 S7, compliance ruling 2026-09-25. A stock photo is neither the
   * customer's nor ours, so the two retired ownership phrases that swept every
   * image on the page into the claim must never come back: the owner block's
   * "everything on it" and EXPORT_SITE's "its content and the domain". The
   * only photo claim is "every photo you send us stays yours", word for word.
   */
  it("carries no retired S7 ownership phrase anywhere on the preview", () => {
    const html = renderPage("/");
    expect(html).not.toContain("everything on it");
    expect(html).not.toContain("its content and the domain");
    expect(html).not.toContain("So does the site");
    expect(EXPORT_SITE).toBe("The site, the writing and the domain are yours. Ask and we export them to you.");
  });

  /**
   * INV-26, on the one surface where only one of the pair fits. Rule 3: the
   * site sentence may run alone, the profile sentence may not, because the
   * seven-day number without the site sentence beside it reads as the whole
   * export policy. Rule 2: no time window is ever attached to the site
   * sentence. Both are compliance assertions, not style.
   */
  it("runs the offer site sentence alone, never EXPORT_PROFILE, and attaches no time window to it", () => {
    const html = renderPage("/");
    // INV-26 amendment, sprint gg: the offer switch, no domain word until a purchase includes the domain flow.
    expect(PURCHASE_INCLUDES_DOMAIN_FLOW).toBe(false);
    expect(OFFER_EXPORT_SITE).toBe(EXPORT_SITE_NO_DOMAIN);
    expect(html).toContain(`<p>${EXPORT_SITE_NO_DOMAIN}</p>`);
    expect(html).not.toContain(EXPORT_SITE);
    expect(html).not.toContain(EXPORT_PROFILE);
    expect(html).not.toContain("7 business days");
    expect(html).not.toContain("business days");
  });

  it("is absent on an interior page of the same preview", () => {
    const html = renderPage("/about");
    expect(html).not.toContain('class="ownerblock"');
    // The page itself still rendered; this is not a blank-page failure.
    expect(html).toContain("Who we are");
  });

  it("is absent when previewBanner is false, the same site a real customer reads", () => {
    const html = renderPage("/", { previewBanner: false });
    expect(html).not.toContain('class="ownerblock"');
  });

  it("is absent when previewBanner is not passed at all", () => {
    const html = renderSite({
      facts,
      plan: twoPagePlan,
      pages: twoPages,
      activePath: "/",
      siteUrl: "https://vandenberg-roofing.customerready.app",
    });
    expect(html).not.toContain('class="ownerblock"');
  });

  it("carries DISCLOSURE_GBP verbatim, not a paraphrase", () => {
    const html = renderPage("/");
    expect(html).toContain(DISCLOSURE_GBP);
  });

  // GG-P1 (docs/03, INV-28, "Status 2026-09-27, the sprint gg copy and wave A
  // reviewed before push"): the banner and DISCLOSURE_GBP's second sentence,
  // each equal to the text quoted in the ruling, read from docs/03 itself.
  const GG_STATUS = (() => {
    const doc = referenceDoc("docs/03-compliance.md").replace(/\s+/g, " ");
    const start = doc.indexOf("**Status 2026-09-27, the sprint gg copy and wave A reviewed before push");
    return doc.slice(start, doc.indexOf("## INV-29:", start));
  })();

  it("GG-P1: DISCLOSURE_GBP keeps its INV-5 first sentence and carries the approved second", () => {
    withReference((e) => e(GG_STATUS.length).toBeGreaterThan(1000));
    const first = "A Google Business Profile is free to create and manage yourself.";
    const second = "This fee is for the site, the writing, and the hosting, not for the profile itself.";
    withReference((e) => e(GG_STATUS).toContain(`Approved second sentence: "${second}"`));
    expect(DISCLOSURE_GBP).toBe(`${first} ${second}`);
    expect(DISCLOSURE_GBP).not.toContain("ongoing work");
  });

  it("GG-P1: the preview banner is the approved line, its second sentence PRIVATE_LINK_ONLY", () => {
    withReference((e) => e(GG_STATUS).toContain(`Approved: "${PREVIEW_BANNER_LINE}"`));
    expect(PREVIEW_BANNER_LINE).toBe("Not public. Only people with the link can see it.");
    expect(PREVIEW_BANNER_LINE.endsWith(` ${PRIVATE_LINK_ONLY}`)).toBe(true);
    for (const path of ["/", "/about"]) {
      const html = renderPage(path);
      expect(html).toContain(`<strong>CustomerReady Preview</strong><span>${PREVIEW_BANNER_LINE}</span>`);
      expect(html).not.toContain("goes live");
      expect(html).not.toContain("Not live yet");
    }
    expect(renderPage("/", { previewBanner: false })).not.toContain("CustomerReady Preview");
  });

  it("links the button to the control host's claim path, not a same-origin path on the tenant host", () => {
    const html = renderPage("/");
    // The renderer runs on the tenant's own preview host, so a relative
    // `/claim/<slug>` would 404 there. The slug is read back out of
    // `siteUrl`'s subdomain, the same place every caller already puts it.
    expect(html).toContain('href="https://customerready.app/claim/vandenberg-roofing"');
    expect(html).not.toContain("app.customerready.app");
  });

  it("the control origin default is the bare domain, env set or unset", () => {
    expect(defaultControlUrl({})).toBe("https://customerready.app");
    expect(defaultControlUrl({ CONTROL_DOMAIN: "" })).toBe("https://customerready.app");
    expect(defaultControlUrl({ CONTROL_DOMAIN: "customerready.app" })).toBe("https://customerready.app");
    expect(defaultControlUrl({ CONTROL_DOMAIN: "Control.Example.Test" })).toBe("https://control.example.test");
  });

  it("honors an explicit controlUrl over the CONTROL_DOMAIN default", () => {
    const html = renderPage("/", { previewBanner: true, controlUrl: "https://app.example.test" });
    expect(html).toContain('href="https://app.example.test/claim/vandenberg-roofing"');
  });

  it("points the something-wrong line at the same claim link, anchored to #report", () => {
    const html = renderPage("/");
    expect(html).toContain('href="https://customerready.app/claim/vandenberg-roofing#report"');
    expect(html).toContain("Something wrong above? Tell us before you claim it.");
  });
});

/**
 * The stock atmosphere band. ADR-0020 decisions 1, 2 and 5; INV-29 bounds 4,
 * 5 and 6. The renderer draws what the pipeline placed, only where a position
 * resolves, and a skipped position leaves the page byte for byte unchanged.
 */
describe("the stock atmosphere band", () => {
  const bandPlan = SitePlan.parse({
    tone: "plainspoken",
    theme: "ironwood",
    pack: "trades_replacement",
    pages: [
      {
        path: "/",
        title: "Roofing in Grosse Pointe Woods",
        navLabel: "Home",
        purpose: "Home",
        sections: ["hero", "trust_bar", "services", "faq", "cta"],
      },
    ],
  });
  const homeWith = (sections: Array<Record<string, unknown>>) =>
    SitePage.parse({
      path: "/",
      title: "Roofing in Grosse Pointe Woods",
      metaDescription:
        "Roof replacement and repair in Grosse Pointe Woods, Michigan, from a family run crew working since 1998.",
      sections,
    });
  const fullHome = homeWith([
    { kind: "hero", heading: "Roofing on the east side" },
    { kind: "trust_bar", heading: "Proof", signals: [{ value: "1,412", label: "Roofs", sourceField: "jobsCompleted" }] },
    { kind: "services", heading: "What we do", items: [{ title: "Roof replacement" }] },
    { kind: "faq", heading: "Questions people ask", items: [{ title: "Do you work in winter?", text: "Yes, weather permitting." }] },
    { kind: "cta", heading: "Roof leaking, or just old?" },
  ]);
  const variants = (base: string) => ({ 640: `${base}-640`, 1280: `${base}-1280`, 1920: `${base}-1920` }) as const;
  const stock: StockImage = {
    source: "stock",
    kind: "atmosphere",
    mediaId: "media-1",
    positionId: "tr-home-faq",
    width: 1920,
    height: 1097,
    alt: "White clouds in a blue sky.",
    variants: { avif: variants("/_media/media-1.avif"), webp: variants("/_media/media-1.webp") },
    credit: { photographerName: "Fixture Photographer", pageUrl: "https://www.pexels.com/photo/fixture-0000000/" },
  };
  const renderHome = (page: SitePage, withStock: boolean, previewBanner = true) =>
    renderSite({
      facts,
      plan: bandPlan,
      pages: [page],
      activePath: "/",
      siteUrl: "https://vandenberg-roofing.customerready.app",
      previewBanner,
      ...(withStock ? { stock: [stock] } : {}),
    });
  const figure = (html: string) => html.match(/<figure class="atmos"[\s\S]*?<\/figure>/)?.[0];

  it("draws the band between faq and cta, lazy, with the three variants in both formats", () => {
    const html = renderHome(fullHome, true);
    const fig = figure(html);
    expect(fig).toBeDefined();
    expect(html.indexOf('id="faq"')).toBeLessThan(html.indexOf('class="atmos"'));
    expect(html.indexOf('class="atmos"')).toBeLessThan(html.indexOf('id="cta"'));
    expect(fig).toContain('loading="lazy"');
    expect(fig).toContain('decoding="async"');
    expect(fig).not.toContain("fetchpriority");
    expect(fig).toContain('width="1920" height="1097"');
    for (const format of ["avif", "webp"]) {
      expect(fig).toContain(
        `/_media/media-1.${format}-640 640w, /_media/media-1.${format}-1280 1280w, /_media/media-1.${format}-1920 1920w`,
      );
    }
    expect(fig).toContain('alt="White clouds in a blue sky."');
  });

  it("carries no visible credit and no words at all (INV-29 bound 6 amendment, 2026-09-26)", () => {
    /* The "Photo by {photographer} on Pexels" line was retired on Brendan's
       written instruction. The band is the photograph and nothing else. */
    for (const withBanner of [true, false]) {
      const html = renderHome(fullHome, true, withBanner);
      const fig = figure(html)!;
      expect(fig).not.toContain("<figcaption");
      expect(fig).not.toContain("<a ");
      expect(fig.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim()).toBe("");
      expect(html).not.toContain("Photo by");
      expect(html).not.toContain("pexels.com");
      expect(html).not.toContain("atmos-credit");
    }
  });

  it("keeps stock out of the structured data and the head", () => {
    const html = renderHome(fullHome, true);
    const ld = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)?.[1] ?? "";
    expect(ld).not.toContain("_media");
    expect(html).not.toContain("og:image");
    const head = html.slice(0, html.indexOf("<body"));
    expect(head).not.toContain("_media/");
  });

  it("changes nothing else on the page: remove the band and its rules and the page is the page without it", () => {
    const withBand = renderHome(fullHome, true);
    const without = renderHome(fullHome, false);
    const stripped = withBand
      .replace(`\n${figure(withBand)!}`, "")
      .replace(/<style>[\s\S]*?<\/style>/, "");
    /* The band's rules ride in the stylesheet, which no longer carries a comment to cut at: compare the rest of the page, and require the rules to be additions. */
    expect(stripped).toBe(without.replace(/<style>[\s\S]*?<\/style>/, ""));
    expect(withBand.match(/<style>([\s\S]*?)<\/style>/)![1]!.length).toBeGreaterThan(without.match(/<style>([\s\S]*?)<\/style>/)![1]!.length);
  });

  it("renders nothing, byte for byte, when a neighbour is missing", () => {
    const cut = homeWith([
      { kind: "hero", heading: "Roofing on the east side" },
      { kind: "trust_bar", heading: "Proof", signals: [{ value: "1,412", label: "Roofs", sourceField: "jobsCompleted" }] },
      { kind: "services", heading: "What we do", items: [{ title: "Roof replacement" }] },
      { kind: "faq", heading: "Questions people ask" },
    ]);
    expect(renderHome(cut, true)).toBe(renderHome(cut, false));
  });

  it("renders nothing, byte for byte, when a neighbour carries a claim", () => {
    const claimed = homeWith([
      { kind: "hero", heading: "Roofing on the east side" },
      { kind: "trust_bar", heading: "Proof", signals: [{ value: "1,412", label: "Roofs", sourceField: "jobsCompleted" }] },
      { kind: "services", heading: "What we do", items: [{ title: "Roof replacement" }] },
      { kind: "faq", heading: "Questions people ask" },
      { kind: "cta", heading: "Call for a roof in Grosse Pointe Woods" },
    ]);
    expect(renderHome(claimed, true)).toBe(renderHome(claimed, false));
  });

  it("refuses to draw a third-party image URL", () => {
    const planted = {
      ...stock,
      variants: { ...stock.variants, webp: { ...stock.variants.webp, 640: "https://images.pexels.com/photos/1/a.jpeg" } },
    };
    const html = renderSite({
      facts,
      plan: bandPlan,
      pages: [fullHome],
      activePath: "/",
      siteUrl: "https://vandenberg-roofing.customerready.app",
      stock: [planted],
    });
    expect(html).not.toContain("images.pexels.com");
    expect(html).not.toContain('class="atmos"');
  });
});

/**
 * Cross-page consistency, from the Vandenberg styling audit of 2026-09-25.
 * The call bar and the close are the same component on every page, so they
 * must not change behavior or shape depending on which page they land on.
 */
describe("cross-page consistency", () => {
  const multiPlan = SitePlan.parse({
    tone: "plainspoken",
    theme: "foundry",
    pack: "trades_replacement",
    pages: [
      { path: "/", title: "Home", navLabel: "Home", purpose: "Home", sections: ["hero", "pricing", "cta"] },
      { path: "/about", title: "About", navLabel: "About", purpose: "About", sections: ["hero", "about", "cta"] },
    ],
  });
  const multiPages = [
    SitePage.parse({
      path: "/",
      title: "Home",
      metaDescription: "Roof replacement and repair in Grosse Pointe Woods, Michigan, from a family run crew.",
      sections: [
        { kind: "hero", heading: "Roofing on the east side" },
        { kind: "pricing", heading: "What a roof costs", prices: [{ label: "Roof repair", low: 600, high: 2400 }] },
        { kind: "cta", heading: "Get a number" },
      ],
    }),
    SitePage.parse({
      path: "/about",
      title: "About",
      metaDescription: "A small roofing company in Grosse Pointe Woods, Michigan, working the east side since 1998.",
      sections: [
        { kind: "hero", heading: "A small company" },
        { kind: "about", heading: "Who we are" },
        { kind: "cta", heading: "Talk to the owner" },
      ],
    }),
  ];
  const at = (activePath: string) =>
    renderSite({ facts, plan: multiPlan, pages: multiPages, activePath, siteUrl: "https://example.test" });

  it("points the call bar's section link at the page that carries the section", () => {
    expect(at("/")).toContain('<a href="#pricing">Prices</a>');
    /* The about page has no pricing band; a bare #pricing there went nowhere. */
    expect(at("/about")).toContain('<a href="/#pricing">Prices</a>');
    expect(at("/about")).not.toContain('href="#pricing"');
  });

  it("never tints the closing band, whatever its parity", () => {
    /* The close is the second band on both pages here, and on the other parity
       on real pages; either way it is accent, never `alt`, so foundry's lifted
       plate corners cannot land on it on some pages and not others. */
    for (const path of ["/", "/about"]) {
      const html = at(path);
      // " side" when the close also carries the quote form beside its heading (ADR-0028).
      expect(html).toMatch(/class="band k-cta final( side)?"/);
      expect(html).not.toMatch(/class="band k-cta alt/);
    }
  });

  it("keeps the hero on the page's one left edge", () => {
    /* The hero is a flex column; without this its wrap shrinks to the headline
       and its left edge moves page to page. */
    expect(at("/")).toContain(".hero>.wrap{width:100%}");
  });
});

/**
 * Owner photos in owner slots. ADR-0019 decisions 5 and 7; the slice B
 * contract. The renderer draws what the promote hands it, in the positions the
 * fixed per-pack map names, and draws today's plate everywhere else. Without a
 * photo map, and on any page no photo reaches, the page is byte for byte what
 * it was before owner photos existed.
 */
describe("owner photos in owner slots", () => {
  const photoPlan = SitePlan.parse({
    tone: "plainspoken",
    theme: "ironwood",
    pack: "trades_replacement",
    pages: [
      { path: "/", title: "Home", navLabel: "Home", purpose: "Home", sections: ["hero", "gallery", "team", "cta"] },
      { path: "/about", title: "About", navLabel: "About", purpose: "About", sections: ["hero", "team", "cta"] },
      { path: "/contact", title: "Contact", navLabel: "Contact", purpose: "Contact", sections: ["hero", "contact"] },
    ],
  });
  const photoPages = [
    SitePage.parse({
      path: "/",
      title: "Home",
      metaDescription: "Roof replacement and repair in Grosse Pointe Woods, Michigan, from a family run crew.",
      sections: [
        { kind: "hero", heading: "Roofing on the east side", imageSlot: "hero-house" },
        {
          kind: "gallery",
          heading: "Recent jobs",
          gallery: [
            { caption: "Full tear off, cedar to architectural", town: "Grosse Pointe Park", date: "June 2026" },
            { caption: "Storm damage, two slopes replaced", town: "St. Clair Shores", date: "May 2026" },
          ],
        },
        { kind: "team", heading: "Who shows up", people: [{ name: "Pete Vandenberg", role: "Owner" }] },
        { kind: "cta", heading: "Get a number" },
      ],
    }),
    SitePage.parse({
      path: "/about",
      title: "About",
      metaDescription: "A small roofing company in Grosse Pointe Woods, Michigan, working the east side since 1998.",
      sections: [
        { kind: "hero", heading: "A small company" },
        { kind: "team", heading: "Who shows up", people: [{ name: "Pete Vandenberg", role: "Owner" }] },
        { kind: "cta", heading: "Talk to the owner" },
      ],
    }),
    SitePage.parse({
      path: "/contact",
      title: "Contact",
      metaDescription: "Call Vandenberg Roofing in Grosse Pointe Woods, Michigan, or stop by the shop on Mack Avenue.",
      sections: [
        { kind: "hero", heading: "Call us" },
        { kind: "contact", heading: "Where we are" },
      ],
    }),
  ];

  const id = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
  const photo = (slot: SlotKind, n: number, widths: readonly (640 | 1280 | 1920)[] = [640, 1280, 1920]): OwnerPhotoRender => ({
    mediaId: id(n),
    slot,
    variants: {
      avif: Object.fromEntries(widths.map((w) => [w, ownerMediaPath(id(n), w, "avif")])),
      webp: Object.fromEntries(widths.map((w) => [w, ownerMediaPath(id(n), w, "webp")])),
    },
    width: 2400,
    height: 1600,
    alt: `Vandenberg Roofing ${slot.replace("_", " ")}`,
  });
  const full: OwnerPhotoMap = {
    hero: photo("hero", 1),
    job_before: photo("job_before", 2),
    job_after: photo("job_after", 3),
    crew: photo("crew", 4),
    interior: photo("interior", 5, [640, 1280]),
  };
  /* Both jobs are on the confirmed record, so both reach a card (INV-9: a job
     the record does not carry is never drawn). */
  const photoFacts = BusinessFacts.parse({
    ...facts,
    gallery: [
      { caption: "Full tear off, cedar to architectural", town: "Grosse Pointe Park", date: "June 2026" },
      { caption: "Storm damage, two slopes replaced", town: "St. Clair Shores", date: "May 2026" },
    ],
  });
  const at = (activePath: string, ownerPhotos?: OwnerPhotoMap, previewBanner = true) =>
    renderSite({
      facts: photoFacts,
      plan: photoPlan,
      pages: photoPages,
      activePath,
      siteUrl: "https://vandenberg-roofing.customerready.app",
      previewBanner,
      ...(ownerPhotos ? { ownerPhotos } : {}),
    });
  const imgs = (html: string) => html.match(/<img [^>]*>/g) ?? [];

  it("is byte identical with no map, an empty map, or only kinds with no position", () => {
    for (const path of ["/", "/about", "/contact"]) {
      const without = at(path);
      expect(at(path, {})).toBe(without);
      expect(at(path, { person: photo("person", 6), product: photo("product", 7) })).toBe(without);
    }
  });

  it("is byte identical when every photo is refused: off-origin path, empty alt, wrong key", () => {
    const offOrigin = { ...photo("hero", 1), variants: { ...photo("hero", 1).variants, webp: { 640: "https://cdn.example/a.webp" } } };
    const refused: OwnerPhotoMap = {
      hero: offOrigin,
      crew: { ...photo("crew", 4), alt: "  " },
      interior: photo("crew", 5),
    };
    for (const path of ["/", "/about", "/contact"]) expect(at(path, refused)).toBe(at(path));
  });

  it("changes nothing else on a page: remove the photo markup and rules and the page is the plate page", () => {
    /* Only the gallery pair, so the diff is one figure and one rule block. */
    const pairOnly: OwnerPhotoMap = { job_before: full.job_before, job_after: full.job_after };
    const html = at("/", pairOnly);
    const without = at("/");
    /* Without the pair: the one waiting plate, and every job as a card. With
       it: the pair in the plate's place, and the first job's card gone with
       the caption the pair may not show. Put both back and it is the page. */
    const waiting = without.match(/<figure class="job waiting">[\s\S]*?<\/figure>/)![0];
    const firstCard = without.match(/<li class="jobcard">[\s\S]*?<\/li>/)![0];
    const stripped = html
      .replace(/<figure class="job filled">[\s\S]*?<\/figure>/, waiting)
      .replace('<ul class="jobs">', `<ul class="jobs">${firstCard}`)
      .replace(/<style>[\s\S]*?<\/style>/, "");
    expect(stripped).toBe(without.replace(/<style>[\s\S]*?<\/style>/, ""));
    expect(html.match(/<style>([\s\S]*?)<\/style>/)![1]!.length).toBeGreaterThan(without.match(/<style>([\s\S]*?)<\/style>/)![1]!.length);
  });

  it("fills the hero with a picture, AVIF before WebP, eager and high priority, alt verbatim, no plate on it", () => {
    const html = at("/", full);
    const hero = html.match(/<div class="visual photo">[\s\S]*?<\/div>/)?.[0] ?? "";
    expect(hero).toContain("<picture>");
    expect(hero.indexOf('type="image/avif"')).toBeLessThan(hero.indexOf('type="image/webp"'));
    expect(hero).toContain(
      `/_media/${id(1)}/640.avif 640w, /_media/${id(1)}/1280.avif 1280w, /_media/${id(1)}/1920.avif 1920w`,
    );
    expect(hero).toContain(`src="/_media/${id(1)}/1280.webp"`);
    expect(hero).toContain('width="2400" height="1600"');
    expect(hero).toContain('alt="Vandenberg Roofing hero"');
    expect(hero).toContain('loading="eager" fetchpriority="high"');
    expect(hero).not.toContain("visual-note");
    expect(hero).not.toContain("visual-mark");
  });

  it("draws every photo but the hero lazy, and only the hero with fetchpriority", () => {
    const html = at("/", full);
    const list = imgs(html);
    /* The hero photo, the pair, and the crew in the team band. */
    expect(list).toHaveLength(4);
    expect(list.filter((i) => i.includes('fetchpriority="high"'))).toHaveLength(1);
    expect(list.filter((i) => i.includes('loading="lazy"'))).toHaveLength(3);
  });

  it("fills the first gallery frame with the pair and drops that frame's caption, town and date", () => {
    const html = at("/", full);
    const filled = html.match(/<figure class="job filled">[\s\S]*?<\/figure>/)?.[0] ?? "";
    expect(filled).toContain('alt="Vandenberg Roofing job before"');
    expect(filled).toContain('alt="Vandenberg Roofing job after"');
    expect(filled).not.toContain("<figcaption");
    expect(html).not.toContain("Full tear off, cedar to architectural");
    expect(html).not.toContain("Grosse Pointe Park");
    /* The other job stays, as a text card; with the pair drawn there is no
       empty frame left to wait, so no plate and no note. */
    expect(html).toContain("Storm damage, two slopes replaced");
    expect(html).not.toContain('class="job waiting"');
    expect(html).not.toContain("waiting on your photos");
  });

  it("never renders half a pair", () => {
    for (const half of [{ job_before: full.job_before }, { job_after: full.job_after }] as OwnerPhotoMap[]) {
      expect(at("/", half)).toBe(at("/"));
    }
  });

  it("renders each photo once per page: the crew photo is the team photo where the hero did not take it", () => {
    const crewOnly: OwnerPhotoMap = { crew: full.crew };
    /* Home: the pack's hero asks for the crew, so the crew fills the hero and not the team band too. */
    const home = at("/", crewOnly);
    expect(imgs(home)).toHaveLength(1);
    expect(home).toContain('<div class="visual photo">');
    expect(home).not.toContain('<figure class="ownershot crewshot">');
    /* About has no hero panel, so the same photo is the team photo there, lazy. */
    const about = at("/about", crewOnly);
    expect(about).toContain('<figure class="ownershot crewshot">');
    expect(imgs(about)).toHaveLength(1);
    expect(imgs(about)[0]).toContain('loading="lazy"');
    /* With a hero photo, the crew moves down to the team band on the home page. */
    expect(at("/", full)).toContain('<figure class="ownershot crewshot">');
  });

  it("puts the place photo beside the address, with only the widths the approval made", () => {
    const html = at("/contact", full);
    const place = html.match(/<figure class="ownershot placeshot">[\s\S]*?<\/figure>/)?.[0] ?? "";
    expect(place).toContain(`/_media/${id(5)}/640.webp 640w, /_media/${id(5)}/1280.webp 1280w"`);
    expect(place).not.toContain("1920");
    expect(place).toContain('loading="lazy"');
  });

  it("carries no credit line, and nothing reaches the head or the structured data", () => {
    for (const path of ["/", "/about", "/contact"]) {
      const html = at(path, full);
      expect(html).not.toContain("Photo by");
      expect(html).not.toContain("atmos-credit");
      const head = html.slice(0, html.indexOf("<body"));
      expect(head).not.toContain("_media/");
      expect(html).not.toContain("og:image");
    }
  });

  it("draws the same photos on a published render, and the owner-addressed note only in preview", () => {
    const live = at("/", full, false);
    expect(imgs(live)).toHaveLength(4);
    expect(live).not.toContain("waiting on your photos");
  });
});

/**
 * Brendan's audit rulings of 2026-09-26, the designer's share: items 10, 11,
 * 12, 14 and 15. docs/05 records each one. Screenshot proof is in
 * out/screenshots/sprint-u/; these pin the markup and the rules so the next
 * audit cannot undo a ruling by accident.
 */
describe("the 2026-09-26 audit rulings", () => {
  const withMethod = BusinessFacts.parse({
    ...facts,
    street: "19340 Mack Ave",
    postalCode: "48236",
    methodology: {
      name: "The Deck Check",
      promise: "You see photos of what is under your shingles before anything comes off.",
      steps: [{ title: "We come look" }, { title: "You see the photos" }, { title: "You get a price" }],
    },
    hours: { mon: "7:00-17:00", fri: "07:30-16:30", sat: "by appointment", sun: "closed" },
  });
  const onePage = (theme: string, sections: Array<Record<string, unknown>>, f = withMethod, proof?: ProofFeed) =>
    renderSite({
      facts: f,
      plan: SitePlan.parse({
        tone: "plainspoken",
        theme,
        pack: "trades_replacement",
        pages: [{ path: "/", title: "Home", navLabel: "Home", purpose: "Home", sections: sections.map((s) => s.kind) }],
      }),
      pages: [
        SitePage.parse({
          path: "/",
          title: "Home",
          metaDescription: "Roof replacement and repair in Grosse Pointe Woods, Michigan, from a family run crew.",
          sections,
        }),
      ],
      activePath: "/",
      siteUrl: "https://example.test",
      ...(proof ? { proof } : {}),
    });

  it("item 10: sets the method badge under the band's lead, not above it", () => {
    const html = onePage("foundry", [
      { kind: "hero", heading: "Roofing on the east side" },
      { kind: "process", heading: "How a job goes", body: "We call it the Deck Check.", items: [{ title: "We come look" }] },
    ]);
    const band = html.slice(html.indexOf('id="process"'));
    const lead = band.indexOf('class="band-lead"');
    const badge = band.indexOf('class="methodname"');
    const list = band.indexOf('class="items');
    expect(lead).toBeGreaterThan(0);
    expect(badge).toBeGreaterThan(lead);
    expect(list).toBeGreaterThan(badge);
    /* The badge hands the list the space the lead used to. */
    expect(html).toContain(".methodname+*{margin-top:var(--gap)}");
  });

  it("drops the method badge when the band's heading and lead already say it", () => {
    const { name, promise } = withMethod.methodology!;
    const band = (heading: string, body: string) => {
      const html = onePage("foundry", [
        { kind: "hero", heading: "Roofing on the east side" },
        { kind: "process", heading, body, items: [{ title: "We come look" }] },
      ]);
      return html.slice(html.indexOf('id="process"'));
    };
    expect(band(name, promise!)).not.toContain('class="methodname"');
    /* A lead that says something else keeps the promise on the page. */
    expect(band(name, "Three visits, in order.")).toContain('class="methodname"');
  });

  it("the menu wraps at every width, so no link is off screen or behind a swipe", () => {
    const html = onePage("dispatch", [{ kind: "hero", heading: "Roofing on the east side" }]);
    const css = html.slice(html.indexOf("<style>"), html.indexOf("</style>"));
    expect(css).toMatch(/\bnav\{grid-area:nav;min-width:0;display:flex;flex-wrap:wrap;/);
    expect(css).not.toContain("overflow-x:auto;padding-bottom:2px");
    expect(css).not.toContain("--nav-fade");
    /* No script and no toggle: the header markup is the plain list of links. */
    expect(html).toMatch(/<nav aria-label="Main"><a href="\/" aria-current="page">Home<\/a><\/nav>/);
  });

  it("on a phone the header scrolls away where the call bar follows or where it would cover a field or a jump target", () => {
    const html = onePage("dispatch", [{ kind: "hero", heading: "Roofing on the east side" }]);
    const css = html.slice(html.indexOf("<style>"), html.indexOf("</style>"));
    const phone = css.slice(css.indexOf("@media (max-width:759px){"), css.indexOf('body[data-header="stacked"] .hbar'));
    expect(phone).toContain("body:has(.callbar) header{position:static}");
    expect(phone).toContain(":root:has(.callbar){scroll-padding-top:0}");
    expect(css).toContain("@media (min-width:390px) and (max-width:759px) and (min-height:501px){:root:not(:has(.callbar)){scroll-padding-top:260px}}");
    expect(css).toContain("@media (max-width:389px),(max-width:759px) and (max-height:500px){header{position:static}:root{scroll-padding-top:0}}");
    expect(css).toContain("body:has(main :is(input:not([type=hidden]),select,textarea)) header{position:static}");
  });

  it("issue #437: on a short screen the header scrolls away and jumps stop reserving room for it", () => {
    const html = onePage("dispatch", [{ kind: "hero", heading: "Roofing on the east side" }]);
    const css = html.slice(html.indexOf("<style>"), html.indexOf("</style>"));
    const rule = "@media (max-height:360px){header{position:static}:root{scroll-padding-top:0}}";
    expect(css).toContain(rule);
    /* After the sticky header rule it overrides, and :root outranks the later html jump clearance. */
    expect(css.indexOf(rule)).toBeGreaterThan(css.indexOf("position:sticky;top:0;z-index:10}"));
    expect(css).toContain("html{scroll-padding-top:128px}");
    /* Above 360px tall the header stays sticky and the call bar is untouched. */
    expect(css).toContain(".callbar{position:sticky;bottom:0;z-index:12;");
  });

  it("printed after scrolling, the header stays at the top instead of landing over the page's text", () => {
    const html = onePage("dispatch", [{ kind: "hero", heading: "Roofing on the east side" }]);
    const css = html.slice(html.indexOf("<style>"), html.indexOf("</style>"));
    const rule = "@media print{header{position:static}}";
    expect(css).toContain(rule);
    /* After the sticky header rule it overrides. */
    expect(css.indexOf(rule)).toBeGreaterThan(css.indexOf("position:sticky;top:0;z-index:10}"));
    /* On screen the header is still sticky. */
    expect(css).toContain("position:sticky;top:0;z-index:10}");
  });

  it("issue #825: printed, light text keeps the dark band behind it instead of going pale grey on white", () => {
    const html = onePage("dispatch", [{ kind: "hero", heading: "Roofing on the east side" }]);
    const css = html.slice(html.indexOf("<style>"), html.indexOf("</style>"));
    expect(css).toContain("@media print{body *{-webkit-print-color-adjust:exact;print-color-adjust:exact}}");
    /* Ironwood's page ground is dark with light text straight on it, so the ground prints too. */
    expect(onePage("ironwood", [{ kind: "hero", heading: "Roofing on the east side" }])).toContain("@media print{html,body,body *{-webkit-print-color-adjust:exact;");
  });

  it("item 12: prints hours the way a US reader says them, and leaves every other shape as stored", () => {
    const cases: Array<[string, string]> = [
      ["7:00-17:00", "7 am to 5 pm"],
      ["07:00-17:00", "7 am to 5 pm"],
      ["07:30-16:30", "7:30 am to 4:30 pm"],
      ["7:00 - 17:00", "7 am to 5 pm"],
      ["7:00–17:00", "7 am to 5 pm"],
      ["07:00 to 17:00", "7 am to 5 pm"],
      ["8:00-12:00", "8 am to noon"],
      ["12:30-13:15", "12:30 pm to 1:15 pm"],
      ["00:30-06:00", "12:30 am to 6 am"],
      ["18:00-24:00", "6 pm to midnight"],
      ["22:00-02:00", "10 pm to 2 am"],
      ["7:00-12:00, 13:00-17:00", "7 am to noon, 1 pm to 5 pm"],
      ["00:00-24:00", "Open 24 hours"],
      ["00:00-23:59", "Open 24 hours"],
      /* Not rewritten: no minutes is ambiguous, and the rest are words. */
      ["closed", "Closed"],
      ["Closed", "Closed"],
      ["by appointment", "By appointment"],
      ["9-5", "9-5"],
      ["7am-5pm", "7am-5pm"],
      ["25:00-26:00", "25:00-26:00"],
      ["7:75-17:00", "7:75-17:00"],
      ["24:30-01:00", "24:30-01:00"],
      ["7:00-7:00", "7:00-7:00"],
      ["7:00-17:00, call ahead", "7:00-17:00, call ahead"],
      ["  closed ", "Closed"],
    ];
    for (const [stored, shown] of cases) expect(formatHours(stored), stored).toBe(shown);
  });

  it("item 12: renders the formatted hours in the contact table and never touches the stored fact", () => {
    const before = JSON.stringify(withMethod.hours);
    const html = onePage("ironwood", [
      { kind: "hero", heading: "Roofing on the east side" },
      { kind: "contact", heading: "Office" },
    ]);
    expect(html).toContain('<tr><th scope="row">Monday</th><td>7 am to 5 pm</td></tr>');
    expect(html).toContain('<tr><th scope="row">Friday</th><td>7:30 am to 4:30 pm</td></tr>');
    expect(html).toContain('<tr><th scope="row">Saturday</th><td>By appointment</td></tr>');
    expect(html).toContain('<tr><th scope="row">Sunday</th><td>Closed</td></tr>');
    // Issue #478 (J5): the markup carries schema.org's 24 hour times; the page a person reads never does.
    expect(html.replace(/<script type="application\/ld\+json">[\s\S]*?<\/script>/g, "")).not.toContain("17:00");
    expect(html).toContain('{"@type":"OpeningHoursSpecification","dayOfWeek":"Monday","opens":"07:00","closes":"17:00"}');
    expect(html).not.toContain('"dayOfWeek":"Saturday"');
    // A 12 hour range written without am or pm is not read as closing at 5 am.
    const ambiguous = openingHoursSpecification({ mon: "8:00-5:00", tue: "22:00-02:00" });
    expect(ambiguous).toEqual([{ "@type": "OpeningHoursSpecification", dayOfWeek: "Tuesday", opens: "22:00", closes: "02:00" }]);
    expect(JSON.stringify(withMethod.hours)).toBe(before);
  });

  it("issue #485: leaves ambiguous and out of range hours off the markup, keeps the clear ones", () => {
    const spec = (v: string) => openingHoursSpecification({ mon: v });
    // Ambiguous: could be 12 hour afternoon times.
    expect(spec("12:00-5:00")).toEqual([]);
    expect(spec("1:00-5:00")).toEqual([]);
    expect(spec("6:00-12:00")).toEqual([]);
    // All or nothing per day: half a split shift would claim a noon close.
    expect(spec("8:00-12:00, 1:00-5:00")).toEqual([]);
    expect(openingHoursSpecification({ mon: "8:00-12:00, 1:00-5:00", tue: "08:00-12:00, 13:00-17:00" })).toEqual([
      { "@type": "OpeningHoursSpecification", dayOfWeek: "Tuesday", opens: "08:00", closes: "12:00" },
      { "@type": "OpeningHoursSpecification", dayOfWeek: "Tuesday", opens: "13:00", closes: "17:00" },
    ]);
    // Out of range: not a time at all.
    expect(spec("25:00-99:99")).toEqual([]);
    expect(spec("9:00-17:60")).toEqual([]);
    expect(spec("9:00-24:30")).toEqual([]);
    // Clear 24 hour ranges still go in.
    const one = (opens: string, closes: string) => [{ "@type": "OpeningHoursSpecification", dayOfWeek: "Monday", opens, closes }];
    expect(spec("01:00-05:00")).toEqual(one("01:00", "05:00"));
    expect(spec("7:00-12:00")).toEqual(one("07:00", "12:00"));
    expect(spec("13:00-17:00")).toEqual(one("13:00", "17:00"));
    expect(spec("0:00-24:00")).toEqual(one("00:00", "24:00"));
    expect(spec("18:00-01:00")).toEqual(one("18:00", "01:00"));
    expect(spec("12:00-17:00")).toEqual(one("12:00", "17:00"));
    expect(spec("06:00-12:00")).toEqual(one("06:00", "12:00"));
  });

  it("issue #485: the page shows unclear hours as written, never as a wrong 12 hour reading", () => {
    expect(formatHours("12:00-5:00")).toBe("12:00-5:00");
    expect(formatHours("8:00-5:00")).toBe("8:00-5:00");
    expect(formatHours("8:00-12:00, 1:00-5:00")).toBe("8:00-12:00, 1:00-5:00");
    expect(formatHours("7:00-17:00")).toBe("7 am to 5 pm");
    expect(formatHours("06:00-12:00")).toBe("6 am to noon");
    expect(formatHours("22:00-02:00")).toBe("10 pm to 2 am");
  });

  it("lists the contact hours Monday through Sunday even when stored alphabetically, and leaves the fact alone", () => {
    // Postgres jsonb hands object keys back sorted, so this is the shape a
    // fact read from the database arrives in: Friday first, Wednesday last.
    const alphabetical = BusinessFacts.parse({
      ...withMethod,
      hours: {
        fri: "7:00-16:00",
        mon: "7:00-17:00",
        sat: "by appointment",
        sun: "closed",
        thu: "7:00-17:00",
        tue: "7:00-17:00",
        wed: "7:00-17:00",
      },
    });
    const before = JSON.stringify(alphabetical.hours);
    const html = onePage("ironwood", [
      { kind: "hero", heading: "Roofing on the east side" },
      { kind: "contact", heading: "Office" },
    ], alphabetical);
    const table = /<table class="hours"><tbody>(.*?)<\/tbody><\/table>/.exec(html)?.[1] ?? "";
    const rows = [...table.matchAll(/<tr><th scope="row">([^<]+)<\/th><td>([^<]+)<\/td><\/tr>/g)].map((m) => `${m[1]}: ${m[2]}`);
    expect(rows).toEqual([
      "Monday: 7 am to 5 pm",
      "Tuesday: 7 am to 5 pm",
      "Wednesday: 7 am to 5 pm",
      "Thursday: 7 am to 5 pm",
      "Friday: 7 am to 4 pm",
      "Saturday: By appointment",
      "Sunday: Closed",
    ]);
    expect(JSON.stringify(alphabetical.hours)).toBe(before);
    expect(Object.keys(alphabetical.hours ?? {})[0]).toBe("fri");
  });

  it("orders a partial week and keeps an unknown key after Sunday rather than dropping it", () => {
    expect(hoursInWeekOrder({ sun: "closed", holidays: "closed", wed: "9:00-17:00", Mon: "8:00-12:00" }).map(([d]) => d)).toEqual([
      "Mon",
      "wed",
      "sun",
      "holidays",
    ]);
  });

  it("item 14: sets person names in the heading face in the serif themes only", () => {
    const sections = [
      { kind: "hero", heading: "Roofing on the east side" },
      { kind: "team", heading: "Who shows up", people: [{ name: "Pete Vandenberg", role: "Owner" }] },
    ];
    const rule = ".review figcaption strong,.person figcaption strong{font-family:";
    for (const theme of ["heritage", "harbor"]) {
      const html = onePage(theme, sections);
      const t = html.slice(html.indexOf(rule));
      expect(html, theme).toContain(rule);
      expect(t).toMatch(/^[^}]*font-size:var\(--f-h3\)/);
      expect(t).toMatch(/^[^}]*font-family:(Lora|"Source Serif 4")/);
    }
    for (const theme of ["ironwood", "foundry", "dispatch"]) {
      expect(onePage(theme, sections), theme).not.toContain(rule);
    }
  });

  it("item 14: the serif test reads the generic family that closes the stack", () => {
    const f = (heading: string) => headingIsSerif({ font: { heading } } as Parameters<typeof headingIsSerif>[0]);
    expect(f(`Lora, Georgia, serif`)).toBe(true);
    expect(f(`"Source Serif 4", Georgia, serif`)).toBe(true);
    expect(f(`Archivo, -apple-system, Helvetica, Arial, sans-serif`)).toBe(false);
    expect(f(`"IBM Plex Sans Condensed", sans-serif`)).toBe(false);
  });

  it("item 15: marks a chip whose label would stack past two lines, and only that chip", () => {
    const html = onePage(
      "foundry",
      [{ kind: "hero", heading: "Roofing on the east side" }],
      withMethod,
      ProofFeed.parse({ averageRating: 4.7, reviewCount: 87, aggregateProvenance: "owner_supplied", reviews: [] }),
    );
    const cells = html.match(/<span class="ps-item"[^>]*>[\s\S]*?<span class="ps-l">[^<]*<\/span><\/span>/g) ?? [];
    expect(cells).toHaveLength(3);
    const marked = cells.filter((c) => c.includes('data-span="row"'));
    expect(marked).toHaveLength(1);
    expect(marked[0]).toContain("Michigan Residential Builder");
    /* Only the chip theme styles the mark: full row on a phone, after the chips that pair. */
    expect(html).toContain('.ps-item[data-span="row"]{order:1}');
    expect(html).toContain('@media (max-width:759px){.ps-item[data-span="row"]{flex-basis:100%}}');
    expect(onePage("harbor", [{ kind: "hero", heading: "Roofing on the east side" }])).not.toContain('.ps-item[data-span="row"]');
  });

  it("item 15: marks a value too long for one line, and leaves short plates alone", () => {
    const longNumber = BusinessFacts.parse({ ...withMethod, licenses: [{ kind: "Builder", number: "RB-2102214887-A" }] });
    const html = onePage("foundry", [{ kind: "hero", heading: "Roofing on the east side" }], longNumber);
    expect(html).toMatch(/<span class="ps-item" data-span="row"><span class="ps-v">#RB-2102214887-A/);
    const short = BusinessFacts.parse({ ...withMethod, licenses: [{ kind: "Master Electrician", number: "6101" }] });
    expect(onePage("foundry", [{ kind: "hero", heading: "Roofing on the east side" }], short)).not.toMatch(/<span class="ps-item" data-span/);
  });

  it("item 15: counts wrapped lines the way the browser wraps words", () => {
    expect(wrappedLines("Established", 16)).toBe(1);
    expect(wrappedLines("87 reviews, owner reported", 16)).toBe(2);
    expect(wrappedLines("Michigan Residential Builder", 16)).toBe(3);
    expect(wrappedLines("Master Electrician", 16)).toBe(2);
    expect(wrappedLines("Supercalifragilisticexpialidocious", 16)).toBe(3);
    expect(wrappedLines("", 16)).toBe(1);
  });
});

/**
 * INV-30 B4. A rendered page asks no host but its own for anything on load, and
 * its fonts are the vendored files, named by hash under /_fonts/.
 */
describe("INV-30: fonts are self-hosted and nothing loads from Google", () => {
  const themed = (theme: string, preview: boolean) =>
    renderSite({
      facts,
      plan: SitePlan.parse({ ...plan, theme }),
      pages,
      activePath: "/",
      siteUrl: "https://example.test",
      previewBanner: preview,
      proof: ProofFeed.parse({ reviews: [{ provenance: "invented_composite", ...body }] }),
    });
  const pinned = new Set(FONT_FILES.map((f) => f.sha256));

  it.each(THEME_IDS)("%s names neither fonts.googleapis.com nor fonts.gstatic.com anywhere", (id) => {
    for (const preview of [true, false]) {
      const html = themed(id, preview);
      expect(html).not.toContain("fonts.googleapis.com");
      expect(html).not.toContain("fonts.gstatic.com");
      expect(html).not.toMatch(/rel="(preconnect|dns-prefetch|stylesheet)"/);
    }
  });

  it.each(THEME_IDS)("%s @font-face src values are all /_fonts/<hash>.woff2 in the manifest", (id) => {
    const html = themed(id, false);
    const all = html.match(/@font-face\{[^}]*\}/g) ?? [];
    // Metric-matched fallbacks name installed faces and fetch nothing (B7).
    const fallbacks = all.filter((f) => f.includes(`font-family:"${id} fallback `));
    const faces = all.filter((f) => !fallbacks.includes(f));
    expect(faces.length).toBeGreaterThan(0);
    expect(fallbacks.length).toBeGreaterThan(0);
    for (const face of fallbacks) {
      expect(face).not.toMatch(/url\(/i);
      expect(face).toMatch(/src:local\("[^"]+"\)(,local\("[^"]+"\))*;/);
      expect(face).toMatch(/size-adjust:\d+(\.\d+)?%;ascent-override:\d+(\.\d+)?%;descent-override:\d+(\.\d+)?%;line-gap-override:0%/);
    }
    for (const face of faces) {
      expect(face).toContain("font-display:swap");
      const srcs = [...face.matchAll(/url\(([^)]*)\)/g)].map((m) => m[1]!);
      expect(srcs.length).toBe(1);
      const m = /^\/_fonts\/([0-9a-f]{64})\.woff2$/.exec(srcs[0]!);
      expect(m).not.toBeNull();
      expect(pinned.has(m![1]!)).toBe(true);
    }
  });

  it.each(THEME_IDS)("%s asks the heading face for shipped weights in the item meta and the price figures", (id) => {
    // Both rules set text in the heading family. Before sprint ii they asked
    // for 700 and 400, which four themes do not ship, and the browser drew the
    // nearest face. Each now asks for the face it was already drawn in.
    const t = theme(id);
    const shipped = t.font.webfont!.weights;
    const css = themed(id, false);
    const meta = /\.items h3 \.meta\{[^}]*font-weight:(\d+)/.exec(css)!;
    expect(Number(meta[1])).toBe(t.font.headingWeight);
    expect(shipped).toContain(Number(meta[1]));
    const price = /\.prices \.p-range\{[^}]*font-weight:(\d+)/.exec(css)!;
    expect(shipped).toContain(Number(price[1]));
    expect(/\.p-range span\{[^}]*\}/.exec(css)![0]).not.toContain("font-weight");
  });

  it.each(THEME_IDS)("%s carries exactly one preload, a same-origin woff2 font with crossorigin", (id) => {
    const html = themed(id, false);
    const preloads = html.match(/<link rel="preload"[^>]*>/g) ?? [];
    expect(preloads).toHaveLength(1);
    const link = preloads[0]!;
    expect(link).toContain('as="font"');
    expect(link).toContain('type="font/woff2"');
    expect(link).toContain(" crossorigin");
    const href = /href="([^"]*)"/.exec(link)![1]!;
    expect(pinned.has(/^\/_fonts\/([0-9a-f]{64})\.woff2$/.exec(href)![1]!)).toBe(true);
    // The preloaded file is one the page's own @font-face declares.
    expect(html).toContain(`src:url(${href}) format("woff2")`);
  });
});

/**
 * Security finding M1, 2026-09-28. A business name is text the owner typed, and
 * JSON.stringify leaves `</script>` intact, so a name could close the JSON-LD
 * element and inject markup. Every JSON-LD block goes through jsonForScript.
 */
describe("M1: JSON-LD cannot break out of its script element", () => {
  const PROBES = ["Acme</script x><svg onload=alert(1)>", "</script><script>alert(1)</script>"];
  const ldBlocks = (html: string) =>
    [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => m[1]!);

  it.each(PROBES)("renders %s in the name, description and a service with no escape", (probe) => {
    const hostile = BusinessFacts.parse({
      ...facts,
      displayName: probe,
      description: probe,
      services: [{ name: probe, description: probe }],
    });
    const html = renderSite({ facts: hostile, plan, pages, activePath: "/", siteUrl: "https://example.test" });
    const blocks = ldBlocks(html);
    expect(blocks).toHaveLength(1);
    const block = blocks[0]!;
    expect(block.toLowerCase()).not.toContain("</script");
    expect(block).not.toContain("<svg");
    expect(block).not.toMatch(/[<>&\u2028\u2029]/);
    const parsed = JSON.parse(block) as { name: string; makesOffer: Array<{ itemOffered: { name: string; description: string } }> };
    expect(parsed.name).toBe(probe);
    expect(parsed.makesOffer[0]!.itemOffered.name).toBe(probe);
    expect(parsed.makesOffer[0]!.itemOffered.description).toBe(probe);
    // Nowhere else on the page does the probe arrive as markup either.
    expect(html).not.toContain("<svg onload");
    expect(html).not.toContain("<script>alert(1)");
  });

  it("escapes <, >, & and the two line separators, and parses back to the same value", () => {
    const value = { a: "x</script><!-- & \u2028 \u2029 >" };
    const out = jsonForScript(value);
    expect(out).not.toMatch(/[<>&\u2028\u2029]/);
    expect(out).toContain("\\u003c/script\\u003e");
    expect(JSON.parse(out)).toEqual(value);
  });
});
