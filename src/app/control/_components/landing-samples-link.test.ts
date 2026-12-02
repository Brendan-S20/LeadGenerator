import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SAMPLES_HEADING } from "../samples/_lib/copy";
import { Landing } from "./landing";
import { landingStateFromEnv, type LandingState } from "./landing-conditions";
import { SAMPLES_GALLERY_APPROVED } from "./launch-flags";
import { HERO_SAMPLE_SLUG, SAMPLE_SHOT_ROOT, type SampleShot } from "./sample-shots";

/**
 * Issue #26: the home page links to `/samples` from the hero, and only while
 * `SAMPLES_GALLERY_APPROVED` is on. The committed state exposes the approved gallery.
 */

const BASE: LandingState = landingStateFromEnv({ sent: false }, {});

function view(state: Partial<LandingState> = {}): string {
  return renderToStaticMarkup(createElement(Landing, { state: { ...BASE, ...state } }));
}

function hero(html: string): string {
  const start = html.indexOf('<div class="hero-words">');
  return html.slice(start, html.indexOf('<div class="hero-visual">', start));
}

const LINK = `<p class="hero-samples"><a href="/samples">${SAMPLES_HEADING}</a></p>`;

/** A planted hero shot, test data only, shaped as `page.test.ts` plants them. None is served. */
const SHOT: SampleShot = {
  slug: HERO_SAMPLE_SLUG,
  trade: "auto repair",
  name: "Thornquay Auto Repair",
  laptop: { w640: `${SAMPLE_SHOT_ROOT}${HERO_SAMPLE_SLUG}-laptop-640.webp`, w1280: `${SAMPLE_SHOT_ROOT}${HERO_SAMPLE_SLUG}-laptop.webp` },
  phone: { w240: `${SAMPLE_SHOT_ROOT}${HERO_SAMPLE_SLUG}-phone-240.webp`, w390: `${SAMPLE_SHOT_ROOT}${HERO_SAMPLE_SLUG}-phone.webp` },
};

describe("the hero's link to the sample gallery", () => {
  it("the committed flag is on, and the committed state links to /samples", () => {
    expect(SAMPLES_GALLERY_APPROVED).toBe(true);
    expect(BASE.samplesGallery).toBe(true);
    for (const sent of [false, true]) {
      const html = view({ sent });
      expect(hero(html)).toContain(LINK);
      expect(html.match(/class="hero-samples"/g)).toHaveLength(1);
    }
  });

  it("with the flag on and no shots yet: the hero carries the link, after the waitlist button", () => {
    const html = view({ samplesGallery: true, sampleShots: [] });
    const words = hero(html);
    expect(words).toContain(LINK);
    expect(words.indexOf('class="np-btn np-btn-primary hero-cta"')).toBeLessThan(words.indexOf(LINK));
    expect(html.match(/class="hero-samples"/g)).toHaveLength(1);
  });

  it("with the flag on and a shot planted: still exactly one hero link, beside the band 4 link", () => {
    const html = view({ samplesGallery: true, sampleShots: [SHOT] });
    expect(hero(html)).toContain(LINK);
    expect(html.match(/class="hero-samples"/g)).toHaveLength(1);
    expect(html).toContain('<p class="smp-all"><a href="/samples">');
  });

  it("with the flag off, a planted shot changes nothing", () => {
    const html = view({ samplesGallery: false, sampleShots: [SHOT] });
    expect(hero(html)).not.toContain('href="/samples"');
    expect(html).not.toContain('class="hero-samples"');
  });

  it("the link's words are the gallery's own heading, not a new line", () => {
    expect(SAMPLES_HEADING).toBe("Sample sites");
  });
});

describe("the home sample row's stock-photo note (issue #378)", () => {
  it("says the photos are stock, once, in the row's head, the same words as /samples", async () => {
    const { SAMPLES_PHOTO_NOTE } = await import("../samples/_lib/copy");
    const html = view({ samplesGallery: true, sampleShots: [SHOT] });
    const row = html.slice(html.indexOf('id="samples"'), html.indexOf('<ul class="smp-row">'));
    expect(row).toContain(`<p class="smp-photo-note">${SAMPLES_PHOTO_NOTE}</p>`);
    expect(html.match(/class="smp-photo-note"/g)).toHaveLength(1);
  });
});
