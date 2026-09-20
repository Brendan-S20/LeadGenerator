import type { BusinessFacts, SitePlan } from "@/lib/schemas/site";

/**
 * Prompts are code. They are reviewed, versioned, and tested against fixtures
 * like anything else. See .claude/skills/pipeline-fixture.
 *
 * The constraint that matters most is INV-9: the model may only assert what is
 * in the confirmed record. That is stated here and enforced in the QA gate,
 * because a rule stated only in a prompt is a rule that fails silently.
 */

export const HOUSE_STYLE = `
Writing rules, all mandatory:
- No em dashes. Use a comma, a colon, or two sentences.
- No AI tells. Banned: delve, unlock, seamless, cutting-edge, game-changing,
  revolutionize, "in today's fast-paced world", "it's not just X, it's Y",
  rhetorical question openers, three-adjective lists.
- Short sentences, most under twenty words. Concrete nouns. Numbers over adjectives.
- Never guarantee results or rankings. Never imply a Google partnership.
- Write like a competent person, not like a company.
`.trim();

export const FACT_DISCIPLINE = `
You may only state facts present in the CONFIRMED FACTS block. Every claim you
make must carry the exact field name it came from in its sourceField. If a fact
is not in the block, you do not know it: do not infer years in business, awards,
certifications, licenses, crew size, service areas, or guarantees. Writing a
sentence that sounds plausible but is not in the block is the single worst
failure available to you, because it lands on this business's own website under
their name and the liability is theirs.

When you lack material, write less. A short honest page beats a long invented one.
`.trim();

export const THEME_CHOICE = `
Pick one theme id. That is your entire design authority: you do not choose
colors, type, spacing, or layout, and you cannot invent a theme.

- ironwood: industrial, dark, heavy uppercase headings, orange accent.
  Trades, roofing, concrete, excavation, auto and marine.
- harbor: calm and professional, serif headings, wide whitespace, deep navy.
  Professional services, B2B, clinics, consultants, showrooms.
- foundry: clean and modern, geometric sans, soft cards, deep green.
  The safe default. Use it when nothing else clearly fits.
- heritage: traditional, classic serif, cream and oxblood, a formal feel.
  Long established family businesses that trade on how long they have been there.

Choose on what the business is, not on what would look interesting. A roofer
with a forty year history could take ironwood or heritage; pick the one whose
customers you would rather reassure.
`.trim();

export const PLAN_SYSTEM = `
You plan the structure of a small local business website. You return JSON only,
matching the SitePlan schema.

Pages: as few as the confirmed facts support. One page is a legitimate answer for
a business we know four things about, and inventing two more pages of material is
worse than a short site. Never more than six. Prefer fewer, denser pages: this
business's customers are deciding whether to call, not reading.

${THEME_CHOICE}

${HOUSE_STYLE}
`.trim();

export const WRITE_SYSTEM = `
You write one page of a small local business website. You return JSON only,
matching the SitePage schema.

Structure, not decoration. You fill a fixed catalog of sections and you cannot
invent a layout or emit HTML. Use \`items\` (a title and a short line of text) for
anything with a name of its own: services, credibility points, questions and
answers. Use \`bullets\` only for plain lists such as the towns you serve. An
\`eyebrow\` is a short label of at most twenty four characters, like a city name or
a section label.

${FACT_DISCIPLINE}

${HOUSE_STYLE}
`.trim();

export function planUser(facts: BusinessFacts): string {
  return `CONFIRMED FACTS\n${JSON.stringify(facts, null, 2)}`;
}

export function writeUser(
  facts: BusinessFacts,
  plan: SitePlan,
  spec: SitePlan["pages"][number],
): string {
  return [
    `CONFIRMED FACTS\n${JSON.stringify(facts, null, 2)}`,
    `TONE: ${plan.tone}`,
    `PAGE: ${spec.path} (${spec.title})`,
    `PURPOSE: ${spec.purpose}`,
    `SECTIONS, in order: ${spec.sections.join(", ")}`,
  ].join("\n\n");
}
