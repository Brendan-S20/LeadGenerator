import { describe, expect, it } from "vitest";
import { BusinessFacts, ProofFeed, SitePage, SitePlan } from "@/lib/schemas/site";
import { DISCLOSURE_GBP, EXPORT_PROFILE, EXPORT_SITE, renderSite } from "./html";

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

  it("renders nothing at all when the same page is not a preview", () => {
    // Instructional copy addressed to the owner has no business on a page a
    // real customer reads. The band still occupies its slot, just with no
    // body, which is the same "nothing to show" state a populated band with
    // no aggregate already renders.
    const html = renderSite({
      facts,
      plan,
      pages,
      activePath: "/",
      siteUrl: "https://example.test",
      proof: emptyProof,
      previewBanner: false,
    });
    expect(html).not.toContain('class="review-empty"');
    expect(html).not.toContain("Nothing here yet.");
    expect(html).toContain("What neighbors say");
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
});

/**
 * The owner block. `docs/copy-funnel-spec.md` section 1, growth's canonical
 * words, wired up sprint 2026-09-21-e. Home page, preview only: it is the
 * claim path entrance, and it is Northlight talking to the owner, not the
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
      siteUrl: "https://vandenberg-roofing.northlight.site",
      ...opts,
    });

  it("renders on the preview home page, with the canonical headline and button", () => {
    const html = renderPage("/");
    expect(html).toContain('class="ownerblock"');
    expect(html).toContain("This is yours the day you say yes.");
    expect(html).toContain(
      "We built this from what is public about Vandenberg Roofing. No one else has this link, and no one here is going to call you.",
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
    expect(html).toContain("The domain goes in your name, not ours. So does the site and everything on it.");
    expect(html).not.toContain("The site and its content are yours, and we export them when you ask.");
  });

  /**
   * INV-26, on the one surface where only one of the pair fits. Rule 3: the
   * site sentence may run alone, the profile sentence may not, because the
   * seven-day number without the site sentence beside it reads as the whole
   * export policy. Rule 2: no time window is ever attached to the site
   * sentence. Both are compliance assertions, not style.
   */
  it("runs EXPORT_SITE alone, never EXPORT_PROFILE, and attaches no time window to it", () => {
    const html = renderPage("/");
    expect(html).toContain(EXPORT_SITE);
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
      siteUrl: "https://vandenberg-roofing.northlight.site",
    });
    expect(html).not.toContain('class="ownerblock"');
  });

  it("carries DISCLOSURE_GBP verbatim, not a paraphrase", () => {
    const html = renderPage("/");
    expect(html).toContain(DISCLOSURE_GBP);
  });

  it("links the button to the control host's claim path, not a same-origin path on the tenant host", () => {
    const html = renderPage("/");
    // The renderer runs on the tenant's own preview host, so a relative
    // `/claim/<slug>` would 404 there. The slug is read back out of
    // `siteUrl`'s subdomain, the same place every caller already puts it.
    expect(html).toContain('href="https://app.northlight.io/claim/vandenberg-roofing"');
  });

  it("honors an explicit controlUrl over the CONTROL_DOMAIN default", () => {
    const html = renderPage("/", { previewBanner: true, controlUrl: "https://app.example.test" });
    expect(html).toContain('href="https://app.example.test/claim/vandenberg-roofing"');
  });

  it("points the something-wrong line at the same claim link, anchored to #report", () => {
    const html = renderPage("/");
    expect(html).toContain('href="https://app.northlight.io/claim/vandenberg-roofing#report"');
    expect(html).toContain("Something wrong above? Tell us before you claim it.");
  });
});
