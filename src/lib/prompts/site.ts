import { withoutRoutingFacts, type BusinessFacts, type ClaimsContract, type SitePlan } from "@/lib/schemas/site";
import { maskTemplateOwned, writeMaskLine } from "@/lib/industry/fact-templates";
import { ctaFor, pack } from "@/lib/industry/packs";
import { isServicePagePath } from "@/lib/pipeline/qa";

/**
 * Prompts are code. They are reviewed, versioned, and tested against fixtures
 * like anything else. See .claude/skills/pipeline-fixture.
 *
 * The constraint that matters most is INV-9: the model may only assert what is
 * in the confirmed record. That is stated here and enforced in the QA gate,
 * because a rule stated only in a prompt is a rule that fails silently.
 */

export const EVIDENCE_RULES = `
These are not style preferences. Each one is the largest measured effect available
in its category, and the QA gate enforces it.

- Write at a fifth to seventh grade reading level. Short sentences, plain words.
  Copy at that level converts roughly 56 percent better than eighth to ninth
  grade and more than double "professional" language.
- Respect the word budget you are given. It is per industry and it is short.
  When you run out of budget, cut a section, do not compress every sentence.
- Specificity beats superlatives, always. A superlative is unfalsifiable and a
  skeptical buyer ignores it. Use a number, a name, or a date. "1,412 roofs"
  beats "thousands of satisfied customers". Never round a real count up.
- Name the deliverable in every call to action and state the commitment level
  honestly. "Submit" is banned. "Contact Us" is banned.
- Never manufacture urgency. Real capacity, real seasonal deadlines and real
  program deadlines are fine. Countdown language, invented scarcity and
  limited-time claims without a stated end date are not.
`.trim();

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

/**
 * Offers and capabilities, stated per page call rather than in the cached
 * system prompt because the gate that enforces it reads the record per
 * business. INV-9, src/lib/industry/offers.ts.
 */
export const OFFER_RULE = `
OFFERS: call something free only when freeOffers in the CONFIRMED FACTS lists
that kind, and write "text us" or link a text only when acceptsTexts is true.
Write 24/7, same day, a response time, emergency service, licensed, certified,
insured, bonded, a warranty, a guarantee, financing, no obligation, walk-ins or
accepting new patients or clients only when the CONFIRMED FACTS say it. The
same holds for heritage: a founding year, years in business or years of
experience only from yearFounded (that year, or no more years than have passed
since it), and family owned, generations, locally owned, independently owned,
veteran, woman or minority owned, or an award only when description or
differentiators says so, and name only an award the record names.
Words like these are claims even in a button, a heading, a question or a meta
description. When the record is silent, leave them out.
`.trim();

/**
 * OFFER_RULE under claims contract 2 (ADR-0026 decision 3). The heritage
 * sentence becomes the ban: founding year, spans, warranty and guarantee
 * terms, awards, honors, rankings and ratings are drawn by the site from the
 * record, and WRITE is not given their values. Contract 1 keeps OFFER_RULE
 * above byte for byte, so every recorded prompt hash stands.
 */
export const OFFER_RULE_CONTRACT_2 = `
OFFERS: call something free only when freeOffers in the CONFIRMED FACTS lists
that kind, and write "text us" or link a text only when acceptsTexts is true.
Write 24/7, same day, a response time, emergency service, licensed, certified,
insured, bonded, a warranty, a guarantee, financing, no obligation, walk-ins or
accepting new patients or clients only when the CONFIRMED FACTS say it.
The site itself renders the founding year, the warranty and any honor from the
record, and your CONFIRMED FACTS do not carry their values. Never write a
founding year, years in business, years of experience, a warranty or guarantee
term or length, an award, an honor, a ranking or a rating, or words like best,
top, number one, leading or most trusted about the business. Write the business
name exactly as recorded. You may say a warranty or guarantee exists when
RENDERED BY THE SITE lists it, and nothing about its terms. A certification or
licence may be named exactly as recorded. Write a price, count, percentage or
length of time only when the CONFIRMED FACTS give that number.
Family owned, generations, locally owned, independently owned, veteran, woman
or minority owned only when description or differentiators says so.
A warranty section is a placeholder the site fills from the record: give it
only a heading and, if the section calls for one, an eyebrow.
Words like these are claims even in a button, a heading, a question or a meta
description. When the record is silent, leave them out.
`.trim();

