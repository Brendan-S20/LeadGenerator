/**
 * Fake stock provider. Deterministic, keyless and offline, so dev and the test
 * suite run with no STOCK_API_KEY, mirroring `fakePlacesProvider`.
 *
 * Every candidate names provider `fake`, a fixture licence that says in its
 * own name that it is not a licence, and URLs on the reserved `.invalid` TLD
 * (RFC 2606), which never resolves. The bytes are solid-color PNGs generated
 * in code at the declared size, so nothing binary lives in the repository and
 * downstream size checks (ADR-0019 decision 7 floors) see realistic
 * dimensions. A provenance record from this provider is a test artifact: it
 * must never be persisted outside a test or a scratch database.
 *
 * Deterministic means: the same subject, orientation and page return the same
 * candidates in the same order every time, and the same candidate yields the
 * same bytes. Subject matching is on a normalized form (trimmed, whitespace
 * collapsed, lowercased).
 */

import { StockError } from "./errors";
import { solidPng, type Rgb } from "./png";
import { assertStorable, finishForStorage, parseStockSearchArgs } from "./provenance";
import type { StockCandidate, StockFetchResult, StockOrientation, StockProvider, StockSearchArgs, StockSearchPage } from "./types";

const HOST = "https://stock.fake.invalid";

/** Fixed so the fake's records are reproducible byte for byte; override with `now`. */
export const FAKE_STOCK_RETRIEVED_AT = "2026-09-25T00:00:00.000Z";

export const FAKE_STOCK_LICENSE = {
  name: "Northlight fixture, not a licence",
  termsUrl: `${HOST}/license`,
  termsVersion: "fixture-1",
  termsReadOn: "2026-09-25",
} as const;

/** Candidates per page (at most; a smaller `perPage` is honored), and the last page that has any. */
export const FAKE_STOCK_PAGE_SIZE = 3;
export const FAKE_STOCK_LAST_PAGE = 3;

const SIZES: Readonly<Record<StockOrientation, { width: number; height: number }>> = {
  landscape: { width: 1920, height: 1280 },
  portrait: { width: 1280, height: 1920 },
  square: { width: 1600, height: 1600 },
};

/** Muted, fixed palette. Order matters for determinism. */
const PALETTE: readonly Rgb[] = [
  { r: 0x4a, g: 0x5d, b: 0x6e },
  { r: 0x8c, g: 0x6d, b: 0x4f },
  { r: 0x5b, g: 0x74, b: 0x5a },
  { r: 0x9a, g: 0x8f, b: 0x7c },
  { r: 0x3f, g: 0x48, b: 0x5c },
  { r: 0x7a, g: 0x55, b: 0x50 },
  { r: 0x6b, g: 0x7f, b: 0x86 },
  { r: 0xa4, g: 0x96, b: 0x6b },
];

const PHOTOGRAPHERS: readonly string[] = ["Sample Photographer One", "Sample Photographer Two", "Sample Photographer Three"];

/** FNV-1a, 32 bit. Stable across runs and platforms, which is all a fake needs. */
function fnv1a(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

function normalizeSubject(subject: string): string {
  return subject.trim().replace(/\s+/g, " ").toLowerCase();
}

function hex8(n: number): string {
  return n.toString(16).padStart(8, "0");
}

function colorFor(photoId: string): Rgb {
  return PALETTE[fnv1a(photoId) % PALETTE.length] ?? PALETTE[0]!;
}

function candidateFor(subjectKey: string, orientation: StockOrientation, page: number, index: number): StockCandidate {
  const id = `fake_${hex8(fnv1a(`${subjectKey}|${orientation}`))}_${page}_${index}`;
  const who = (fnv1a(id) % PHOTOGRAPHERS.length) + 1;
  const name = PHOTOGRAPHERS[who - 1] ?? PHOTOGRAPHERS[0]!;
  const profileUrl = `${HOST}/photographers/sample-${who}`;
  const { width, height } = SIZES[orientation];
  return {
    provider: "fake",
    providerPhotoId: id,
    photographer: { name, profileUrl },
    previewUrl: `${HOST}/photos/${id}/preview`,
    fullUrl: `${HOST}/photos/${id}/full`,
    sourcePageUrl: `${HOST}/photos/${id}`,
    width,
    height,
    license: { ...FAKE_STOCK_LICENSE },
    duties: {
      serve: "either",
      attribution: {
        requirement: "requested",
        text: `Sample photo by ${name}`,
        links: [{ label: name, url: profileUrl }],
      },
      downloadTrigger: null,
    },
  };
}

export interface FakeStockOptions {
  /** Clock for `retrievedAt`. Defaults to `FAKE_STOCK_RETRIEVED_AT`. */
  now?: () => Date;
}

export function fakeStockProvider(options: FakeStockOptions = {}): StockProvider {
  const now = options.now ?? (() => new Date(FAKE_STOCK_RETRIEVED_AT));

  async function searchPage(args: StockSearchArgs): Promise<StockSearchPage> {
    const { subject, orientation, page, perPage } = parseStockSearchArgs(args);
    const size = Math.min(perPage ?? FAKE_STOCK_PAGE_SIZE, FAKE_STOCK_PAGE_SIZE);
    const key = normalizeSubject(subject);
    const candidates =
      page > FAKE_STOCK_LAST_PAGE ? [] : Array.from({ length: size }, (_, i) => candidateFor(key, orientation, page, i + 1));
    return {
      candidates,
      page,
      perPage: size,
      totalResults: FAKE_STOCK_PAGE_SIZE * FAKE_STOCK_LAST_PAGE,
      hasNextPage: page < FAKE_STOCK_LAST_PAGE,
      dropped: 0,
      // The fake has no quota and no provider to credit.
      rateLimit: null,
      providerLink: null,
    };
  }

  return {
    name: "fake",

    searchPage,

    async search(args) {
      return (await searchPage(args)).candidates;
    },

    async fetchForStorage(candidate): Promise<StockFetchResult> {
      // Gate first, so an incomplete licence or a hotlink-only candidate is
      // refused before any bytes exist, exactly as the live adapter will.
      const c = assertStorable("fake", candidate);
      let bytes: Uint8Array;
      try {
        bytes = solidPng(c.width, c.height, colorFor(c.providerPhotoId));
      } catch (cause) {
        throw new StockError("invalid_candidate", "Fake stock candidate has dimensions the fake will not encode", {
          providerPhotoId: c.providerPhotoId,
          cause,
        });
      }
      return finishForStorage({ provider: "fake", candidate: c, bytes, retrievedAt: now(), sourceUrl: c.fullUrl });
    },
  };
}
