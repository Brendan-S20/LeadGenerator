import { PACKS } from "@/lib/industry/packs";
import { describe, expect, it } from "vitest";
import { BusinessFacts, SitePage, SitePlan, ProofFeed } from "@/lib/schemas/site";
import { renderSite } from "@/lib/render/html";
import { THEME_IDS } from "@/lib/design/themes";
import { ownerRenderOf } from "@/app/_lib/photos/promote";
import type { OwnerPhotoMap } from "@/lib/photos/owner";
import { addOwnerPair } from "./store";
import { serveWithOwnerGallery, serveWithOwnerGalleryAt, type GalleryServeDeps } from "./serve";
import { galleryWorld } from "./testing";

/**
 * Issue #66: the owner's gallery drawn into a real rendered page as it is
 * served. Growth and Command only; Foundation, a failed read and a page with
 * no gallery band serve the stored bytes unchanged.
 */

const SLUG = "test-roofing";
const FACTS = BusinessFacts.parse({
  tenantId: "00000000-0000-4000-8000-0000000000aa",
  legalName: "Test Roofing LLC",
  displayName: "Test Roofing",
  phone: "(517) 555-0100",
  city: "Okemos",
  services: [{ name: "Roof replacement" }],
  gallery: [{ caption: "Full tear off, cedar to architectural", town: "Haslett", date: "June 2026" }],
});
const PLAN = SitePlan.parse({
  tone: "plainspoken",
  theme: "ironwood",
  pack: "trades_replacement",
  pages: [
    { path: "/", title: "Home", navLabel: "Home", purpose: "Home", sections: ["hero", "gallery", "cta"] },
    { path: "/about", title: "About", navLabel: "About", purpose: "About", sections: ["hero", "cta"] },
  ],
});
const PAGES = [
  SitePage.parse({
    path: "/",
    title: "Home",
    metaDescription: "Roof replacement in Okemos, Michigan, from a family run crew that answers its own phone.",
    sections: [
      { kind: "hero", heading: "Roofing in Okemos" },
      { kind: "gallery", heading: "Recent jobs", gallery: [{ caption: "Full tear off, cedar to architectural", town: "Haslett", date: "June 2026" }] },
      { kind: "cta", heading: "Get a number" },
    ],
  }),
  SitePage.parse({
    path: "/about",
    title: "About",
    metaDescription: "A small roofing company in Okemos, Michigan, working the county since 1998 with one crew.",
    sections: [
      { kind: "hero", heading: "A small company" },
      { kind: "cta", heading: "Talk to the owner" },
    ],
  }),
];
const page = (activePath: string, ownerPhotos?: OwnerPhotoMap) =>
  renderSite({ facts: FACTS, plan: PLAN, pages: PAGES, activePath, siteUrl: "https://test-roofing.customerready.app", previewBanner: true, ...(ownerPhotos ? { ownerPhotos } : {}) });

const NOW = new Date("2026-10-29T12:00:00.000Z");

async function setup(tier: "foundation" | "growth" | "command" = "growth") {
  const world = galleryWorld();
  const sub = { state: "active" as const, tier };
  const deps: GalleryServeDeps = {
    store: () => world.store,
    tables: () => world.tables,
    subscription: async () => sub,
    record: async () => ({ facts: FACTS, packId: "trades_replacement" }),
  };
  const ctx = { facts: FACTS, packId: "trades_replacement" as const, tables: world.tables, store: world.store, now: NOW };
  const ids: Record<string, string> = {};
  for (const job of [1, 2, 3]) {
    ids[`b${job}`] = world.photo(SLUG, `job${job}_before`);
    ids[`a${job}`] = world.photo(SLUG, `job${job}_after`);
  }
  const growth = { state: "active" as const, tier: "growth" as const };
  for (const [job, caption] of [
    [1, "Tear-off and new roof in Okemos"],
    [2, "Storm damage, two slopes replaced"],
    [3, "Cedar shake to architectural shingle"],
  ] as const) {
    expect(await addOwnerPair(SLUG, growth, { beforeMediaId: ids[`b${job}`]!, afterMediaId: ids[`a${job}`]!, caption, setBy: "acct_test" }, ctx)).toEqual({ ok: true });
  }
  const serve = (html: string) => serveWithOwnerGallery(html, SLUG, NOW, deps);
  return { world, deps, ids, serve };
}

