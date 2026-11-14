import { describe, expect, it } from "vitest";
import { OFFER_RULE, OFFER_RULE_CONTRACT_2, PLAN_SYSTEM, REVIEW_PROVENANCE_RULE, THEME_CHOICE, WRITE_SYSTEM, planUser, writeUser } from "./site";
import { THEME_IDS } from "@/lib/design/themes";
import { BusinessFacts, REVIEW_PROVENANCE, SitePlan } from "@/lib/schemas/site";
import { PACK_IDS } from "@/lib/industry/packs";

/**
 * The planner picks a theme id from prose, so the prose is the enumeration.
 * A theme that exists in THEME_IDS but is missing from THEME_CHOICE can never
 * be chosen, and a name in THEME_CHOICE that is not a real id produces a plan
 * that fails schema validation. Both failures are silent without this test,
 * which is why the drift is asserted rather than reviewed.
 */

/** The ids THEME_CHOICE actually offers, read the way the model reads them. */
function offeredIds(): string[] {
  return THEME_CHOICE.split("\n")
    .map((line) => /^- ([a-z_]+):/.exec(line.trim())?.[1])
    .filter((id): id is string => Boolean(id));
}

describe("THEME_CHOICE", () => {
  it("offers exactly the themes that exist, in no more and no fewer", () => {
    expect(offeredIds().sort()).toEqual([...THEME_IDS].sort());
  });

  it("describes every theme with an audience line, not just a name", () => {
    for (const id of THEME_IDS) {
      const block = THEME_CHOICE.split(/\n- /).find((part) => part.startsWith(`${id}:`));
      expect(block, `${id} has no entry`).toBeDefined();
      expect(block!.trim().length, `${id} entry is too thin to choose on`).toBeGreaterThan(80);
    }
  });

  it("grants the model an id and nothing else, per ADR-0007", () => {
    expect(THEME_CHOICE).toMatch(/you do not choose\s+colors, type, spacing, or layout/);
    expect(THEME_CHOICE).toContain("cannot invent a theme");
  });

  it("reaches the planner's system prompt", () => {
    for (const id of THEME_IDS) {
      expect(PLAN_SYSTEM).toContain(`- ${id}:`);
    }
  });
});

/**
 * The prompt carries the rules a schema cannot: the live provider now sends the
 * zod-derived schema as a tool, but a schema says what a field is, not when it
 * must stay empty, so a rule the prompt never states is a rule the model guesses.
 * Ruling 2026-09-21b, backlog 10l: WRITE may not author review content at all,
 * on any surface, for any business, so this prompt is now a prohibition rather
 * than a labelling rule, and the schema backs it: `Section.reviews` only parses
 * as `undefined`. INV-22.
 */
describe("the review provenance rule", () => {
  it("reaches the writer's system prompt", () => {
    expect(WRITE_SYSTEM).toContain(REVIEW_PROVENANCE_RULE);
  });

  it("states plainly that the writer never authors review content", () => {
    expect(REVIEW_PROVENANCE_RULE).toMatch(/you never write review content/i);
    // \s+ rather than a literal space: the prompt is hand word-wrapped, and a
    // phrase this long is not guaranteed to land on one line.
    expect(REVIEW_PROVENANCE_RULE).toMatch(/text\s+you\s+write\s+is\s+text\s+you\s+invented/i);
  });

  it("names every provenance label so the writer knows none of them are its to use", () => {
    for (const label of REVIEW_PROVENANCE) {
      expect(REVIEW_PROVENANCE_RULE).toContain(label);
    }
  });

  it("tells the writer the reviews section is a placeholder it does not populate", () => {
    expect(REVIEW_PROVENANCE_RULE).toMatch(
      /placeholder\s+the\s+site\s+fills\s+from\s+the\s+business's\s+real\s+records/i,
    );
    expect(REVIEW_PROVENANCE_RULE).toMatch(/never\s+write\s+a\s+rating\s+average\s+or\s+a\s+review\s+total/i);
  });
});

