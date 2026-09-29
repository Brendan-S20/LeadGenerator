import { readdirSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { BusinessFacts } from "./site";
import { SampleBusinessFacts } from "./sample";
import { FREE_OFFER_KINDS } from "@/lib/industry/offers";
import { digestOf, factsDigest } from "@/app/_lib/sites/inputs";
import { fakeDb } from "@/lib/providers/db";
import { setStoreDbForTests } from "@/app/_lib/data-backend";
import { loadProspect, saveProspect } from "@/app/_lib/sites/store";

/**
 * BusinessFacts.freeOffers and BusinessFacts.acceptsTexts. INV-9, docs/07
 * "Offers and capability claims".
 *
 * Both are optional with no default. Absent on a record means no offer and no
 * texts, and a record stored before the fields existed must parse, digest and
 * prompt exactly as it did: promote and the stock takedown compare
 * `factsDigest(record.facts)` with the digest stored at generation, and a
 * default would add a key to every parsed record and refuse every stored site.
 */

// The store under test is the postgres backend against the in-memory fake,
// pinned before any store module reads it, as postgres.test.ts does.
const pinnedBackend = vi.hoisted(() => {
  const previous = process.env.DATA_BACKEND;
  process.env.DATA_BACKEND = "postgres";
  return previous;
});
afterAll(() => {
  if (pinnedBackend === undefined) delete process.env.DATA_BACKEND;
  else process.env.DATA_BACKEND = pinnedBackend;
  setStoreDbForTests(null);
});
beforeEach(() => setStoreDbForTests(fakeDb()));

const FIXTURES = join(process.cwd(), "src/lib/pipeline/__fixtures__");
const rawFacts = (slug: string): unknown => JSON.parse(readFileSync(join(FIXTURES, slug, "facts.json"), "utf8")) as unknown;
const slugs = readdirSync(FIXTURES).filter((s) => existsSync(join(FIXTURES, s, "facts.json")));

const BASE = {
  tenantId: "00000000-0000-4000-8000-0000000000ac",
  legalName: "Test Co LLC",
  displayName: "Test Co",
};

describe("a record without the fields is the record it was", () => {
  it("parses with neither key present", () => {
    for (const slug of slugs) {
      const facts = BusinessFacts.parse(rawFacts(slug));
      expect(Object.keys(facts), slug).not.toContain("freeOffers");
      expect(Object.keys(facts), slug).not.toContain("acceptsTexts");
    }
  });

  it("digests exactly as it did before the fields existed", () => {
    const before = BusinessFacts.omit({ freeOffers: true, acceptsTexts: true });
    expect(slugs.length).toBeGreaterThanOrEqual(8);
    for (const slug of slugs) expect(factsDigest(BusinessFacts.parse(rawFacts(slug))), slug).toBe(digestOf(before.parse(rawFacts(slug))));
  });
});

describe("the fields' shape", () => {
  it("takes every FREE_OFFER_KINDS member, with or without terms", () => {
    const freeOffers = FREE_OFFER_KINDS.map((kind, i) => (i % 2 === 0 ? { kind } : { kind, terms: "For homes in Dearborn." }));
    expect(BusinessFacts.parse({ ...BASE, freeOffers, acceptsTexts: true })).toMatchObject({ freeOffers, acceptsTexts: true });
  });

  it("refuses an unknown kind, terms over 160 characters, and a non-boolean acceptsTexts", () => {
    expect(BusinessFacts.safeParse({ ...BASE, freeOffers: [{ kind: "roof" }] }).success).toBe(false);
    expect(BusinessFacts.safeParse({ ...BASE, freeOffers: [{ kind: "estimate", terms: "x".repeat(161) }] }).success).toBe(false);
    expect(BusinessFacts.safeParse({ ...BASE, freeOffers: [{ kind: "estimate", terms: "x".repeat(160) }] }).success).toBe(true);
    expect(BusinessFacts.safeParse({ ...BASE, acceptsTexts: "yes" }).success).toBe(false);
  });

  it("round-trips through JSON, as jsonb and the files adapter store it, digest included", () => {
    const facts = BusinessFacts.parse({ ...BASE, freeOffers: [{ kind: "estimate", terms: "Within 20 miles." }], acceptsTexts: false });
    const again = BusinessFacts.parse(JSON.parse(JSON.stringify(facts)) as unknown);
    expect(again).toEqual(facts);
    expect(factsDigest(again)).toBe(factsDigest(facts));
  });
});

describe("the postgres prospect store round-trips them (tenants.preview_facts)", () => {
  it("keeps both fields when set", async () => {
    const facts = BusinessFacts.parse({ ...BASE, freeOffers: [{ kind: "inspection", terms: "Roofs only." }], acceptsTexts: true });
    await saveProspect({ slug: "offer-roofing", facts });
    const record = await loadProspect("offer-roofing");
    expect(record?.facts).toEqual(facts);
    expect(factsDigest(record!.facts)).toBe(factsDigest(facts));
  });

  it("adds neither when absent", async () => {
    const facts = BusinessFacts.parse(rawFacts("vandenberg-roofing"));
    await saveProspect({ slug: "vandenberg-roofing", facts });
    const record = await loadProspect("vandenberg-roofing");
    expect(record?.facts).toEqual(facts);
    expect(Object.keys(record!.facts)).not.toContain("freeOffers");
    expect(Object.keys(record!.facts)).not.toContain("acceptsTexts");
  });
});

describe("a sample's offer terms are held to SG3 like every other fact", () => {
  const sample = () => SampleBusinessFacts.parse(rawFacts("wendlecote-plumbing"));

  it("admits plain terms and acceptsTexts", () => {
    const facts = { ...sample(), freeOffers: [{ kind: "estimate" as const, terms: "Homes in Wyandotte only." }], acceptsTexts: true };
    expect(SampleBusinessFacts.safeParse(facts).success).toBe(true);
  });

  it("refuses terms carrying a street address or a credential", () => {
    const street = { ...sample(), freeOffers: [{ kind: "estimate" as const, terms: "At our shop, 1420 Biddle Avenue." }] };
    const credential = { ...sample(), freeOffers: [{ kind: "estimate" as const, terms: "From a licensed plumber." }] };
    expect(SampleBusinessFacts.safeParse(street).success).toBe(false);
    expect(SampleBusinessFacts.safeParse(credential).success).toBe(false);
  });
});
