import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { isStockError, StockError } from "./errors";
import { fakeStockProvider } from "./fake";
import { solidPng } from "./png";
import {
  assertStorable,
  finishForStorage,
  isStockProvenance,
  parseStockCandidate,
  provenanceFor,
  sniffImageType,
} from "./provenance";
import type { StockCandidate } from "./types";

const RETRIEVED = new Date("2026-09-25T12:00:00.000Z");
const SHA = "a".repeat(64);
const FACTS = { retrievedAt: RETRIEVED, sourceUrl: "https://images.provider-b.example/987654/original.jpeg", sourceSha256: SHA };

/** Unsplash-style duties: hotlink only, credit required, a download trigger that carries the key. */
const hotlinkStyle: StockCandidate = {
  provider: "unsplash",
  providerPhotoId: "abc123",
  photographer: { name: "Test Photographer", profileUrl: "https://provider-a.example/@test" },
  previewUrl: "https://images.provider-a.example/abc123?w=400",
  fullUrl: "https://images.provider-a.example/abc123?w=2560",
  sourcePageUrl: "https://provider-a.example/photos/abc123",
  width: 4000,
  height: 2667,
  license: {
    name: "Provider A License",
    termsUrl: "https://provider-a.example/license",
    termsVersion: "undated",
    termsReadOn: "2026-09-25",
  },
  duties: {
    serve: "hotlink_required",
    attribution: {
      requirement: "required",
      text: "Photo by Test Photographer on Provider A",
      links: [
        { label: "Test Photographer", url: "https://provider-a.example/@test?utm_source=northlight" },
        { label: "Provider A", url: "https://provider-a.example/?utm_source=northlight" },
      ],
    },
    downloadTrigger: { url: "https://api.provider-a.example/photos/abc123/download", method: "GET", authenticated: true },
  },
};

/** Pexels-style duties: served from anywhere, credit requested, no trigger, a terms version. */
const storableStyle: StockCandidate = {
  provider: "pexels",
  providerPhotoId: "987654",
  photographer: { name: "Other Photographer", profileUrl: "https://provider-b.example/@other" },
  previewUrl: "https://images.provider-b.example/987654/small.jpeg",
  fullUrl: "https://images.provider-b.example/987654/original.jpeg",
  sourcePageUrl: "https://provider-b.example/photo/987654",
  width: 3000,
  height: 2000,
  license: {
    name: "Provider B License",
    termsUrl: "https://provider-b.example/license",
    termsVersion: "Last updated: January 1st, 2026",
    termsReadOn: "2026-09-25",
  },
  duties: {
    serve: "either",
    attribution: { requirement: "requested", text: "Photo by Other Photographer from Provider B", links: [] },
    downloadTrigger: null,
  },
};

/** Pixabay-style duties: provider URLs for search display only, store before use, nothing owed. */
const storeOnlyStyle: StockCandidate = {
  ...storableStyle,
  provider: "pixabay",
  providerPhotoId: "555",
  duties: { serve: "store_required", attribution: { requirement: "none" }, downloadTrigger: null },
};

function without(path: string[]): unknown {
  const copy = structuredClone(storableStyle) as unknown as Record<string, unknown>;
  let node = copy;
  for (const key of path.slice(0, -1)) node = node[key] as Record<string, unknown>;
  delete node[path[path.length - 1]!];
  return copy;
}

function refusal(fn: () => unknown): StockError {
  try {
    fn();
  } catch (error) {
    if (isStockError(error)) return error;
    throw error;
  }
  throw new Error("expected a StockError, got none");
}

describe("candidate shape", () => {
  it("expresses Unsplash-style, Pexels-style and Pixabay-style duties without changing the interface", () => {
    for (const candidate of [hotlinkStyle, storableStyle, storeOnlyStyle]) {
      expect(parseStockCandidate(candidate)).toEqual(candidate);
    }
  });

  it("refuses unknown fields rather than carrying them silently", () => {
    const err = refusal(() => parseStockCandidate({ ...storableStyle, rating: 5 }));
    expect(err.kind).toBe("invalid_candidate");
  });

  it("refuses non-https URLs", () => {
    const err = refusal(() => parseStockCandidate({ ...storableStyle, fullUrl: "http://images.provider-b.example/x.jpeg" }));
    expect(err.kind).toBe("invalid_candidate");
    expect(err.message).toContain("fullUrl");
  });
});

