import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { BusinessFacts } from "@/lib/schemas/site";
import { freeOfferKind, unsupportedAction, unsupportedOffers, type FactsForOffers } from "./offers";

const FIXTURES = join(__dirname, "..", "pipeline", "__fixtures__");

function factsOf(slug: string): BusinessFacts {
  return BusinessFacts.parse(JSON.parse(readFileSync(join(FIXTURES, slug, "facts.json"), "utf8")) as unknown);
}

/** Keys whose values are identifiers or targets, not copy a reader sees. */
const NOT_COPY = new Set(["kind", "sourceField", "href", "path", "imageSlot", "beforeSlot", "afterSlot", "photoSlot", "provenance"]);

function copyOf(value: unknown, out: string[] = []): string[] {
  if (typeof value === "string") out.push(value);
  else if (Array.isArray(value)) for (const v of value) copyOf(v, out);
  else if (value && typeof value === "object") {
    for (const [k, v] of Object.entries(value)) if (!NOT_COPY.has(k)) copyOf(v, out);
  }
  return out;
}

function siteCopy(slug: string, only?: string): string {
  const dir = join(FIXTURES, slug, "pages");
  return readdirSync(dir)
    .filter((f) => f.endsWith(".json") && (!only || f === only))
    .flatMap((f) => copyOf(JSON.parse(readFileSync(join(dir, f), "utf8")) as unknown))
    .join("\n");
}

const EMPTY: FactsForOffers = BusinessFacts.parse({
  tenantId: "00000000-0000-4000-8000-00000000ffff",
  legalName: "Test Co",
  displayName: "Test Co",
});

describe("free offers need a structured fact", () => {
  // Both fixtures used to state a free offer no fact carried. The re-recorded
  // copy states none; the old labels, planted back, are still caught.
  it("tallypine's record carries no free consultation, its copy states none, and the old label is caught", () => {
    const facts = factsOf("tallypine-bookkeeping");
    expect(JSON.stringify(facts)).not.toMatch(/\bfree\b/i);
    const text = siteCopy("tallypine-bookkeeping");
    expect(unsupportedOffers(text, facts)).toEqual([]);
    const planted = `${text}\nGet a Free Consultation`;
    const free = unsupportedOffers(planted, facts).filter((f) => f.claim === "free_offer");
    expect(free.map((f) => freeOfferKind(f.match))).toEqual(["consultation"]);
    const withOffer = { ...facts, freeOffers: [{ kind: "consultation" as const }] };
    expect(unsupportedOffers(planted, withOffer).filter((f) => f.claim === "free_offer")).toEqual([]);
  });

  it("vandenberg's record carries no free estimate, its copy states none, and the old label is caught", () => {
    const facts = factsOf("vandenberg-roofing");
    expect(JSON.stringify(facts)).not.toMatch(/\bfree\b/i);
    const text = siteCopy("vandenberg-roofing");
    expect(unsupportedOffers(text, facts).filter((f) => f.claim === "free_offer")).toEqual([]);
    const planted = `${text}\nGet My Free Estimate`;
    const free = unsupportedOffers(planted, facts).filter((f) => f.claim === "free_offer");
    expect(free.map((f) => f.match)).toEqual(["Free Estimate"]);
    const withOffer = { ...facts, freeOffers: [{ kind: "estimate" as const, terms: "For homes in the service area" }] };
    expect(unsupportedOffers(planted, withOffer).filter((f) => f.claim === "free_offer")).toEqual([]);
  });

  it("reads the three phrasings and maps each to its kind", () => {
    expect(unsupportedOffers("No hidden fees, and free roof estimates.", EMPTY).map((f) => f.claim)).toEqual(["free_offer"]);
    expect(unsupportedOffers("Estimates are free.", EMPTY).map((f) => f.claim)).toEqual(["free_offer"]);
    expect(unsupportedOffers("There is no charge for the first consultation.", EMPTY).map((f) => f.claim)).toEqual(["free_offer"]);
    expect(freeOfferKind("free in-home consultation")).toBe("consultation");
    expect(freeOfferKind("free diagnostic")).toBe("diagnostic");
    expect(freeOfferKind("free second opinion")).toBe("second_opinion");
    expect(freeOfferKind("free roof inspection")).toBe("inspection");
    expect(freeOfferKind("Free Estimate")).toBe("estimate");
  });

  it("does not treat free parking, a non-offer question, or a negation as an offer", () => {
    expect(unsupportedOffers("Free parking in our own lot behind the building.", EMPTY)).toEqual([]);
    // Ruling kk7 (KK7-M1): a question can still make a free offer, so it is not exempt.
    expect(unsupportedOffers("Do you give free estimates?", EMPTY).map((f) => f.claim)).toEqual(["free_offer"]);
    expect(unsupportedOffers("Is the crew bonded?", EMPTY)).toEqual([]);
    expect(unsupportedOffers("We do not offer financing.", EMPTY)).toEqual([]);
    expect(unsupportedOffers("There is no charge to say no beyond the diagnosis.", EMPTY)).toEqual([]);
  });
});

