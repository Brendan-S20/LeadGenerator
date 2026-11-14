/**
 * The PLAN reply that failed in production, reconstructed. Not a test file.
 *
 * cr-test-roofing (CR #66), sites rows f0fd0122 and 6bdb0f88: the raw reply
 * was not stored (`plan_json` is `{}`), so this is rebuilt from the ten zod
 * issues both runs recorded, and nothing else:
 *
 *   tone, theme, pack: required, received undefined
 *   pages.0.path, pages.0.navLabel: required, received undefined
 *   pages.0.sections.0 to .4: expected a section kind string, received object
 *
 * The section objects' inner fields are a guess (a `type` naming the kind,
 * plus copy), because the issues say only "object". The business is invented;
 * no tenant data is used. `plan-shape.test.ts` proves this reproduces exactly
 * those ten issues before it is used for anything else.
 */
export const FAILING_PLAN_REPLY_V3 = {
  pages: [
    {
      title: "Example Roofing Co",
      purpose: "Get a homeowner with an aging roof to ask for an estimate.",
      sections: [
        { type: "hero", heading: "Roof replacement, done right" },
        { type: "trust_bar", heading: "Licensed and insured" },
        { type: "services", heading: "What we do" },
        { type: "faq", heading: "Questions" },
        { type: "cta", heading: "Get an estimate" },
      ],
    },
  ],
} as const;

/** The ten issue paths the production runs recorded, as `path.join(".")`. */
export const FAILING_PLAN_ISSUE_PATHS = [
  "tone",
  "theme",
  "pack",
  "pages.0.path",
  "pages.0.navLabel",
  "pages.0.sections.0",
  "pages.0.sections.1",
  "pages.0.sections.2",
  "pages.0.sections.3",
  "pages.0.sections.4",
] as const;

/** The same plan, the way the schema wants it: what a corrected retry returns. */
export const CORRECTED_PLAN_REPLY = {
  tone: "plainspoken",
  theme: "ironwood",
  pack: "trades_replacement",
  pages: [
    {
      path: "/",
      title: "Example Roofing Co",
      navLabel: "Home",
      purpose: "Get a homeowner with an aging roof to ask for an estimate.",
      sections: ["hero", "trust_bar", "services", "faq", "cta"],
    },
  ],
} as const;
