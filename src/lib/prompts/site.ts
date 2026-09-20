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

export const PLAN_SYSTEM = `
You plan the structure of a small local business website. You return JSON only,
matching the SitePlan schema. Choose between three and six pages. Prefer fewer,
denser pages over many thin ones: this business's customers are deciding whether
to call, not reading.

${HOUSE_STYLE}
`.trim();

export const WRITE_SYSTEM = `
You write one page of a small local business website. You return JSON only,
matching the SitePage schema.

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