const figures = (html: string) => html.match(/<figure class="job filled og-pair">[\s\S]*?<\/figure>/g) ?? [];
const balanced = (html: string) => (html.match(/<div\b/g) ?? []).length === (html.match(/<\/div>/g) ?? []).length;

describe("the owner gallery on a served page (issue #66)", () => {
  it("draws every pair in the owner's order, with the caption under it and as each half's alt", async () => {
    const { serve, ids } = await setup();
    const html = await serve(page("/"));
    const figs = figures(html);
    expect(figs).toHaveLength(3);
    expect(figs[0]).toContain(`/_media/${ids.b1}/640.webp`);
    expect(figs[0]).toContain(`/_media/${ids.a1}/640.webp`);
    expect(figs[0]).toContain('alt="Before: Tear-off and new roof in Okemos"');
    expect(figs[0]).toContain('alt="After: Tear-off and new roof in Okemos"');
    expect(figs[0]).toContain('<figcaption class="og-caption">Tear-off and new roof in Okemos</figcaption>');
    expect(figs[1]).toContain("Storm damage, two slopes replaced");
    expect(figs[2]).toContain("Cedar shake to architectural shingle");
    expect(html.match(/<style>[^<]*\.owner-gallery \.og-pairs/g)).toHaveLength(1);
    expect(balanced(html)).toBe(true);
  });

  it("keeps the band: its id, tone, heading, and the confirmed jobs list under the pairs; drops today's single plate", async () => {
    const { serve } = await setup();
    const before = page("/");
    const html = await serve(before);
    const band = (h: string) => h.match(/<section id="gallery" [^>]*>/)![0];
    expect(band(html)).toBe(band(before));
    expect(html).toContain("<h2>Recent jobs</h2>");
    expect(html).toContain("Full tear off, cedar to architectural");
    expect(html.indexOf('class="og-pairs"')).toBeLessThan(html.indexOf('<ul class="jobs">'));
    expect(html).not.toContain('class="job waiting"');
    // Outside the band, nothing moved.
    const outside = (h: string) => h.replace(/<section id="gallery" [\s\S]*?<\/section>/, "").replace(/<style>\n\.owner-gallery[\s\S]*?<\/style>\n/, "");
    expect(outside(html)).toBe(outside(before));
  });

  it("drops a confirmed job card whose caption a pair already shows, so no line reads twice", async () => {
    const { serve, world } = await setup();
    const [first] = await world.store.list(SLUG);
    await world.store.setCaption(SLUG, first!.id, "full tear off,  CEDAR to architectural", { setBy: "acct_test", at: NOW });
    const html = await serve(page("/"));
    expect(html).not.toContain('<ul class="jobs">');
    expect(html.match(/full tear off/gi)).toHaveLength(3);
  });

  it("keeps the pair the operator's promote placed, first and as drawn, so the photos-up email stays true", async () => {
    const { serve, world } = await setup();
    const sb = world.photo(SLUG, "job1_before");
    const sa = world.photo(SLUG, "job1_after");
    const row = async (id: string) => (await world.tables.ownerMedia.getById(SLUG, id))!;
    const stored = page("/", { job_before: ownerRenderOf(await row(sb), "job_before"), job_after: ownerRenderOf(await row(sa), "job_after") });
    const placed = stored.match(/<figure class="job filled">[\s\S]*?<\/figure>/)![0];
    const html = await serve(stored);
    expect(html).toContain(placed);
    expect(html.indexOf(placed)).toBeLessThan(html.indexOf(`class="job filled og-pair"`));
    expect(figures(html)).toHaveLength(3);
    expect(balanced(html)).toBe(true);
  });

  it("drops the placed pair when the owner paired one of its photos, which then shows with the owner's caption", async () => {
    const { serve, world, ids } = await setup();
    const row = async (id: string) => (await world.tables.ownerMedia.getById(SLUG, id))!;
    const spare = world.photo(SLUG, "job2_after");
    const stored = page("/", { job_before: ownerRenderOf(await row(ids.b1!), "job_before"), job_after: ownerRenderOf(await row(spare), "job_after") });
    const html = await serve(stored);
    expect(html).not.toContain('<figure class="job filled">');
    expect(html).not.toContain(`/_media/${spare}/`);
    expect(figures(html)[0]).toContain(`/_media/${ids.b1}/`);
  });

  it("fails loudly if the renderer's gallery band markup drifts: the splice draws in every theme", async () => {
    // The splice keys on `<section id="gallery" ` and `<div class="band-head">` and fails safe
    // (serves the stored page) when they move. This pins them, so the gallery cannot vanish silently.
    const { serve } = await setup();
    for (const theme of THEME_IDS) {
      const stored = renderSite({ facts: FACTS, plan: { ...PLAN, theme }, pages: PAGES, activePath: "/", siteUrl: "https://test-roofing.customerready.app", previewBanner: true });
      expect(stored, theme).toContain('<section id="gallery" ');
      expect(stored, theme).toContain('<div class="band-head">');
      const html = await serve(stored);
      expect(figures(html), theme).toHaveLength(3);
      expect(balanced(html), theme).toBe(true);
    }
  });

  it("Foundation keeps today's page byte for byte", async () => {
    const { serve } = await setup("foundation");
    expect(await serve(page("/"))).toBe(page("/"));
  });

  it("a page with no gallery band is unchanged", async () => {
    const { serve } = await setup();
    expect(await serve(page("/about"))).toBe(page("/about"));
  });

  it("a pair taken off, a photo withdrawn, or a grant revoked is off on the next request", async () => {
    const { serve, world, ids } = await setup();
    const [first] = await world.store.list(SLUG);
    await world.store.remove(SLUG, first!.id);
    expect(figures(await serve(page("/")))).toHaveLength(2);
    world.withdraw(ids.a2!);
    expect(figures(await serve(page("/")))).toHaveLength(1);
    world.revoke(ids.b3!);
    // Nothing left to draw: the stored page, with its own block, serves as it was.
    expect(await serve(page("/"))).toBe(page("/"));
  });

  it("issue #257: a pair with a held photo drops out on the next request, and comes back when the hold is released", async () => {
    const { world, deps, ids } = await setup();
    const held = new Set<string>([ids.a2!]);
    const serveHeld = (html: string) => serveWithOwnerGallery(html, SLUG, NOW, { ...deps, held: async () => held });
    const figs = figures(await serveHeld(page("/")));
    expect(figs).toHaveLength(2);
    expect(figs.join("")).not.toContain(ids.a2!);
    expect(figs.join("")).not.toContain(ids.b2!);
    held.clear();
    expect(figures(await serveHeld(page("/")))).toHaveLength(3);
    expect(world).toBeDefined();
  });

  it("a caption the record no longer supports takes its pair off at serve", async () => {
    const { serve, world, deps } = await setup();
    const [first] = await world.store.list(SLUG);
    await world.store.setCaption(SLUG, first!.id, "Lifetime warranty on this roof", { setBy: "acct_test", at: NOW });
    const html = await serveWithOwnerGallery(page("/"), SLUG, NOW, deps);
    expect(figures(html)).toHaveLength(2);
    expect(html).not.toContain("Lifetime warranty");
  });

  it("a failed read serves the page unchanged", async () => {
    const { deps } = await setup();
    const broken: GalleryServeDeps = { ...deps, store: () => ({ ...deps.store(), list: async () => Promise.reject(new Error("db down")) }) };
    expect(await serveWithOwnerGallery(page("/"), SLUG, NOW, broken)).toBe(page("/"));
  });

  it("escapes the caption as text", async () => {
    const { serve, world } = await setup();
    const [first] = await world.store.list(SLUG);
    await world.store.setCaption(SLUG, first!.id, `Roof & gutters <b>Okemos</b>`, { setBy: "acct_test", at: NOW });
    const html = await serve(page("/"));
    expect(html).toContain("Roof &amp; gutters &lt;b&gt;Okemos&lt;/b&gt;");
    expect(html).not.toContain("<b>Okemos</b>");
  });
});

