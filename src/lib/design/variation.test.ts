import { describe, expect, it } from "vitest";
import { THEME_IDS, theme, type ThemeId } from "./themes";
import {
  ACCENTS,
  AXIS_IDS,
  MOTIFS,
  RHYTHMS,
  SIGNATURE_DIMENSIONS,
  allPresentations,
  everyPresentation,
  optionsFor,
  presentationColor,
  resolvePresentation,
} from "./variation";
import { checkPresentation } from "./contrast";
import { derivePresentation, hash32, rendezvous } from "./derive";

/**
 * The enforcement half of ADR-0010, and the compliance officer's merge gate:
 * derivation code does not ship without the golden rendezvous test and the
 * presentation level contrast assertions. INV-17 to INV-20.
 *
 * Read the golden table below before changing anything in `derive.ts` or in the
 * option sets. It is not a snapshot of an implementation detail. Every row is a
 * site that a real tenant would be looking at, and a diff in this file is a
 * fleet-wide restyle that someone has to agree to.
 */

/* -------------------------------------------------------------------------- */
/* The golden table                                                            */
/* -------------------------------------------------------------------------- */

/**
 * `slug, theme, accent, motif, rhythm`.
 *
 * Generated once and pinned by hand. Any change to the hash, to the seed
 * format, to an option id or to the membership of a set shows up here as a
 * visible diff in review rather than as a silent restyle of every live site.
 * If you are here because this test failed, the question to answer is not "what
 * are the new values" but "who agreed that existing customers' sites change".
 */
const GOLDEN: Array<[string, ThemeId, string, string, string]> = [
  ["vandenberg-roofing", "ironwood", "hivis", "banner", "close-anchor"],
  ["shoreline-roofing-co", "ironwood", "safety", "posted", "reviews-led"],
  ["kowalski-and-sons-roofing", "ironwood", "hivis", "banner", "open-anchor"],
  ["grosse-pointe-exteriors", "ironwood", "safety", "banner", "open-anchor"],
  ["bare-listing", "foundry", "cobalt", "wash", "reviews-led"],
  ["delacroix-family-dental", "harbor", "pine", "masthead", "reviews-led"],
  ["north-shore-accounting", "harbor", "pine", "margin", "close-anchor"],
  ["bayview-law", "harbor", "pine", "masthead", "close-anchor"],
  ["pine-ridge-plumbing", "foundry", "green", "stroke", "reviews-led"],
  ["riverside-hvac", "foundry", "rose", "stroke", "close-anchor"],
  ["holbrook-monuments", "heritage", "forest", "double", "close-anchor"],
  ["stanwyck-funeral-home", "heritage", "inkblue", "double", "reviews-led"],
  ["callahan-towing", "dispatch", "petrol", "docket", "reviews-led"],
  ["24-7-drain-service", "dispatch", "rust", "docket", "open-anchor"],
  ["a1-locksmith", "dispatch", "rust", "docket", "reviews-led"],
];

