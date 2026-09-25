import { createHash } from "node:crypto";
import { inflateSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, expectTypeOf, it, vi } from "vitest";
import { isStockError } from "./errors";
import { FAKE_STOCK_LAST_PAGE, FAKE_STOCK_PAGE_SIZE, FAKE_STOCK_RETRIEVED_AT, fakeStockProvider } from "./fake";
import { isStockProvenance, parseStockCandidate } from "./provenance";
import type { StockProvider } from "../types";

/** Reads IHDR and the first pixel of a truecolor PNG. Enough to prove the bytes are what they claim. */
function readPng(bytes: Uint8Array): { width: number; height: number; firstPixel: [number, number, number] } {
  const buf = Buffer.from(bytes);
  expect(buf.subarray(12, 16).toString("ascii")).toBe("IHDR");
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  const idatLength = buf.readUInt32BE(33);
  expect(buf.subarray(37, 41).toString("ascii")).toBe("IDAT");
  const raw = inflateSync(buf.subarray(41, 41 + idatLength));
  expect(raw.length).toBe((width * 3 + 1) * height);
  return { width, height, firstPixel: [raw[1]!, raw[2]!, raw[3]!] };
}

describe("fakeStockProvider", () => {
  const realFetch = globalThis.fetch;
  beforeEach(() => {
    // No network, ever: any fetch from the fake fails the test.
    globalThis.fetch = vi.fn(() => {
      throw new Error("the fake stock provider must not touch the network");
    }) as unknown as typeof fetch;
  });
  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  it("satisfies the StockProvider interface and names itself fake", () => {
    const stock = fakeStockProvider();
    expectTypeOf(stock).toMatchTypeOf<StockProvider>();
    expect(stock.name).toBe("fake");
  });

  it("returns a full page of candidates that pass the candidate gate", async () => {
    const results = await fakeStockProvider().search({ subject: "asphalt shingle roof", orientation: "landscape" });
    expect(results).toHaveLength(FAKE_STOCK_PAGE_SIZE);
    for (const candidate of results) {
      expect(parseStockCandidate(candidate)).toEqual(candidate);
      expect(candidate.provider).toBe("fake");
      expect(candidate.fullUrl.startsWith("https://stock.fake.invalid/")).toBe(true);
      expect(candidate.license.name).toContain("not a licence");
    }
  });

  it("is deterministic: same arguments, same candidates, same order, across instances", async () => {
    const args = { subject: "Kitchen remodel", orientation: "portrait" as const, page: 2 };
    const first = await fakeStockProvider().search(args);
    const second = await fakeStockProvider().search(args);
    expect(second).toEqual(first);
  });

  it("normalizes the subject: case and spacing do not change results", async () => {
    const a = await fakeStockProvider().search({ subject: "  Kitchen   REMODEL ", orientation: "square" });
    const b = await fakeStockProvider().search({ subject: "kitchen remodel", orientation: "square" });
    expect(a).toEqual(b);
  });

  it("varies by subject, orientation and page", async () => {
    const stock = fakeStockProvider();
    const ids = async (subject: string, orientation: "landscape" | "portrait", page = 1) =>
      (await stock.search({ subject, orientation, page })).map((c) => c.providerPhotoId);
    const base = await ids("roof", "landscape");
    expect(await ids("deck", "landscape")).not.toEqual(base);
    expect(await ids("roof", "portrait")).not.toEqual(base);
    expect(await ids("roof", "landscape", 2)).not.toEqual(base);
  });

  it("declares dimensions that match the orientation", async () => {
    const stock = fakeStockProvider();
    const [landscape] = await stock.search({ subject: "x", orientation: "landscape" });
    const [portrait] = await stock.search({ subject: "x", orientation: "portrait" });
    const [square] = await stock.search({ subject: "x", orientation: "square" });
    expect(landscape!.width).toBeGreaterThan(landscape!.height);
    expect(portrait!.height).toBeGreaterThan(portrait!.width);
    expect(square!.width).toBe(square!.height);
  });

  it("returns an empty array past the last page rather than throwing", async () => {
    const results = await fakeStockProvider().search({ subject: "roof", orientation: "landscape", page: FAKE_STOCK_LAST_PAGE + 1 });
    expect(results).toEqual([]);
  });

  it("refuses unusable search arguments with invalid_request", async () => {
    const stock = fakeStockProvider();
    for (const args of [
      { subject: "", orientation: "landscape" as const },
      { subject: "roof", orientation: "diagonal" as unknown as "landscape" },
      { subject: "roof", orientation: "landscape" as const, page: 0 },
      { subject: "roof", orientation: "landscape" as const, page: 1.5 },
      { subject: "x".repeat(121), orientation: "landscape" as const },
    ]) {
      await expect(stock.search(args)).rejects.toSatisfy((e: unknown) => isStockError(e) && e.kind === "invalid_request");
    }
  });

  it("fetchForStorage returns a real PNG at the declared size, hashed, with a minted record", async () => {
    const stock = fakeStockProvider();
    const [candidate] = await stock.search({ subject: "brick patio", orientation: "landscape" });
    const result = await stock.fetchForStorage(candidate!);
    expect(result.contentType).toBe("image/png");
    const png = readPng(result.bytes);
    expect([png.width, png.height]).toEqual([candidate!.width, candidate!.height]);
    expect([result.width, result.height]).toEqual([candidate!.width, candidate!.height]);
    expect(result.sha256).toBe(createHash("sha256").update(result.bytes).digest("hex"));
    expect(isStockProvenance(result.provenance)).toBe(true);
    expect(result.provenance.provider).toBe("fake");
    expect(result.provenance.providerPhotoId).toBe(candidate!.providerPhotoId);
    expect(result.provenance.retrievedAt).toBe(FAKE_STOCK_RETRIEVED_AT);
  });

  it("fetchForStorage is deterministic: same candidate, same bytes and record", async () => {
    const [candidate] = await fakeStockProvider().search({ subject: "fence", orientation: "square" });
    const a = await fakeStockProvider().fetchForStorage(candidate!);
    const b = await fakeStockProvider().fetchForStorage(candidate!);
    expect(a.sha256).toBe(b.sha256);
    expect({ ...a.provenance }).toEqual({ ...b.provenance });
  });

  it("different photos get different colors, so tests can tell them apart", async () => {
    const stock = fakeStockProvider();
    const candidates = await stock.search({ subject: "garage door", orientation: "landscape" });
    const pixels = new Set<string>();
    for (const candidate of candidates) {
      pixels.add(readPng((await stock.fetchForStorage(candidate)).bytes).firstPixel.join(","));
    }
    expect(pixels.size).toBeGreaterThan(1);
  });

  it("uses the injected clock for retrievedAt", async () => {
    const stock = fakeStockProvider({ now: () => new Date("2027-01-02T03:04:05.000Z") });
    const [candidate] = await stock.search({ subject: "roof", orientation: "landscape" });
    expect((await stock.fetchForStorage(candidate!)).provenance.retrievedAt).toBe("2027-01-02T03:04:05.000Z");
  });

  it("refuses a hotlink-required candidate even when it is its own", async () => {
    const stock = fakeStockProvider();
    const [candidate] = await stock.search({ subject: "roof", orientation: "landscape" });
    const hotlink = { ...candidate!, duties: { ...candidate!.duties, serve: "hotlink_required" as const } };
    await expect(stock.fetchForStorage(hotlink)).rejects.toSatisfy((e: unknown) => isStockError(e) && e.kind === "storage_forbidden");
  });

  it("refuses dimensions it will not encode instead of allocating them", async () => {
    const stock = fakeStockProvider();
    const [candidate] = await stock.search({ subject: "roof", orientation: "landscape" });
    const huge = { ...candidate!, width: 12_000 };
    await expect(stock.fetchForStorage(huge)).rejects.toSatisfy((e: unknown) => isStockError(e) && e.kind === "invalid_candidate");
  });

  it("searchPage carries the same candidates, pagination, and no quota or provider link", async () => {
    const stock = fakeStockProvider();
    const args = { subject: "roof", orientation: "landscape" as const, page: 2 };
    const page = await stock.searchPage(args);
    expect(page.candidates).toEqual(await stock.search(args));
    expect(page).toMatchObject({ page: 2, perPage: FAKE_STOCK_PAGE_SIZE, hasNextPage: true, dropped: 0, rateLimit: null, providerLink: null });
    expect((await stock.searchPage({ ...args, page: FAKE_STOCK_LAST_PAGE })).hasNextPage).toBe(false);
  });

  it("honors a smaller perPage and never exceeds its own page size", async () => {
    const stock = fakeStockProvider();
    expect(await stock.search({ subject: "roof", orientation: "landscape", perPage: 1 })).toHaveLength(1);
    expect(await stock.search({ subject: "roof", orientation: "landscape", perPage: 80 })).toHaveLength(FAKE_STOCK_PAGE_SIZE);
  });

  it("records the URL it stands in for as source_url, beside the hash", async () => {
    const stock = fakeStockProvider();
    const [candidate] = await stock.search({ subject: "roof", orientation: "landscape" });
    const result = await stock.fetchForStorage(candidate!);
    expect(result.sourceUrl).toBe(candidate!.fullUrl);
    expect(result.provenance.sourceUrl).toBe(candidate!.fullUrl);
    expect(result.provenance.sourceSha256).toBe(result.sha256);
    expect(result.provenance.license).toBe("fake");
    expect(result.provenance.termsVersion).toBe("fixture-1");
    expect(result.provenance.termsReadOn).toBe("2026-09-25");
  });

  it("never called fetch", async () => {
    const stock = fakeStockProvider();
    const [candidate] = await stock.search({ subject: "roof", orientation: "landscape" });
    await stock.fetchForStorage(candidate!);
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });
});