/**
 * Issue #66, the read-only review of 2026-11-15: a record with no confirmed
 * gallery job has no gallery band (`requiredHomeSections`, #225), so a Growth
 * or Command owner's pairs had nowhere to draw. `serveWithOwnerGalleryAt` adds
 * the band to the home page for them; Foundation, a lapsed plan, an owner
 * with no pairs and every other page are unchanged.
 */
describe("the owner gallery on a home page with no gallery band (issue #66)", () => {
  const NO_GALLERY = BusinessFacts.parse({ ...FACTS, gallery: [] });
  const BARE_PLAN = SitePlan.parse({ ...PLAN, pages: PLAN.pages.map((p) => (p.path === "/" ? { ...p, sections: ["hero", "reviews", "cta"] } : p)) });
  const BARE_PAGES = [
    SitePage.parse({ ...PAGES[0]!, sections: [{ kind: "hero", heading: "Roofing in Okemos" }, { kind: "reviews", heading: "What neighbors say" }, { kind: "cta", heading: "Get a number" }] }),
    PAGES[1]!,
  ];
  const PROOF = ProofFeed.parse({ reviews: [{ provenance: "owner_supplied", author: "Dale R.", rating: 5, body: "Good work." }] });
  const bare = (activePath: string, theme: (typeof THEME_IDS)[number] = "ironwood", previewBanner = false, pages = BARE_PAGES) =>
    renderSite({ facts: NO_GALLERY, plan: { ...BARE_PLAN, theme }, pages, activePath, siteUrl: "https://cr-test-roofing.customerready.app", previewBanner, proof: PROOF });

  async function world(sub: { state: "active" | "past_due" | "canceled"; tier: "foundation" | "growth" | "command" }, pairs = true) {
    const w = galleryWorld();
    const deps: GalleryServeDeps = {
      store: () => w.store,
      tables: () => w.tables,
      subscription: async () => sub,
      record: async () => ({ facts: NO_GALLERY, packId: "trades_replacement" }),
    };
    if (pairs) {
      const ctx = { facts: NO_GALLERY, packId: "trades_replacement" as const, tables: w.tables, store: w.store, now: NOW };
      const b = w.photo(SLUG, "job1_before");
      const a = w.photo(SLUG, "job1_after");
      const growth = { state: "active" as const, tier: "growth" as const };
      expect(await addOwnerPair(SLUG, growth, { beforeMediaId: b, afterMediaId: a, caption: "Tear-off and new roof in Okemos", setBy: "acct_test" }, ctx)).toEqual({ ok: true });
    }
    return (html: string, path: string) => serveWithOwnerGalleryAt(html, SLUG, path, NOW, deps);
  }

  it("with no reviews band (#763), the added gallery still goes ahead of the bands that follow reviews", async () => {
    const serve = await world({ state: "active", tier: "growth" });
    const home = SitePage.parse({
      ...PAGES[0]!,
      sections: [{ kind: "hero", heading: "Roofing in Okemos" }, { kind: "process", heading: "How a job goes" }, { kind: "cta", heading: "Get a number" }],
    });
    const html = await serve(bare("/", "ironwood", false, [home, PAGES[1]!]), "/");
    expect(html.indexOf('<section id="gallery" ')).toBeGreaterThan(-1);
    expect(html.indexOf('<section id="gallery" ')).toBeLessThan(html.indexOf('<section id="process" '));
  });

  /* #763: each pack's whole home order, so a band nobody listed cannot end up ahead of the gallery. */
  it.each(Object.values(PACKS))("$id: the added gallery sits where reviews start, with a review or without", async (p) => {
    const serve = await world({ state: "active", tier: "growth" });
    const home = SitePage.parse({
      ...PAGES[0]!,
      sections: p.home.filter((kind) => kind !== "gallery").map((kind) => ({ kind, heading: `Band ${kind}` })),
    });
    const stored = (proof?: ProofFeed) =>
      renderSite({
        facts: NO_GALLERY,
        plan: { ...BARE_PLAN, pack: p.id, theme: p.themes[0]! },
        pages: [home, PAGES[1]!],
        activePath: "/",
        siteUrl: "https://cr-test-roofing.customerready.app",
        previewBanner: false,
        ...(proof ? { proof } : {}),
      });
    const ids = (html: string) => [...html.matchAll(/<section id="([a-z_]+)" /g)].map((m) => m[1]!);
    const before = ids(stored(PROOF));
    const at = before.indexOf("reviews");
    expect(at).toBeGreaterThan(-1);
    const expected = [...before.slice(0, at), "gallery", ...before.slice(at)];

    expect(ids(await serve(stored(PROOF), "/"))).toEqual(expected);
    expect(ids(await serve(stored(), "/"))).toEqual(expected.filter((id) => id !== "reviews"));
  });

  it("the stored home page has no gallery band to draw into", () => {
    expect(bare("/")).not.toContain('<section id="gallery" ');
  });

  for (const sub of [
    { state: "active", tier: "growth" },
    { state: "past_due", tier: "growth" },
    { state: "active", tier: "command" },
    { state: "past_due", tier: "command" },
  ] as const) {
    it(`${sub.tier} ${sub.state} with pairs: the home page gains a gallery band with the pair, before the reviews`, async () => {
      const serve = await world(sub);
      const html = await serve(bare("/"), "/");
      expect(html).toContain('<section id="gallery" class="band k-gallery');
      expect(figures(html)).toHaveLength(1);
      expect(html).toContain("<h2>Before and after</h2>");
      expect(html).toContain("Tear-off and new roof in Okemos");
      expect(html.indexOf('<section id="gallery" ')).toBeLessThan(html.indexOf('<section id="reviews" '));
      expect(html).toContain("<style>");
      expect(balanced(html)).toBe(true);
    });
  }

  it("draws in every theme, with balanced markup", async () => {
    const serve = await world({ state: "active", tier: "growth" });
    for (const theme of THEME_IDS) {
      const html = await serve(bare("/", theme), "/");
      expect(figures(html), theme).toHaveLength(1);
      expect(balanced(html), theme).toBe(true);
    }
  });

  it("Foundation, a lapsed plan and an owner with no pairs keep the page byte for byte", async () => {
    for (const serve of [
      await world({ state: "active", tier: "foundation" }),
      await world({ state: "canceled", tier: "growth" }),
      await world({ state: "active", tier: "growth" }, false),
    ]) {
      expect(await serve(bare("/"), "/")).toBe(bare("/"));
    }
  });

  it("only the home page gains the band", async () => {
    const serve = await world({ state: "active", tier: "growth" });
    expect(await serve(bare("/about"), "/about")).toBe(bare("/about"));
  });

  it("a page that already has a gallery band draws into it as before, adding none", async () => {
    const serve = await world({ state: "active", tier: "growth" });
    const html = await serve(page("/"), "/");
    expect(html.match(/<section id="gallery" /g)).toHaveLength(1);
    expect(figures(html)).toHaveLength(1);
  });

  it("a pair that no longer draws leaves no empty band behind", async () => {
    const w = galleryWorld();
    const deps: GalleryServeDeps = {
      store: () => w.store,
      tables: () => w.tables,
      subscription: async () => ({ state: "active", tier: "growth" }),
      record: async () => ({ facts: NO_GALLERY, packId: "trades_replacement" }),
    };
    const ctx = { facts: NO_GALLERY, packId: "trades_replacement" as const, tables: w.tables, store: w.store, now: NOW };
    const b = w.photo(SLUG, "job1_before");
    const a = w.photo(SLUG, "job1_after");
    await addOwnerPair(SLUG, { state: "active", tier: "growth" }, { beforeMediaId: b, afterMediaId: a, caption: "Tear-off and new roof in Okemos", setBy: "acct_test" }, ctx);
    w.withdraw(a);
    expect(await serveWithOwnerGalleryAt(bare("/"), SLUG, "/", NOW, deps)).toBe(bare("/"));
  });
});