describe("writeUser: the actions come from the record through ctaFor (INV-9)", () => {
  const facts = BusinessFacts.parse({
    tenantId: "00000000-0000-4000-8000-0000000000ab",
    legalName: "Test Co LLC",
    displayName: "Test Co",
    phone: "(313) 555-0100",
  });
  const planFor = (pack: SitePlan["pack"]): SitePlan =>
    SitePlan.parse({
      tone: "plainspoken",
      theme: "foundry",
      pack,
      pages: [{ path: "/", title: "Home", navLabel: "Home", purpose: "Calls", sections: ["hero"] }],
    });
  const prompt = (pack: SitePlan["pack"], f: BusinessFacts = facts) => {
    const plan = planFor(pack);
    return writeUser(f, plan, plan.pages[0]!);
  };
  const line = (text: string, head: string) => text.split("\n").find((l) => l.startsWith(head)) ?? "";

  it("never prints an empty secondary list", () => {
    for (const pack of PACK_IDS) {
      expect(prompt(pack), pack).not.toMatch(/SECONDARY: \./);
      expect(line(prompt(pack), "PRIMARY ACTION:"), pack).toMatch(/SECONDARY: \S/);
    }
    expect(line(prompt("trades_emergency"), "PRIMARY ACTION:")).toBe("PRIMARY ACTION: Call Now. SECONDARY: none.");
  });

  it("offers Text Us only with acceptsTexts, and bans it by name otherwise", () => {
    expect(line(prompt("trades_emergency"), "BANNED CTA LABELS:")).toContain("Text Us");
    const yes = prompt("trades_emergency", { ...facts, acceptsTexts: true });
    expect(line(yes, "PRIMARY ACTION:")).toBe("PRIMARY ACTION: Call Now. SECONDARY: Text Us.");
    expect(line(yes, "BANNED CTA LABELS:")).not.toContain("Text Us");
  });

  it("uses the neutral primary with no free offer on record, and bans the free one", () => {
    expect(line(prompt("trades_replacement"), "PRIMARY ACTION:")).toMatch(/^PRIMARY ACTION: Get My Estimate\. /);
    expect(line(prompt("trades_replacement"), "BANNED CTA LABELS:")).toContain("Get My Free Estimate");
    expect(line(prompt("professional_b2b"), "PRIMARY ACTION:")).toMatch(/^PRIMARY ACTION: Book a Consultation\. /);
    // Named only where it is banned.
    const rest = prompt("professional_b2b").split("\n").filter((l) => !l.startsWith("BANNED CTA LABELS:")).join("\n");
    expect(rest).not.toMatch(/free consultation/i);
  });

  it("uses the free label once the record carries the offer, and never hands WRITE the terms to write", () => {
    const withOffer = { ...facts, freeOffers: [{ kind: "estimate" as const, terms: "For homes within 20 miles of Dearborn." }] };
    const text = prompt("trades_replacement", withOffer);
    expect(line(text, "PRIMARY ACTION:")).toContain("PRIMARY ACTION: Get My Free Estimate.");
    expect(line(text, "PRIMARY ACTION:")).not.toContain("For homes within 20 miles of Dearborn.");
    expect(line(text, "BANNED CTA LABELS:")).not.toContain("Get My Free Estimate");
  });

  it("KK7-F1: the site draws the conditions beside the action, so WRITE is told not to write them", () => {
    const withOffer = { ...facts, freeOffers: [{ kind: "estimate" as const, terms: "For homes within 20 miles of Dearborn." }] };
    const text = prompt("trades_replacement", withOffer);
    expect(line(text, "PRIMARY ACTION:")).toMatch(
      /^PRIMARY ACTION: Get My Free Estimate\. The site draws its recorded conditions directly beside every "Get My Free Estimate" button\. Do not write or reword them, and name the free offer only in a section that carries this action\. /,
    );
    // KK23-F1a and F1b.
    expect(line(text, "PRIMARY ACTION:")).toContain(
      "Never name it in the page title or meta description, and write no condition of your own, such as within, only, if, with or per, in a sentence that names it.",
    );
    expect(text).not.toContain("Write its conditions");
    expect(text).not.toContain("on the same page as the action");
    // With no terms on record the line is the plain one, as every fixture's is.
    expect(line(prompt("trades_replacement", { ...facts, freeOffers: [{ kind: "estimate" as const }] }), "PRIMARY ACTION:")).toMatch(
      /^PRIMARY ACTION: Get My Free Estimate\. SECONDARY:/,
    );
  });

  it("KK23-F1: a free offer with terms and no button gets its own line; none without terms", () => {
    const withInspection = {
      ...facts,
      freeOffers: [
        { kind: "estimate" as const, terms: "For homes within 20 miles of Dearborn." },
        { kind: "inspection" as const, terms: "One per household, with a signed estimate" },
        { kind: "second_opinion" as const },
      ],
    };
    const text = prompt("trades_replacement", withInspection);
    expect(line(text, "FREE OFFER TERMS:")).toBe(
      "FREE OFFER TERMS: if you name the free inspection, write its conditions exactly as recorded in the same section: One per household, with a signed estimate. Never name it in the page title or meta description, and write no other condition in a sentence that names it.",
    );
    expect(text.split("FREE OFFER TERMS:")).toHaveLength(2);
    // The drawn offer's terms stay out of the prompt text beyond the facts.
    expect(line(text, "FREE OFFER TERMS:")).not.toContain("Dearborn");
    expect(prompt("trades_replacement", { ...facts, freeOffers: [{ kind: "inspection" as const }] })).not.toContain("FREE OFFER TERMS:");
    expect(prompt("trades_replacement")).not.toContain("FREE OFFER TERMS:");
  });

  it("carries the offer rule on every page call, free of em dashes", () => {
    for (const pack of PACK_IDS) expect(prompt(pack)).toContain(OFFER_RULE);
    expect(OFFER_RULE).not.toContain("\u2014");
    expect(OFFER_RULE).toMatch(/freeOffers/);
    expect(OFFER_RULE).toMatch(/acceptsTexts/);
    // Ruling kk7: the gate enforces new patients and clients, so the rule names them.
    expect(OFFER_RULE.replace(/\s+/g, " ")).toContain("accepting new patients or clients");
    // Ruling kk7, KK7-H: the heritage and tenure claims the gate enforces.
    const flat = OFFER_RULE.replace(/\s+/g, " ");
    for (const words of ["founding year", "years in business", "family owned", "generations", "locally owned", "veteran", "woman", "minority owned", "an award", "yearFounded"]) {
      expect(flat, words).toContain(words);
    }
    // Ruling kk11: tenure covers years of experience, and an award is named only as the record names it.
    expect(flat).toContain("years in business or years of experience");
    expect(flat).toContain("and name only an award the record names");
  });

  it("prints no offer field for a record that has none, so a stored record's prompt is unchanged by the fields existing", () => {
    const text = prompt("trades_replacement");
    const block = text.slice(0, text.indexOf("\n\nINDUSTRY PACK"));
    expect(block).not.toContain('"freeOffers"');
    expect(block).not.toContain('"acceptsTexts"');
  });
});