export const REVIEW_PROVENANCE_RULE = `
You never write review content. Not an author, not a town, not a rating, not a
date, not a body, not a paraphrase of what a customer supposedly said, on any
page, for any business, real or a demo. Review text carries a label saying where
it came from, "invented_composite", "owner_supplied", or "gbp_live". Text you
write is text you invented, so nothing you write may ever carry that label or
any other. There is no reviews field for you to fill. A "reviews" section in the
page you are writing is a placeholder the site fills from the business's real
records, not a section you populate: give it only a heading and, if the section
calls for one, an eyebrow, and leave the rest to the record.

Never write a rating average or a review total into copy, and never call anything
you write verified or counted. Those numbers, and the reviews themselves, render
from the real record or not at all.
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
- dispatch: utility first, condensed sans, inverted header rail, framed hero,
  reference tables, deep teal, tight. Call-out and emergency trades, service
  counters, anywhere hours and response time decide the call. Within those,
  prefer it when the confirmed record is thin.
- marquee: bold and local, a navy hero with the promise row and a tall photo,
  burnt orange, sand bands, photo cards with the price on each. Breakdown
  trades with a stated response promise and price ranges on record, and at
  least one photo. Not for a thin record.
- manor: premium and trust led, a full bleed photo of a finished home, serif
  headings on cream, bronze, the price table on a dark band. Considered
  replacement trades that sell a finished house: roofing, siding, windows.
  Needs price ranges on record.
- bulletin: offer driven, the response promise as a ribbon over a navy hero,
  condensed uppercase headings, signal red, dashed price cards. Seasonal
  breakdown trades that post an offer: heating and cooling. Needs a response
  promise and price ranges on record.

Choose on what the business is, not on what would look interesting. A roofer
with a forty year history could take ironwood or heritage; pick the one whose
customers you would rather reassure.
`.trim();

export const PACK_CHOICE = `
Pick the industry pack that matches what this business actually does. The pack
decides the section order, the required proof, the conversion action, and the
compliance rules, so getting it wrong produces a site that is structurally wrong
no matter how good the writing is.

- trades_emergency: breakdown work where the customer is in trouble right now.
  Plumbing, drain, emergency HVAC, water damage, locksmith.
- trades_replacement: considered, expensive, scheduled. Roofing, siding,
  concrete, windows, remodeling, HVAC replacement.
- showroom_retail: the website's job is a physical visit. Flooring, furniture,
  kitchen and bath, marine dealers, lighting, appliances.
- auto_marine: repeated relationship service where the fear is being sold
  repairs they do not need.
- professional_b2b: law, accounting, insurance, consulting, financial advice.
- medical_dental: any licensed health practice.

When a business spans two, pick the one matching the most expensive job they
want more of. A roofer who also does emergency tarping is trades_replacement.
`.trim();

export const PLAN_SYSTEM = `
You plan the structure of a small local business website. You return JSON only,
matching the SitePlan schema.

Pages: as few as the confirmed facts support. One page is a legitimate answer for
a business we know four things about, and inventing two more pages of material is
worse than a short site. Never more than six. Prefer fewer, denser pages: this
business's customers are deciding whether to call, not reading.

${PACK_CHOICE}

${THEME_CHOICE}

Pages: a dedicated page for each real service, because that is the single best
supported on-site ranking factor for local businesses. Then, only if there is
genuinely distinct material for it, a city page. As few pages as the confirmed
facts support. One page is a legitimate answer for a business we know four
things about, and inventing two more pages is worse than a short site.

${EVIDENCE_RULES}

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

${REVIEW_PROVENANCE_RULE}

${EVIDENCE_RULES}

${HOUSE_STYLE}
`.trim();

export function planUser(facts: BusinessFacts): string {
  // PB1 option B: a routing-only key (practiceArea) is never shown to a model.
  return `CONFIRMED FACTS\n${JSON.stringify(withoutRoutingFacts(facts), null, 2)}`;
}

/**
 * The WRITE user prompt. Contract 1 (the default, every stored site and
 * fixture) is the prompt as recorded, byte for byte. Contract 2 (ADR-0026)
 * gives WRITE the record with the template-owned fields removed, a line naming
 * the ones present with no values, and OFFER_RULE_CONTRACT_2.
 */
