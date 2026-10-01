import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  BusinessFacts,
  PRACTICE_AREAS,
  PRACTICE_AREAS_HELD_FROM_SALE,
  PracticeArea,
  ROUTING_ONLY_FACT_KEYS,
  withoutRoutingFacts,
} from "./site";
import { ROUTING_ONLY_KEYS } from "@/lib/industry/offers";
import { pack } from "@/lib/industry/packs";

/**
 * PB1 option B (docs/03 rulings kk22 PB1, kk23 PB1b): an owner-confirmed
 * practice area routes the sale hold, which refuses law, insurance and
 * financial advice and releases the rest. It is never a fact the site states.
 */

const FIXTURES = join(process.cwd(), "src/lib/pipeline/__fixtures__");
const base = { tenantId: "00000000-0000-4000-8000-0000000000b1", legalName: "Tally Books LLC", displayName: "Tally Books" };

describe("practiceArea (PB1 option B)", () => {
  it("is a closed enum of six areas, and the held list is law, insurance and financial advice", () => {
    expect(PRACTICE_AREAS).toEqual(["law", "accounting", "bookkeeping", "insurance", "financial_advice", "consulting"]);
    expect(PRACTICE_AREAS_HELD_FROM_SALE).toEqual(["law", "insurance", "financial_advice"]);
    const released = PRACTICE_AREAS.filter((a) => !(PRACTICE_AREAS_HELD_FROM_SALE as readonly string[]).includes(a));
    expect(released).toEqual(["accounting", "bookkeeping", "consulting"]);
  });

  it("covers every example the professional_b2b pack names", () => {
    for (const example of pack("professional_b2b").examples) {
      expect(PracticeArea.safeParse(example.toLowerCase().replace(/\s+/g, "_")).success, example).toBe(true);
    }
  });

  it("is optional with no default, and refuses anything off the list", () => {
    const parsed = BusinessFacts.parse(base);
    expect("practiceArea" in parsed).toBe(false);
    expect(BusinessFacts.parse({ ...base, practiceArea: "bookkeeping" }).practiceArea).toBe("bookkeeping");
    for (const bad of ["Law", "medicine", "", "financial advice"]) {
      expect(BusinessFacts.safeParse({ ...base, practiceArea: bad }).success, bad).toBe(false);
    }
  });

  it("is absent on every fixture, so each parses to exactly the record it was", () => {
    for (const dir of readdirSync(FIXTURES)) {
      const file = join(FIXTURES, dir, "facts.json");
      if (!existsSync(file)) continue;
      const raw = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
      expect("practiceArea" in raw, dir).toBe(false);
      expect("practiceArea" in BusinessFacts.parse(raw), dir).toBe(false);
    }
  });

  it("is routing only: removed from what a model reads, and the offer scan's copy of the list agrees", () => {
    expect(ROUTING_ONLY_FACT_KEYS).toEqual(["practiceArea"]);
    expect([...ROUTING_ONLY_KEYS]).toEqual([...ROUTING_ONLY_FACT_KEYS]);
    const facts = BusinessFacts.parse({ ...base, practiceArea: "law" });
    const stripped = withoutRoutingFacts(facts);
    expect("practiceArea" in stripped).toBe(false);
    expect(facts.practiceArea).toBe("law");
    expect(withoutRoutingFacts(BusinessFacts.parse(base))).toEqual(BusinessFacts.parse(base));
  });
});
