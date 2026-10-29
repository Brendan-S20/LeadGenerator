import { describe, expect, it } from "vitest";
import { BusinessFacts, SitePage, SitePlan } from "@/lib/schemas/site";
import { renderSite } from "@/lib/render/html";
import { THEME_IDS } from "@/lib/design/themes";
import { ownerRenderOf } from "@/app/_lib/photos/promote";
import type { OwnerPhotoMap } from "@/lib/photos/owner";
import { addOwnerPair } from "./store";
import { serveWithOwnerGallery, type GalleryServeDeps } from "./serve";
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