describe("derivation", () => {
  it("pins the presentation for a fixed list of slugs", () => {
    const actual = GOLDEN.map(([slug, themeId]) => {
      const p = derivePresentation(slug, themeId);
      return [slug, themeId, p.accent, p.motif, p.rhythm];
    });
    expect(actual).toEqual(GOLDEN.map((row) => [...row]));
  });

  it("is pure: the same seed returns the same presentation, every time and in any order", () => {
    const once = GOLDEN.map(([slug, t]) => derivePresentation(slug, t));
    const twice = [...GOLDEN].reverse().map(([slug, t]) => derivePresentation(slug, t));
    expect(once).toEqual([...twice].reverse());
  });

  it("hashes stably", () => {
    /* The hash is written out in `derive.ts` rather than imported, so that no
       dependency upgrade can restyle the fleet. These pin it. */
    expect(hash32("")).toBe(hash32(""));
    expect(hash32("a")).not.toBe(hash32("b"));
    expect(hash32("vandenberg-roofing:accent:safety")).toBe(1101434933);
    expect(hash32("vandenberg-roofing:accent:hivis")).toBe(3714498594);
  });

  /**
   * The reason `%` is forbidden on these axes, asserted rather than asserted in
   * prose. With `hash(seed) % n`, appending a fourth option changes the answer
   * for roughly three tenants in four. With rendezvous it changes it for about
   * one in four, and it changes it only *to the new option*, never between two
   * existing ones.
   */
  it("moves about one seed in four when an option is appended, and no seed between two old options", () => {
    const before = ["one", "two", "three"];
    const after = [...before, "four"];
    const seeds = Array.from({ length: 2000 }, (_, i) => `tenant-${i}`);
    let moved = 0;
    for (const seed of seeds) {
      const a = rendezvous(seed, "accent", before);
      const b = rendezvous(seed, "accent", after);
      if (a === b) continue;
      moved += 1;
      /* The only legal move is onto the new option. */
      expect(b).toBe("four");
    }
    const share = moved / seeds.length;
    expect(share).toBeGreaterThan(0.15);
    expect(share).toBeLessThan(0.35);
  });

  it("moves only an option's own holders when it is retired", () => {
    const before = ["one", "two", "three"];
    const after = ["one", "two"];
    const seeds = Array.from({ length: 2000 }, (_, i) => `tenant-${i}`);
    for (const seed of seeds) {
      const a = rendezvous(seed, "accent", before);
      const b = rendezvous(seed, "accent", after);
      if (a !== "three") expect(b).toBe(a);
    }
  });

  /**
   * ADR-0010 decision 7. No option takes less than half or more than double its
   * fair share. A skewed axis is a fleet that still looks like a fleet.
   */
  it.each(THEME_IDS)("spreads %s evenly across every option of every axis", (id) => {
    const seeds = Array.from({ length: 3000 }, (_, i) => `synthetic-business-${i}-llc`);
    const counts = new Map<string, number>();
    for (const seed of seeds) {
      const p = derivePresentation(seed, id);
      for (const axis of AXIS_IDS) counts.set(`${axis}:${p[axis]}`, (counts.get(`${axis}:${p[axis]}`) ?? 0) + 1);
    }
    for (const axis of AXIS_IDS) {
      const ids = optionsFor(axis, id);
      const fair = seeds.length / ids.length;
      for (const optionId of ids) {
        const n = counts.get(`${axis}:${optionId}`) ?? 0;
        expect(n, `${id} ${axis}:${optionId} took ${n} of ${seeds.length}`).toBeGreaterThan(fair / 2);
        expect(n, `${id} ${axis}:${optionId} took ${n} of ${seeds.length}`).toBeLessThan(fair * 2);
      }
    }
  });

  it("derives only from the seed and the theme id", () => {
    /* INV-17 in the only form a unit test can take: the function's signature is
       its whole input surface, and two callers in different processes with the
       same two arguments must agree. Purity beyond this is enforced by review
       of `derive.ts`, which imports nothing but the option sets. */
    expect(derivePresentation("acme-plumbing", "foundry")).toEqual(
      derivePresentation("acme-plumbing", "foundry"),
    );
    expect(derivePresentation("acme-plumbing", "foundry")).not.toEqual(
      derivePresentation("acme-plumbing-inc", "foundry"),
    );
  });
});

/* -------------------------------------------------------------------------- */
/* The sets                                                                    */
/* -------------------------------------------------------------------------- */