describe("provenance record completeness", () => {
  const required: string[][] = [
    ["license"],
    ["license", "name"],
    ["license", "termsUrl"],
    ["license", "termsVersion"],
    ["license", "termsReadOn"],
    ["photographer"],
    ["photographer", "name"],
    ["photographer", "profileUrl"],
    ["providerPhotoId"],
    ["provider"],
    ["sourcePageUrl"],
    ["duties"],
    ["duties", "attribution"],
  ];

  for (const path of required) {
    it(`a candidate missing ${path.join(".")} cannot produce a storable record`, async () => {
      const broken = without(path);
      const err = refusal(() => provenanceFor(broken, FACTS));
      expect(err.kind).toBe("invalid_candidate");
      expect(err.message).toContain(path.join("."));
      // And not through the provider path either, fake included.
      const asFake = { ...(broken as Record<string, unknown>), provider: path[0] === "provider" ? undefined : "fake" };
      await expect(fakeStockProvider().fetchForStorage(asFake as unknown as StockCandidate)).rejects.toSatisfy(
        (e: unknown) => isStockError(e) && e.kind === "invalid_candidate",
      );
    });
  }

  it("refuses blank licence fields, not just missing ones", () => {
    const blank = { ...storableStyle, license: { ...storableStyle.license, name: "   " } };
    expect(refusal(() => provenanceFor(blank, FACTS)).kind).toBe("invalid_candidate");
  });

  it("refuses blank or absent terms_version and terms_read_on: both are required (INV-29, ADR-0020)", () => {
    for (const license of [
      { ...storableStyle.license, termsVersion: "   " },
      { ...storableStyle.license, termsVersion: null },
      { ...storableStyle.license, termsReadOn: "" },
      { ...storableStyle.license, termsReadOn: null },
    ]) {
      const err = refusal(() => provenanceFor({ ...storableStyle, license }, FACTS));
      expect(err.kind).toBe("invalid_candidate");
      expect(err.message).toMatch(/license\.terms(Version|ReadOn)/);
    }
  });

  it("refuses a terms_read_on that is not a real calendar date", () => {
    for (const termsReadOn of ["last Tuesday", "2026-09-25T00:00:00.000Z", "2026-02-30", "25/09/2026"]) {
      const loose = { ...storableStyle, license: { ...storableStyle.license, termsReadOn } };
      expect(refusal(() => provenanceFor(loose, FACTS)).message).toContain("license.termsReadOn");
    }
  });

  it("refuses an invalid retrieval clock", () => {
    expect(refusal(() => provenanceFor(storableStyle, { ...FACTS, retrievedAt: new Date("nope") })).kind).toBe("invalid_candidate");
  });

  it("refuses a missing, blank or non-https source_url, and a source hash that is not hex SHA-256", () => {
    for (const facts of [
      { ...FACTS, sourceUrl: "" },
      { ...FACTS, sourceUrl: "http://images.provider-b.example/987654/original.jpeg" },
      { ...FACTS, sourceUrl: undefined as unknown as string },
      { ...FACTS, sourceSha256: "" },
      { ...FACTS, sourceSha256: "A".repeat(64) },
      { ...FACTS, sourceSha256: "a".repeat(63) },
    ]) {
      const err = refusal(() => provenanceFor(storableStyle, facts));
      expect(err.kind).toBe("invalid_candidate");
      expect(err.message).toMatch(/source(Url|Sha256)/);
    }
  });

  it("never quotes the offending value in the refusal", () => {
    const secretish = { ...storableStyle, license: { ...storableStyle.license, termsUrl: "not a url sk_live_SHOULD_NOT_APPEAR" } };
    expect(refusal(() => provenanceFor(secretish, FACTS)).message).not.toContain("SHOULD_NOT_APPEAR");
  });

  it("mints exactly the fields INV-29 lists for a media row, license naming the provider", () => {
    const record = provenanceFor(storableStyle, FACTS);
    expect({ ...record }).toEqual({
      license: "pexels",
      provider: "pexels",
      providerPhotoId: "987654",
      photographerName: "Other Photographer",
      photographerProfileUrl: "https://provider-b.example/@other",
      sourcePageUrl: "https://provider-b.example/photo/987654",
      licenseName: "Provider B License",
      termsUrl: "https://provider-b.example/license",
      termsVersion: "Last updated: January 1st, 2026",
      termsReadOn: "2026-09-25",
      retrievedAt: "2026-09-25T12:00:00.000Z",
      sourceUrl: "https://images.provider-b.example/987654/original.jpeg",
      sourceSha256: SHA,
      attributionRequirement: "requested",
      attributionText: "Photo by Other Photographer from Provider B",
    });
    expect(Object.isFrozen(record)).toBe(true);
  });

  it("records no owed credit as null", () => {
    const record = provenanceFor(storeOnlyStyle, FACTS);
    expect(record.license).toBe("pixabay");
    expect(record.attributionRequirement).toBe("none");
    expect(record.attributionText).toBeNull();
  });

  it("recognizes only the minted object: a spread copy or a literal is not storable", () => {
    const record = provenanceFor(storableStyle, FACTS);
    expect(isStockProvenance(record)).toBe(true);
    expect(isStockProvenance({ ...record })).toBe(false);
    expect(isStockProvenance(JSON.parse(JSON.stringify(record)))).toBe(false);
    expect(isStockProvenance(null)).toBe(false);
  });
});