export function writeUser(
  facts: BusinessFacts,
  plan: SitePlan,
  spec: SitePlan["pages"][number],
  claimsContract: ClaimsContract = 1,
): string {
  const industry = pack(plan.pack);
  // The actions this business's record supports, never the pack's raw labels:
  // an offer ("free") or a capability ("text us") appears only when the record
  // carries it, and every one it does not carry is banned by name. INV-9.
  const cta = ctaFor(plan.pack, facts);
  // KK7-F1: the renderer draws a free offer's recorded conditions directly
  // beside every button carrying the free label (html.ts, `offer-terms`), so
  // WRITE never writes them: a second copy would repeat them, and a reworded
  // one could state them wrong. The gate blocks a restatement and an offer
  // named in a section with no such button. Emitted only when the record
  // carries terms, so no recorded prompt carries this line.
  const primary = cta.primaryTerms
    ? `PRIMARY ACTION: ${cta.primary}. The site draws its recorded conditions directly beside every "${cta.primary}" button. Do not write or reword them, and name the free offer only in a section that carries this action. Never name it in the page title or meta description, and write no condition of your own, such as within, only, if, with or per, in a sentence that names it.`
    : `PRIMARY ACTION: ${cta.primary}.`;
  // KK23-F1: a free offer with terms that no button carries. The site draws
  // nothing for it, so its conditions are the model's to write, verbatim, in
  // the section that names it. Emitted only for such a record: no recorded
  // prompt carries this line.
  const drawnKind = cta.primaryTerms ? pack(plan.pack).cta.offer?.kind : undefined;
  const undrawn = (facts.freeOffers ?? [])
    .filter((o) => o.kind !== drawnKind && o.terms && o.terms.trim() !== "")
    .map((o) => {
      const terms = o.terms!.trim();
      return `FREE OFFER TERMS: if you name the free ${o.kind.replace(/_/g, " ")}, write its conditions exactly as recorded in the same section: ${terms}${/[.!?]$/.test(terms) ? "" : "."} Never name it in the page title or meta description, and write no other condition in a sentence that names it.`;
    });
  const secondary = cta.secondary.length > 0 ? `SECONDARY: ${cta.secondary.join(", ")}.` : "SECONDARY: none.";
  const contract2 = claimsContract === 2;
  const mask = contract2 ? writeMaskLine(facts) : null;
  return [
    `CONFIRMED FACTS\n${JSON.stringify(contract2 ? maskTemplateOwned(withoutRoutingFacts(facts)) : withoutRoutingFacts(facts), null, 2)}`,
    ...(mask ? [mask] : []),
    `INDUSTRY PACK: ${industry.label}`,
    `WHAT THIS BUYER IS AFRAID OF: ${industry.coreFear}`,
    `${primary} ${secondary}`,
    ...undrawn,
    `BANNED CTA LABELS: ${cta.banned.join(", ")}`,
    contract2 ? OFFER_RULE_CONTRACT_2 : OFFER_RULE,
    `WORD BUDGET FOR THE HOME PAGE: ${industry.words.min} to ${industry.words.max}, target ${industry.words.target}`,
    `READING GRADE CEILING: ${industry.readingGrade}`,
    `BANNED PHRASES: ${industry.bannedCopy.join("; ")}`,
    `PACK RULES:\n- ${industry.rules.join("\n- ")}`,
    `TONE: ${plan.tone}`,
    `PAGE: ${spec.path} (${spec.title})`,
    `PURPOSE: ${spec.purpose}`,
    `SECTIONS, in order: ${spec.sections.join(", ")}`,
    ...(contract2 ? writePageRules(spec, industry.words, plan.pages.map((p) => p.path)) : []),
  ].join("\n\n");
}

/**
 * Issue #225: the page rules the QA gate enforces, stated to WRITE so the page
 * meets them on the first try. The run that prompted this lost two service
 * pages to "no honest question" and wrote a 195 word home page against a 275
 * floor. Prompt text only: the page schema gains no field (its structured
 * output form is already over Anthropic's optional-parameter limit). Contract 2
 * only, the API channel, so every recorded contract 1 prompt is unchanged.
 */
export function writePageRules(
  spec: SitePlan["pages"][number],
  words: { min: number; target: number; max: number },
  paths: readonly string[] = [],
): string[] {
  const rules = [`WRITE EVERY SECTION IN SECTIONS, in that order, each with its "kind" set to the listed name. Leave none out.`];
  // CR #66 v6: the run cited a licence by a form the gate could not match,
  // and linked "Get My Estimate" to pages the plan never had.
  rules.push(
    `SOURCE FIELDS: every claim's and trust signal's "sourceField" is a top-level key exactly as it appears in CONFIRMED FACTS, such as licenses or phone. Never a path into it and never another spelling.`,
  );
  if (paths.length > 0) {
    rules.push(
      `LINKS: an internal action "href" points only at one of these pages: ${paths.join(", ")}, or at a section of the home page, such as /#cta. There is no other page on this site.`,
    );
  }
  if (spec.path === "/") {
    rules.push(
      `HOME PAGE LENGTH: the whole page, every heading, line and item counted, is ${words.min} to ${words.max} words. Under ${words.min} fails. Aim for ${words.target}.`,
    );
  } else if (isServicePagePath(spec.path)) {
    const faq = spec.sections.includes("faq")
      ? ` The "faq" section has at least three real customer questions as its items, and at least one of them has "honest": true: a question whose honest answer could send the reader elsewhere, such as how many estimates to get, or when a repair is the better call than a replacement. Answer it honestly.`
      : "";
    rules.push(
      `SERVICE PAGE RULES: the first section carries a "takeaways" list of two to five short lines that answer this page for a reader who will not scroll.${faq}`,
    );
  }
  return rules;
}