describe("option sets", () => {
  it("gives every axis a default that is in its own set", () => {
    for (const id of THEME_IDS) {
      expect(ACCENTS[id].options.map((o) => o.id)).toContain(ACCENTS[id].defaultId);
      expect(MOTIFS[id].options.map((o) => o.id)).toContain(MOTIFS[id].defaultId);
    }
    expect(RHYTHMS.options.map((o) => o.id)).toContain(RHYTHMS.defaultId);
  });

  it("keeps the theme's own tokens as the default presentation", () => {
    /* A render with nothing derived and nothing pinned must be the theme
       exactly as designed and previously screenshotted. */
    for (const id of THEME_IDS) {
      const p = resolvePresentation(id);
      expect(presentationColor(p)).toEqual(theme(id).color);
    }
  });

  it("gives every option id a globally unique name", () => {
    /* Rendezvous hashes `seed:axis:optionId`, so two themes sharing an option
       id would share the selection for a seed. Distinct names keep the hash
       domain clean and keep the golden table readable. */
    const seen = new Map<string, string>();
    for (const id of THEME_IDS) {
      for (const o of [...ACCENTS[id].options, ...MOTIFS[id].options]) {
        expect(seen.has(o.id), `${o.id} is used by both ${seen.get(o.id)} and ${id}`).toBe(false);
        seen.set(o.id, id);
      }
    }
  });

  it("carries three options on every axis of every theme", () => {
    /* Two motifs was the first cut and it was looked at: the pair that shared a
       motif and differed only in accent read as one page with the hue changed.
       Three is what makes the first screen roughly one in thirty rather than one
       in eighteen, which is the number ADR-0010 committed to. */
    for (const id of THEME_IDS) {
      for (const axis of AXIS_IDS) {
        expect(optionsFor(axis, id).length, `${id} ${axis}`).toBe(3);
      }
    }
  });

  it("describes every option, because an undescribed option is a parameter sweep", () => {
    for (const id of THEME_IDS) {
      for (const o of [...ACCENTS[id].options, ...MOTIFS[id].options]) {
        expect(o.label.length).toBeGreaterThan(2);
        expect(o.note.length).toBeGreaterThan(30);
      }
    }
    for (const o of RHYTHMS.options) expect(o.note.length).toBeGreaterThan(30);
  });
});

/* -------------------------------------------------------------------------- */
/* INV-18 and INV-19                                                           */
/* -------------------------------------------------------------------------- */