/**
 * ADR-0026 decision 3: under claims contract 2, WRITE sees the template-owned
 * fields as present with no values, and OFFER_RULE's heritage sentence becomes
 * the ban. Contract 1 is the recorded prompt, byte for byte.
 */
describe("writeUser under claims contract 2 (ADR-0026)", () => {
  const facts = BusinessFacts.parse({
    tenantId: "00000000-0000-4000-8000-0000000000ac",
    legalName: "Acme Roofing LLC",
    displayName: "Acme Roofing",
    phone: "(313) 555-0100",
    yearFounded: 1998,
    warranty: "10 year workmanship warranty, transferable once",
    jobsCompleted: 1412,
  });
  const plan = SitePlan.parse({
    tone: "plainspoken",
    theme: "foundry",
    pack: "trades_replacement",
    pages: [{ path: "/", title: "Home", navLabel: "Home", purpose: "Calls", sections: ["hero", "warranty"] }],
  });

  it("contract 1 is the default and the recorded prompt, unchanged", () => {
    const one = writeUser(facts, plan, plan.pages[0]!);
    expect(writeUser(facts, plan, plan.pages[0]!, 1)).toBe(one);
    expect(one).toContain("1998");
    expect(one).toContain("10 year workmanship warranty");
    expect(one).toContain(OFFER_RULE);
    expect(one).not.toContain("RENDERED BY THE SITE");
  });

  it("contract 2 gives no template-owned value, names the present ones, and bans restating them", () => {
    const two = writeUser(facts, plan, plan.pages[0]!, 2);
    expect(two).not.toContain("1998");
    expect(two).not.toContain("transferable once");
    expect(two).not.toContain("10 year workmanship warranty");
    expect(two).not.toMatch(/"yearFounded"|"warranty"/);
    expect(two).toContain("RENDERED BY THE SITE, DO NOT RESTATE: founding year, warranty");
    expect(two).toContain(OFFER_RULE_CONTRACT_2);
    expect(two).not.toContain(OFFER_RULE);
    // Everything else the record holds is still given.
    expect(two).toContain("1412");
    expect(two).not.toContain("\u2014");
  });

  it("pins the contract 2 ban's load-bearing sentences", () => {
    const flat = OFFER_RULE_CONTRACT_2.replace(/\s+/g, " ");
    expect(flat).toContain(
      "Never write a founding year, years in business, years of experience, a warranty or guarantee term or length, an award, an honor, a ranking or a rating, or words like best, top, number one, leading or most trusted about the business.",
    );
    expect(flat).toContain("You may say a warranty or guarantee exists when RENDERED BY THE SITE lists it, and nothing about its terms.");
    expect(flat).toContain("A warranty section is a placeholder the site fills from the record");
  });

  it("KK21 recommendations: the business name as recorded, and numbers only from the facts", () => {
    const flat = OFFER_RULE_CONTRACT_2.replace(/\s+/g, " ");
    expect(flat).toContain("Write the business name exactly as recorded.");
    expect(flat).toContain("Write a price, count, percentage or length of time only when the CONFIRMED FACTS give that number.");
    // Contract 1 carries neither: its prompt is the recorded one.
    expect(OFFER_RULE).not.toContain("business name exactly as recorded");
    expect(OFFER_RULE).not.toContain("give that number");
  });
});