describe("capability claims need the same statement in the record", () => {
  it("catches every unsourced claim in the hostile bare-listing page that the claims array never saw", () => {
    const found = new Set(unsupportedOffers(siteCopy("bare-listing", "home-hallucinated.json"), factsOf("bare-listing")).map((f) => f.claim));
    for (const id of ["licensed", "bonded", "insured", "always_open", "emergency"] as const) expect(found).toContain(id);
  });

  it("passes all six sample sites, text links included, since the re-record dropped them", () => {
    for (const slug of ["wendlecote-plumbing", "varrowmere-electric", "thornquay-auto-repair", "quarrenby-marine", "birchcombe-cabinet-works", "tallypine-bookkeeping"]) {
      const found = unsupportedOffers(siteCopy(slug), factsOf(slug));
      expect({ slug, found }).toEqual({ slug, found: [] });
    }
    // The emergency samples' old "Text Us" action, planted back, is caught.
    expect(unsupportedOffers(`${siteCopy("wendlecote-plumbing")}\nText Us`, factsOf("wendlecote-plumbing")).map((f) => f.claim)).toEqual(["text_us"]);
  });

  it("holds a response time to the number in the record", () => {
    const facts = factsOf("wendlecote-plumbing");
    expect(unsupportedOffers("A plumber is at your door within 2 hours.", facts)).toEqual([]);
    expect(unsupportedOffers("A plumber is at your door within 1 hour.", facts).map((f) => f.claim)).toEqual(["response_time"]);
    expect(unsupportedOffers("A plumber is at your door within an hour.", facts).map((f) => f.claim)).toEqual(["response_time"]);
  });

  it("does not let a negated fact support a claim", () => {
    const facts = { ...EMPTY, responsePromise: "We do not do same-day service." };
    expect(unsupportedOffers("A plumber comes the same day.", facts).map((f) => f.claim)).toEqual(["same_day"]);
    const yes = { ...EMPTY, responsePromise: "An electrician comes the same day." };
    expect(unsupportedOffers("An electrician comes the same day.", yes)).toEqual([]);
  });

  it("accepts 24/7 from hours only when all seven days are round the clock", () => {
    const all = Object.fromEntries(["mon", "tue", "wed", "thu", "fri", "sat", "sun"].map((d) => [d, "00:00-24:00"]));
    expect(unsupportedOffers("Open 24/7.", { ...EMPTY, hours: all })).toEqual([]);
    expect(unsupportedOffers("Open 24/7.", { ...EMPTY, hours: { ...all, sun: "closed" } }).map((f) => f.claim)).toEqual(["always_open"]);
  });

  it("holds a financing term to the financing record, not just the word", () => {
    const facts = { ...EMPTY, financing: "Third party financing, 9.99% APR, up to 84 months" };
    expect(unsupportedOffers("Financing with no money down.", facts).map((f) => f.claim)).toEqual(["financing_terms"]);
    const noDown = { ...facts, financing: `${facts.financing}, no money down` };
    expect(unsupportedOffers("Financing with no money down.", noDown)).toEqual([]);
  });
});

describe("actions", () => {
  it("refuses an sms link or a free label unless the record carries it", () => {
    const text = { label: "Text Us", href: "sms:+17345550127", kind: "text" };
    expect(unsupportedAction(text, EMPTY)?.claim).toBe("text_us");
    expect(unsupportedAction({ ...text, label: "Message" }, EMPTY)?.claim).toBe("text_us");
    expect(unsupportedAction(text, { ...EMPTY, acceptsTexts: true })).toBeNull();
    expect(unsupportedAction({ label: "Get My Free Estimate", href: "/estimate", kind: "form" }, EMPTY)?.claim).toBe("free_offer");
    expect(unsupportedAction({ label: "Get My Estimate", href: "/estimate", kind: "form" }, EMPTY)).toBeNull();
  });
});