describe("invariants", () => {
  it("never names a signature dimension as an axis (INV-19)", () => {
    /* The type-level guard in `variation.ts` is the real enforcement; this is
       its runtime mirror, so the failure is legible in CI output rather than
       only in a compiler error. */
    for (const axis of AXIS_IDS) {
      expect(SIGNATURE_DIMENSIONS as readonly string[]).not.toContain(axis);
    }
  });

  it("changes nothing but the accent pair when a presentation is applied (INV-19)", () => {
    for (const p of everyPresentation()) {
      const base = p.theme.color;
      const applied = presentationColor(p);
      for (const key of Object.keys(base) as Array<keyof typeof base>) {
        if (key === "accent" || key === "accentInk") continue;
        expect(applied[key], `${p.theme.id}/${p.ids.accent} moved ${key}`).toBe(base[key]);
      }
    }
  });

  /**
   * The structural leakage test.
   *
   * A motif ships CSS, and CSS can reach anything. This is the guard against
   * "just one small change to the density while I am in here": a motif that set
   * type, spacing, radius or one of the layout variants would be a variation
   * axis touching theme identity, which INV-19 forbids, and the seven of
   * thirteen separation test would keep passing while measuring nothing.
   */
  it("keeps motif CSS out of the structural properties (INV-19)", () => {
    /* Declarations, not mentions. A motif may *read* the theme's tokens, and
       ironwood's taped-off hero does: its bottom band clears the hero on
       `calc(var(--band-y) + var(--edge-h))`, which is the density the theme
       chose, used as the theme chose it. Writing one is the violation. */
    const forbidden = [
      "font-family",
      "font-size",
      "font-weight",
      "text-transform",
      "grid-template-areas",
      "grid-template-columns",
    ];
    /* The two drawn marks are graphics, not text: the monogram cut into an
       empty photo panel and the monogram in the hero crest. Scaling a drawn
       letterform is part of composing the motif, the same way the texture pitch
       is. Every other selector is prose, and type on prose is theme identity. */
    const drawnMarks = [".visual-mark", ".hm-mark"];
    for (const id of THEME_IDS) {
      for (const m of MOTIFS[id].options) {
        for (const [, selector, body] of m.heroCss.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
          if (drawnMarks.some((mark) => selector!.includes(mark))) continue;
          for (const property of forbidden) {
            expect(body, `${id}/${m.id} sets ${property} on ${selector!.trim()}`).not.toContain(
              `${property}:`,
            );
          }
        }
        /* No motif declares a custom property. The tokens are the theme's, and
           a motif that could redefine one could redefine the density. */
        expect(m.heroCss, `${id}/${m.id} declares a custom property`).not.toMatch(
          /[{;]\s*--[a-z-]+\s*:/,
        );
        /* A motif styles the hero and the photo panel, and nothing else. A
           selector reaching a band, the header or the footer is the same
           leakage by another route. */
        for (const selector of ["header", "footer", ".band", ".callbar", ".notice", "body["]) {
          expect(m.heroCss, `${id}/${m.id} reaches ${selector}`).not.toContain(selector);
        }
      }
    }
  });

  it("returns option ids and never a value (INV-18)", () => {
    /* A derivation returns four strings, and every one of them is the id of a
       member of a set in this directory. Nothing computed, nothing from a
       database, nothing from a model. */
    const record = derivePresentation("vandenberg-roofing", "ironwood");
    expect(Object.keys(record).sort()).toEqual(["accent", "motif", "rhythm", "theme"]);
    for (const value of Object.values(record)) {
      expect(typeof value).toBe("string");
      expect(value).not.toMatch(/#|px|rgb|gradient|\s/);
    }
    expect(optionsFor("accent", "ironwood")).toContain(record.accent);
    expect(optionsFor("motif", "ironwood")).toContain(record.motif);
    expect(optionsFor("rhythm", "ironwood")).toContain(record.rhythm);
  });

  it("falls back to the theme default on an unknown option id (INV-20)", () => {
    /* Retiring an option must never need a migration, and a pinned record that
       names a retired option must never render a broken page. */
    for (const id of THEME_IDS) {
      const p = resolvePresentation(id, {
        theme: id,
        accent: "retired-last-tuesday",
        motif: "never-existed",
        rhythm: "",
      });
      expect(p.ids.accent).toBe(ACCENTS[id].defaultId);
      expect(p.ids.motif).toBe(MOTIFS[id].defaultId);
      expect(p.ids.rhythm).toBe(RHYTHMS.defaultId);
      expect(presentationColor(p)).toEqual(theme(id).color);
    }
  });

  it("falls back per axis, not all or nothing (INV-20)", () => {
    const p = resolvePresentation("ironwood", { theme: "ironwood", accent: "marine", motif: "gone" });
    expect(p.ids.accent).toBe("marine");
    expect(p.ids.motif).toBe(MOTIFS.ironwood.defaultId);
  });
});

/* -------------------------------------------------------------------------- */
/* Presentation level verification                                             */
/* -------------------------------------------------------------------------- */

describe("every presentation", () => {
  it.each(THEME_IDS)("%s passes WCAG AA on every pair it renders, in every presentation", (id) => {
    const failures = allPresentations(id).flatMap((p) =>
      checkPresentation(p).map((f) => `${f.where}: ${f.detail}`),
    );
    expect(failures).toEqual([]);
  });

  it.each(THEME_IDS)("%s keeps its bands distinguishable in every presentation", (id) => {
    /* `surface` and `surfaceAlt` are not on a variation axis, so this cannot
       move. It is asserted anyway, because the day someone adds a surface axis
       is the day it needs to be here already. */
    for (const p of allPresentations(id)) {
      const c = presentationColor(p);
      expect(c.surface).toBe(theme(id).color.surface);
      expect(c.surfaceAlt).toBe(theme(id).color.surfaceAlt);
    }
  });

  it.each(THEME_IDS)("%s loads at most one webfont family in every presentation", (id) => {
    /* The single-family rule survives variation by construction, because type
       is not an axis. This asserts the construction rather than the intent: if
       a type axis ever lands, this fails until its options are single family. */
    for (const p of allPresentations(id)) {
      const font = p.theme.font;
      if (!font.google) continue;
      expect(font.google.family).not.toContain(",");
      const family = font.google.family.replace(/\+/g, " ");
      expect(`${font.heading} ${font.body}`).toContain(family);
    }
  });

  it("offers enough distinct first screens to make a same-town collision rare", () => {
    /* ADR-0010's stated target: under one in thirty on the first screen. Accent
       and motif are both visible above the fold; rhythm is not, so it is left
       out of this count on purpose. */
    for (const id of THEME_IDS) {
      const folds = optionsFor("accent", id).length * optionsFor("motif", id).length;
      expect(folds).toBeGreaterThanOrEqual(9);
    }
    expect(everyPresentation().length).toBe(THEME_IDS.length * 27);
  });
});
