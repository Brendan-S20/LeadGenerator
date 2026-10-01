import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { BusinessFacts, ROUTING_ONLY_FACT_KEYS } from "@/lib/schemas/site";
import { checkoutRefusal, loadFactsGate } from "@/app/_lib/accounts/fact-confirm";
import { CONFIRMABLE_FACT_KEYS, confirmationRows, currentConfirmation, factValueDigest, type AttestationStore, type FactAttestationRecord } from "./attestations";
import { paidFactsRefusal } from "./facts-confirmed";
import { factsDigest } from "./inputs";
import type { ServedSite } from "./store";

/**
 * docs/03 ruling kk27, item 4: `factsDigest` leaves out ROUTING_ONLY_FACT_KEYS
 * (practiceArea). It routes a sale and is on no page, so setting it must not
 * put a served site out of date or cost a regenerate.
 *
 *   1. A record without the area keeps a byte-identical digest: every
 *      fixture's digest, taken before the change, pinned here.
 *   2. A change to the area alone still voids the owner's confirmation once
 *      the area is confirmable (the release on, forced here through the
 *      injectable key list): the confirmation's per-fact value digest no
 *      longer matches, so checkout and KK6-F5 both refuse, though the facts
 *      version did not move.
 */

const FIXTURES = join(process.cwd(), "src/lib/pipeline/__fixtures__");
const BEFORE: Record<string, string> = {
  "bare-listing": "76eea209d85009de03e2acb57f561303563dd6382e3ed8bf026205ffb0ef836b",
  "birchcombe-cabinet-works": "2bcfb6e84645d332ed4a045e8684e32a0934e3da041e4047d61e1a93f8e83aa3",
  "quarrenby-marine": "dd4b68828bfb909e1a34f8f82ddc767a859b31800751902c397b5adf63ddff95",
  "tallypine-bookkeeping": "af529c23db65c43b55279ad4a798742ee56c7a561205d502cf3aa591900b4b92",
  "thornquay-auto-repair": "43409a7f1963f514328d91f8af82f84070e4c90599f08df864d1506896ce9aeb",
  "vandenberg-roofing": "9ca2e54e97124ff0007c4c20a9d9cb7248ba4ad343ada705aca8b0878cbb5b21",
  "varrowmere-electric": "bb944bce5e9c07b0bf7b4939ae353fde82a18423ca6ced0953a3c7d210de2878",
  "wendlecote-plumbing": "d05868b16cc77161c3f2549deecf550bbfcbe1bd460ed017902f0e4ac5dd7ac3",
};
const read = (name: string) => BusinessFacts.parse(JSON.parse(readFileSync(join(FIXTURES, name, "facts.json"), "utf8")) as unknown);

describe("factsDigest leaves the routing-only keys out", () => {
  it("is byte-identical for every fixture record (none carries an area)", () => {
    for (const [name, digest] of Object.entries(BEFORE)) expect(factsDigest(read(name)), name).toBe(digest);
  });

  it("a practice area, set or changed, moves no digest", () => {
    expect(ROUTING_ONLY_FACT_KEYS).toEqual(["practiceArea"]);
    const base = read("tallypine-bookkeeping");
    for (const area of ["bookkeeping", "law", "consulting"] as const) {
      expect(factsDigest({ ...base, practiceArea: area }), area).toBe(BEFORE["tallypine-bookkeeping"]);
    }
  });

  it("any other fact still moves it", () => {
    const base = read("vandenberg-roofing");
    expect(factsDigest({ ...base, phone: "(313) 555-0199" })).not.toBe(BEFORE["vandenberg-roofing"]);
  });
});

describe("with the area confirmable (release forced on), a change to it alone voids the confirmation", () => {
  const RELEASE_ON_KEYS: readonly string[] = [...CONFIRMABLE_FACT_KEYS, ...ROUTING_ONLY_FACT_KEYS];
  const SLUG = "tallypine-firm";
  const bookkeeping: BusinessFacts = { ...read("tallypine-bookkeeping"), practiceArea: "bookkeeping" };
  const law: BusinessFacts = { ...bookkeeping, practiceArea: "law" };
  const version = factsDigest(bookkeeping);
  const confirmation = (): FactAttestationRecord[] => {
    const rows = confirmationRows({ facts: bookkeeping, factsVersion: version, actor: "acct_t", wording: "w" }, "11111111-1111-4111-8111-111111111111");
    const area = { ...rows[0]!, field: "practiceArea" as never, confirmedValueSha256: factValueDigest("bookkeeping") };
    return [...rows, area].map((r, i) => ({ ...r, id: `row-${i}` }));
  };
  const store = (rows: FactAttestationRecord[]): AttestationStore =>
    ({ attestations: { listBySlug: async () => rows }, corrections: { listBySlug: async () => [] } }) as unknown as AttestationStore;
  const served = { ref: "r", pages: {}, generation: {}, inputs: { factsSha256: version } } as unknown as ServedSite;

  it("the version does not move, and the confirmation stands for the area it named", () => {
    expect(factsDigest(law)).toBe(version);
    expect(currentConfirmation(confirmation(), bookkeeping, version, RELEASE_ON_KEYS)).not.toBeNull();
    expect(currentConfirmation(confirmation(), law, version, RELEASE_ON_KEYS)).toBeNull();
  });

  it("checkout refuses: the gate reads needs_confirmation for the changed area", async () => {
    const gate = await loadFactsGate(SLUG, {
      enabled: true,
      store: store(confirmation()),
      loadProspect: async () => ({ slug: SLUG, facts: law }),
      readServedSite: async () => served,
      confirmableKeys: RELEASE_ON_KEYS,
    });
    expect(gate.kind).toBe("needs_confirmation");
    expect(checkoutRefusal(gate)).toBe("facts_unconfirmed");
    const before = await loadFactsGate(SLUG, {
      enabled: true,
      store: store(confirmation()),
      loadProspect: async () => ({ slug: SLUG, facts: bookkeeping }),
      readServedSite: async () => served,
      confirmableKeys: RELEASE_ON_KEYS,
    });
    expect(before.kind).toBe("confirmed");
  });

  it("KK6-F5 refuses a paid rebuild of the changed area", async () => {
    const deps = { enabled: true, subscriptionState: async () => "active" as const, store: store(confirmation()), confirmableKeys: RELEASE_ON_KEYS };
    expect(await paidFactsRefusal(SLUG, bookkeeping, deps)).toBeNull();
    expect(await paidFactsRefusal(SLUG, law, deps)).toBe("facts_unconfirmed");
  });
});
