import { describe, expect, it } from "vitest";
import { fakeStockProvider } from "@/lib/providers/stock";
import { STOCK_SUBJECTS } from "@/lib/industry/stock-subjects";
import {
  StockRecordError,
  fakeStockAllowed,
  libraryInsertFrom,
  meetsStockFloors,
  persistableProvider,
  provenanceProblems,
  stockAttestation,
  stockStoragePath,
  tenantMediaFrom,
} from "./stock-record";
import { pexelsDouble } from "./testing";
import type { StockPhotoRow } from "./stock-tables";

const ID = "3f1c2b7e-5d4a-4c1b-9e8f-0123456789ab";
const PROD_ENV = { NODE_ENV: "production" };
const TEST_ENV = { VITEST: "true" };

async function pexelsFetch(size = { width: 3000, height: 2000 }) {
  const provider = pexelsDouble({ sizes: [size] });
  const [candidate] = await provider.search({ subject: "storm clouds", orientation: "landscape" });
  return provider.fetchForStorage(candidate!);
}

function refusal(fn: () => unknown): string {
  try {
    fn();
  } catch (error) {
    if (error instanceof StockRecordError) return error.refusal;
    throw error;
  }
  throw new Error("expected a refusal");
}

describe("the provider gate (adapter hand-back: fake never persists outside tests)", () => {
  it("persists pexels, refuses unsplash, pixabay and anything else, always", () => {
    expect(persistableProvider("pexels", PROD_ENV)).toBe("pexels");
    for (const p of ["unsplash", "pixabay", "stock", "licensed_stock", ""]) {
      expect(refusal(() => persistableProvider(p, TEST_ENV))).toBe("provider_refused");
    }
  });

  it("refuses fake outside a test run, and allows it only under vitest", () => {
    expect(refusal(() => persistableProvider("fake", PROD_ENV))).toBe("fake_outside_tests");
    expect(refusal(() => persistableProvider("fake", {}))).toBe("fake_outside_tests");
    expect(persistableProvider("fake", TEST_ENV)).toBe("fake");
    expect(fakeStockAllowed({ NODE_ENV: "test" })).toBe(true);
    expect(fakeStockAllowed({ NODE_ENV: "development" })).toBe(false);
  });

  it("a real fake-adapter record is refused outright when the environment is not a test", async () => {
    const provider = fakeStockProvider();
    const [candidate] = await provider.search({ subject: "storm clouds", orientation: "landscape" });
    const result = await provider.fetchForStorage(candidate!);
    expect(refusal(() => libraryInsertFrom(result, { id: ID, pack: "trades_emergency", subjectId: "storm-clouds", env: PROD_ENV }))).toBe(
      "fake_outside_tests",
    );
  });
});