describe("storage gate", () => {
  it("refuses to store a hotlink-required provider's photo before any bytes are fetched", () => {
    const err = refusal(() => assertStorable("unsplash", hotlinkStyle));
    expect(err.kind).toBe("storage_forbidden");
    expect(err.providerPhotoId).toBe("abc123");
  });

  it("refuses a candidate handed to the wrong provider", () => {
    expect(refusal(() => assertStorable("fake", storableStyle)).kind).toBe("invalid_candidate");
  });

  it("refuses bytes that are not JPEG, PNG or WebP, whatever the URL says", () => {
    const html = new TextEncoder().encode("<html><script>alert(1)</script></html>");
    const err = refusal(() => finishForStorage({ provider: "pexels", candidate: storableStyle, bytes: html, retrievedAt: RETRIEVED, sourceUrl: FACTS.sourceUrl }));
    expect(err.kind).toBe("malformed_response");
  });

  it("refuses empty bytes", () => {
    const err = refusal(() =>
      finishForStorage({ provider: "pexels", candidate: storableStyle, bytes: new Uint8Array(0), retrievedAt: RETRIEVED, sourceUrl: FACTS.sourceUrl }),
    );
    expect(err.kind).toBe("malformed_response");
  });

  it("returns bytes, sniffed type, hash, source URL and a minted record carrying both", () => {
    const bytes = solidPng(4, 3, { r: 1, g: 2, b: 3 });
    const result = finishForStorage({ provider: "pixabay", candidate: storeOnlyStyle, bytes, retrievedAt: RETRIEVED, sourceUrl: FACTS.sourceUrl });
    expect(result.contentType).toBe("image/png");
    expect(result.sha256).toBe(createHash("sha256").update(bytes).digest("hex"));
    expect(result.sourceUrl).toBe(FACTS.sourceUrl);
    expect(result.provenance.sourceSha256).toBe(result.sha256);
    expect(result.provenance.sourceUrl).toBe(result.sourceUrl);
    expect(isStockProvenance(result.provenance)).toBe(true);
  });
});

describe("sniffImageType", () => {
  it("reads magic bytes for the three allowed types and nothing else", () => {
    expect(sniffImageType(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe("image/jpeg");
    expect(sniffImageType(solidPng(1, 1, { r: 0, g: 0, b: 0 }))).toBe("image/png");
    expect(sniffImageType(new TextEncoder().encode("RIFF\0\0\0\0WEBPVP8 "))).toBe("image/webp");
    expect(sniffImageType(new TextEncoder().encode("GIF89a"))).toBeNull();
    expect(sniffImageType(new TextEncoder().encode("<svg xmlns="))).toBeNull();
    expect(sniffImageType(new Uint8Array(0))).toBeNull();
  });
});