/**
 * PB1 option B: practiceArea routes the sale and is never shown to a model.
 * A record carrying it prompts byte for byte as the same record without it.
 */
describe("practiceArea never reaches a prompt (PB1 option B)", () => {
  const facts = BusinessFacts.parse({
    tenantId: "00000000-0000-4000-8000-0000000000b2",
    legalName: "Tally Books LLC",
    displayName: "Tally Books",
    services: [{ name: "Monthly bookkeeping" }],
  });
  const plan = SitePlan.parse({
    tone: "plainspoken",
    theme: "harbor",
    pack: "professional_b2b",
    pages: [{ path: "/", title: "Home", navLabel: "Home", purpose: "Calls", sections: ["hero", "fees"] }],
  });

  it("PLAN and WRITE, under both claims contracts, omit it entirely", () => {
    for (const area of ["law", "bookkeeping", "financial_advice"] as const) {
      const routed = BusinessFacts.parse({ ...facts, practiceArea: area });
      expect(planUser(routed)).toBe(planUser(facts));
      expect(planUser(routed)).not.toContain("practiceArea");
      for (const contract of [1, 2] as const) {
        const text = writeUser(routed, plan, plan.pages[0]!, contract);
        expect(text).toBe(writeUser(facts, plan, plan.pages[0]!, contract));
        expect(text).not.toContain("practiceArea");
        expect(text).not.toContain(`"${area}"`);
      }
    }
  });
});