describe("libraryInsertFrom", () => {
  it("maps a minted Pexels record onto every INV-29 field, pending, under its own id", async () => {
    const result = await pexelsFetch();
    const row = libraryInsertFrom(result, { id: ID, pack: "trades_emergency", subjectId: "storm-clouds", env: PROD_ENV });
    const p = result.provenance;
    expect(row).toEqual({
      id: ID,
      provider: "pexels",
      providerPhotoId: p.providerPhotoId,
      pack: "trades_emergency",
      subjectId: "storm-clouds",
      kind: "atmosphere",
      altText: "Dark storm clouds across the sky.",
      contentType: "image/jpeg",
      width: 3000,
      height: 2000,
      providerPageUrl: p.sourcePageUrl,
      photographerName: p.photographerName,
      photographerUrl: p.photographerProfileUrl,
      licenseName: "Pexels License",
      termsUrl: "https://www.pexels.com/terms-of-service/",
      termsVersion: "Last updated: November 15th, 2024",
      termsReadOn: "2026-09-25",
      retrievedAt: "2026-09-25T12:00:00.000Z",
      sourceUrl: p.sourceUrl,
      sourceSha256: result.sha256,
      storagePath: `stock-photos/${ID}/source.jpg`,
    });
    expect(provenanceProblems(row)).toEqual([]);
    expect("status" in row).toBe(false);
  });

  it("refuses a record the adapter did not mint, even a perfect copy", async () => {
    const result = await pexelsFetch();
    const copy = { ...result, provenance: { ...result.provenance } } as typeof result;
    expect(refusal(() => libraryInsertFrom(copy, { id: ID, pack: "trades_emergency", subjectId: "storm-clouds", env: PROD_ENV }))).toBe(
      "not_minted",
    );
  });

  it("refuses a subject off the pack's allowlist, a deferred subject, and another pack's subject", async () => {
    const result = await pexelsFetch();
    const ctx = (pack: "trades_emergency" | "trades_replacement", subjectId: string) => ({ id: ID, pack, subjectId, env: PROD_ENV });
    expect(refusal(() => libraryInsertFrom(result, ctx("trades_emergency", "copper-pipe")))).toBe("subject_not_allowlisted");
    // brushed-steel is reserved for the deferred backdrop kind.
    expect(refusal(() => libraryInsertFrom(result, ctx("trades_emergency", "brushed-steel")))).toBe("subject_not_allowlisted");
    // storm clouds is refused on trades_replacement (the storm-chaser pitch).
    expect(refusal(() => libraryInsertFrom(result, ctx("trades_replacement", "storm-clouds")))).toBe("subject_not_allowlisted");
  });

  it("refuses a source under ADR-0020's floors", async () => {
    for (const size of [
      { width: 2399, height: 1600 },
      { width: 3000, height: 3000 },
      { width: 4200, height: 2000 },
    ]) {
      const result = await pexelsFetch(size);
      expect(refusal(() => libraryInsertFrom(result, { id: ID, pack: "trades_emergency", subjectId: "storm-clouds", env: PROD_ENV }))).toBe(
        "below_floor",
      );
    }
  });

  it("refuses a non-uuid id, because 0011 ties the storage path to it", async () => {
    const result = await pexelsFetch();
    expect(refusal(() => libraryInsertFrom(result, { id: "not-a-uuid", pack: "trades_emergency", subjectId: "storm-clouds", env: PROD_ENV }))).toBe(
      "field_invalid",
    );
  });
});

describe("the floors and the path", () => {
  it("floors: at least 2400 wide, ratio 1.3 to 2.0, inclusive", () => {
    expect(meetsStockFloors(2400, 1846)).toBe(true);
    expect(meetsStockFloors(2600, 2000)).toBe(true);
    expect(meetsStockFloors(4000, 2000)).toBe(true);
    expect(meetsStockFloors(2399, 1800)).toBe(false);
    expect(meetsStockFloors(2600, 2001)).toBe(false);
    expect(meetsStockFloors(4001, 2000)).toBe(false);
    expect(meetsStockFloors(2000, 3000)).toBe(false);
  });

  it("storage path sits under the library id in the stock bucket", () => {
    expect(stockStoragePath(ID, "image/webp")).toBe(`stock-photos/${ID}/source.webp`);
    expect(/^stock-photos\/[0-9a-f-]{36}\//.test(stockStoragePath(ID, "image/png"))).toBe(true);
  });
});

describe("provenanceProblems mirrors media_pexels_provenance", () => {
  const good = {
    provider: "pexels" as const,
    providerPhotoId: "123",
    providerPageUrl: "https://www.pexels.com/photo/123/",
    photographerName: "A Person",
    photographerUrl: "https://www.pexels.com/@a",
    licenseName: "Pexels License",
    termsUrl: "https://www.pexels.com/terms-of-service/",
    termsVersion: "Last updated: November 15th, 2024",
    termsReadOn: "2026-09-25",
    retrievedAt: "2026-09-25T12:00:00.000Z",
    sourceUrl: "https://images.pexels.com/photos/123/x.jpeg",
    sourceSha256: "a".repeat(64),
    storagePath: `stock-photos/${ID}/source.jpg`,
  };

  it("passes a complete row and names each broken field", () => {
    expect(provenanceProblems(good)).toEqual([]);
    const cases: [Partial<typeof good>, string][] = [
      [{ providerPhotoId: " " }, "providerPhotoId"],
      [{ providerPageUrl: "https://example.com/photo/123" }, "providerPageUrl"],
      [{ photographerUrl: "http://www.pexels.com/@a" }, "photographerUrl"],
      [{ sourceUrl: "https://www.pexels.com/photo/123.jpeg" }, "sourceUrl"],
      [{ termsUrl: "https://www.pexels.com/license/" }, "termsUrl"],
      [{ licenseName: "Unsplash License" }, "licenseName"],
      [{ sourceSha256: "A".repeat(64) }, "sourceSha256"],
      [{ termsReadOn: "25 September 2026" }, "termsReadOn"],
      [{ storagePath: "owner-photos/x/y.jpg" }, "storagePath"],
      [{ termsVersion: "" }, "termsVersion"],
    ];
    for (const [patch, name] of cases) expect(provenanceProblems({ ...good, ...patch }), name).toEqual([name]);
  });
});

describe("tenantMediaFrom", () => {
  const approved: StockPhotoRow = {
    id: ID,
    provider: "pexels",
    providerPhotoId: "123",
    pack: "trades_emergency",
    subjectId: "storm-clouds",
    kind: "atmosphere",
    altText: "Dark storm clouds across the sky.",
    contentType: "image/jpeg",
    width: 3000,
    height: 2000,
    providerPageUrl: "https://www.pexels.com/photo/123/",
    photographerName: "A Person",
    photographerUrl: "https://www.pexels.com/@a",
    licenseName: "Pexels License",
    termsUrl: "https://www.pexels.com/terms-of-service/",
    termsVersion: "Last updated: November 15th, 2024",
    termsReadOn: "2026-09-25",
    retrievedAt: "2026-09-25T12:00:00.000Z",
    sourceUrl: "https://images.pexels.com/photos/123/x.jpeg",
    sourceSha256: "b".repeat(64),
    storagePath: `stock-photos/${ID}/source.jpg`,
    status: "approved",
    reviewedAt: "2026-09-25T13:00:00.000Z",
    reviewedBy: "Brendan Operator",
    reviewAttestation: "attested",
    withdrawnAt: null,
    withdrawnBy: null,
    createdAt: "2026-09-25T12:00:01.000Z",
  };

  it("copies the whole record, review fields included, with the one credit template", () => {
    const media = tenantMediaFrom(approved, PROD_ENV);
    expect(media).toMatchObject({
      license: "pexels",
      stockPhotoId: ID,
      storagePath: approved.storagePath,
      altText: approved.altText,
      attribution: "Photo by A Person on Pexels",
      reviewStatus: "approved",
      reviewedAt: approved.reviewedAt,
      reviewedBy: approved.reviewedBy,
      termsReadOn: "2026-09-25",
      sourceSha256: approved.sourceSha256,
    });
  });

  it("refuses anything not approved (bound 7)", () => {
    for (const status of ["pending", "rejected", "withdrawn"] as const) {
      expect(refusal(() => tenantMediaFrom({ ...approved, status }, PROD_ENV))).toBe("not_approved");
    }
  });
});

describe("the attestation", () => {
  it("names the operator, every trade in the pack, each bound 3 bar, and the alt", () => {
    const text = stockAttestation("trades_emergency", "Brendan Operator", "Dark storm clouds across the sky.");
    expect(text).toContain("I, Brendan Operator,");
    for (const trade of ["Plumbing", "Drain cleaning", "Emergency HVAC", "Water damage", "Locksmith"]) expect(text).toContain(trade);
    for (const bar of ["identifiable person", "trademark, logo, brand or lettering", "building, home or storefront", "finished result", "before or an after", "work of art"]) {
      expect(text).toContain(bar);
    }
    expect(text).toContain('"Dark storm clouds across the sky."');
  });

  it("every atmosphere subject on every pack yields an attestation", () => {
    for (const [pack, list] of Object.entries(STOCK_SUBJECTS)) {
      for (const s of list.subjects.filter((x) => x.eligibleKinds.includes("atmosphere"))) {
        expect(stockAttestation(pack as keyof typeof STOCK_SUBJECTS, "A B", s.alt).length).toBeGreaterThan(200);
      }
    }
  });
});
