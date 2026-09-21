import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { formatHits, scanText, scanTree, type MarkerClass } from "../compliance/maps-content-scan";
import { fixtureProofFiles, loadFixtureProof, parseFixtureProof } from "./fixture-proof";
import { FixtureProofFeed, ProofFeed, Review, SitePage } from "@/lib/schemas/site";
import { readFileSync, readdirSync } from "node:fs";

/**
 * The fixture and handoff provenance gate.
 *
 * INV-21: a Places value never persists to disk. INV-22: a preview is seeded
 * only from non-Google sources. The handoff channel writes prompts to
 * `out/handoff/` and records fixtures into `__fixtures__/`, which is committed,
 * so a single real prospect round with Places derived facts would store,
 * transmit and reshare Google Maps Content.
 *
 * Nothing in this file carries a real marker into a real fixture. Positive
 * cases are inline strings and a temp directory outside the repository.
 */

const REPO_ROOT = join(__dirname, "..", "..", "..");
const FIXTURES = join(REPO_ROOT, "src", "lib", "pipeline", "__fixtures__");
const HANDOFF = join(REPO_ROOT, "out", "handoff");
const PROSPECTS = join(REPO_ROOT, "data", "prospects");
const SITES = join(REPO_ROOT, "data", "sites");

function classes(text: string): MarkerClass[] {
  return scanText(text, "inline.json").map((h) => h.markerClass);
}

describe("maps content scan, marker classes caught", () => {
  it("catches a ChIJ prefixed place id", () => {
    expect(classes(`{ "id": "ChIJN1t_tDeuEmsRUsoyG83frY4" }`)).toContain("place_id");
  });

  it("catches an assignment to a place id key even when the value is opaque", () => {
    expect(classes(`{ "place_id": "EiQ2MSBQaXR0IFN0" }`)).toContain("place_id");
    expect(classes(`const placeId = "opaque-token-value";`)).toContain("place_id");
  });

  it("catches the places resource name form", () => {
    expect(classes(`{ "name": "places/ChIJj61dQgK6j4AR4GeTYWZsKWw" }`)).toContain(
      "places_resource_name",
    );
    expect(classes(`GET https://places.googleapis.com/v1/places/QmFzZTY0SWQ`)).toContain(
      "places_resource_name",
    );
  });

  it("catches maps.google.com and google.com/maps URIs", () => {
    expect(classes(`"profileUrl": "https://maps.google.com/?cid=17925...`)).toContain("maps_uri");
    expect(classes(`See https://www.google.com/maps/place/Some+Roofer`)).toContain("maps_uri");
    expect(classes(`https://maps.google.co.uk/?q=x`)).toContain("maps_uri");
    expect(classes(`https://maps.app.goo.gl/abc123`)).toContain("maps_uri");
  });

  it("catches the googleMapsUri field in any spelling", () => {
    expect(classes(`{ "googleMapsUri": "redacted" }`)).toContain("google_maps_uri_field");
    expect(classes(`{ "google_maps_uri": "redacted" }`)).toContain("google_maps_uri_field");
  });

  it("catches photo_reference and photoReference", () => {
    expect(classes(`{ "photo_reference": "AcJnMuE..." }`)).toContain("photo_reference");
    expect(classes(`{ "photoReference": "AcJnMuE..." }`)).toContain("photo_reference");
  });

  it("catches a photos resource reference", () => {
    expect(
      classes(`"name": "photos/AcJnMuEqbGJn0Xo1LFhs9nkV7PxNwHqKpZmT4bQ2LdWc"`),
    ).toContain("photos_resource_name");
  });

  it("catches an adjacent latitude and longitude pair on one line", () => {
    expect(classes(`{ "loc": [42.4342512, -82.9036117] }`)).toContain("lat_lng_pair");
  });

  it("catches a coordinate pair split across pretty printed JSON lines", () => {
    const text = `{
  "location": {
    "latitude": 42.4342,
    "longitude": -82.9036
  }
}`;
    expect(classes(text)).toContain("lat_lng_pair");
  });

  it("catches a low precision pair when a geo keyword names it", () => {
    expect(classes(`lat=42.4, lng=-82.9`)).toContain("lat_lng_pair");
  });

  it("catches every marker class at least once across the suite", () => {
    const covered = new Set<MarkerClass>([
      ...classes(`ChIJN1t_tDeuEmsRUsoyG83frY4`),
      ...classes(`places/QmFzZTY0SWQ`),
      ...classes(`https://maps.google.com/?cid=1`),
      ...classes(`"googleMapsUri": "x"`),
      ...classes(`"photo_reference": "x"`),
      ...classes(`"name": "photos/AcJnMuEqbGJn0Xo1LFhs9nkV7PxNwHqKpZmT4bQ2LdWc"`),
      ...classes(`[42.4342512, -82.9036117]`),
    ]);
    expect([...covered].sort()).toEqual([
      "google_maps_uri_field",
      "lat_lng_pair",
      "maps_uri",
      "photo_reference",
      "photos_resource_name",
      "place_id",
      "places_resource_name",
    ]);
  });
});

describe("maps content scan, things that must not trip it", () => {
  it("ignores a lone price", () => {
    expect(classes(`"financing": "9.99% APR, up to 84 months, no money down"`)).toEqual([]);
    expect(classes(`The repair ran $1,240.50 with tax.`)).toEqual([]);
  });

  it("ignores a pair of two decimal money figures", () => {
    expect(classes(`{ "low": 11.50, "high": 19.75 }`)).toEqual([]);
  });

  it("ignores measurements and ratings", () => {
    expect(classes(`Clipped by 4.3px at the fold, rating 4.7 from 87 reviews.`)).toEqual([]);
    expect(classes(`Reading grade 4.6 at 566 words, CLS 0.0 and TBT 0.0`)).toEqual([]);
  });

  it("ignores ISO timestamps", () => {
    expect(classes(`{ "updatedAt": "2026-09-20T20:44:38.397Z" }`)).toEqual([]);
  });

  it("ignores legal citations on adjacent lines", () => {
    const text = `- Licensed name and number required. R 338.1532(1)
- No contingent bonus offers. R 338.1532(2)
- Monthly payment figures trigger Regulation Z. 12 CFR 1026.24(d)`;
    expect(classes(text)).toEqual([]);
  });

  it("ignores prose that merely names the banned fields", () => {
    expect(classes(`Never write a place_id or a photo reference into a fixture.`)).toEqual([]);
  });

  it("ignores a semantic version pair", () => {
    expect(classes(`playwright 1.63.0 and vitest 2.1.0`)).toEqual([]);
  });
});

describe("the committed fixture tree is clean", () => {
  const hits = scanTree(FIXTURES, REPO_ROOT);

  it("carries no Google Maps content marker", () => {
    expect(hits.length === 0 || formatHits(hits)).toBe(true);
  });
});

describe("the handoff output directory is clean when it exists", () => {
  const hits = scanTree(HANDOFF, REPO_ROOT);

  it("carries no Google Maps content marker", () => {
    expect(hits.length === 0 || formatHits(hits)).toBe(true);
  });
});

describe("the generate-on-request stores are clean when they exist", () => {
  // data/prospects is hand-seeded exactly the way a fixture is, and data/sites
  // carries whatever the prospect record held, rendered. Same human-error
  // surface as the fixture tree, same scan. Compliance advisory, 2026-09-21.
  it("data/prospects carries no Google Maps content marker", () => {
    const hits = scanTree(PROSPECTS, REPO_ROOT);
    expect(hits.length === 0 || formatHits(hits)).toBe(true);
  });

  it("data/sites carries no Google Maps content marker", () => {
    const hits = scanTree(SITES, REPO_ROOT);
    expect(hits.length === 0 || formatHits(hits)).toBe(true);
  });
});

describe("the failure message", () => {
  const dir = mkdtempSync(join(tmpdir(), "northlight-provenance-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it("names the file, the line, the class, and cites both invariants", () => {
    mkdirSync(join(dir, "seeded-prospect"), { recursive: true });
    writeFileSync(
      join(dir, "seeded-prospect", "facts.json"),
      `{
  "displayName": "Seeded Test Business",
  "placeReference": "ChIJN1t_tDeuEmsRUsoyG83frY4",
  "googleMapsUri": "https://maps.google.com/?cid=00000000000000000",
  "location": { "latitude": 42.4342512, "longitude": -82.9036117 }
}
`,
    );
    const hits = scanTree(dir, dir);
    expect(hits.length).toBeGreaterThanOrEqual(4);
    expect(hits[0]?.file).toBe("seeded-prospect/facts.json");
    expect(hits.map((h) => h.line)).toContain(3);
    const message = formatHits(hits);
    expect(message).toContain("seeded-prospect/facts.json:3");
    expect(message).toContain("[place_id]");
    expect(message).toContain("[maps_uri]");
    expect(message).toContain("[google_maps_uri_field]");
    expect(message).toContain("[lat_lng_pair]");
    expect(message).toContain("INV-21");
    expect(message).toContain("INV-22");
  });

  it("walks recursively and reads every extension", () => {
    mkdirSync(join(dir, "nested", "deeper"), { recursive: true });
    writeFileSync(join(dir, "nested", "deeper", "01-plan.prompt.md"), "places/QmFzZTY0SWQ\n");
    writeFileSync(join(dir, "nested", "deeper", "answer.sh"), "# photo_reference\n");
    writeFileSync(join(dir, "nested", "deeper", "notes"), "https://maps.google.com/?cid=1\n");
    const hits = scanTree(join(dir, "nested"), dir);
    expect(hits.map((h) => h.markerClass).sort()).toEqual([
      "maps_uri",
      "photo_reference",
      "places_resource_name",
    ]);
  });

  it("returns no hits for a directory that does not exist", () => {
    expect(scanTree(join(dir, "absent"), dir)).toEqual([]);
  });
});

/**
 * The declared-provenance half of INV-22.
 *
 * The scan above catches shapes. A copied review body is ordinary prose and no
 * pattern separates it from invented prose, so that half is carried by a
 * declared label, and the label has to be the kind of thing a parser can refuse.
 * `platform: "google"` was not: it named a surface, not an origin, and three
 * sentences we wrote ourselves sat behind it for a month.
 */
const BODY = "They showed up when they said they would and the price held.";
const base = { author: "Dale R.", town: "St. Clair Shores", rating: 5, body: BODY };

describe("a review declares where its text came from", () => {
  it("rejects a review with no provenance", () => {
    expect(Review.safeParse(base).success).toBe(false);
  });

  it("rejects platform standing in for a provenance claim", () => {
    expect(Review.safeParse({ ...base, platform: "google" }).success).toBe(false);
    expect(
      Review.safeParse({ ...base, provenance: "invented_composite", platform: "google" }).success,
    ).toBe(false);
  });

  it("rejects a provenance outside the three the ruling allows", () => {
    expect(Review.safeParse({ ...base, provenance: "scraped" }).success).toBe(false);
    expect(Review.safeParse({ ...base, provenance: "yelp" }).success).toBe(false);
  });

  it("accepts invented composite text with no fetch and no surface attached", () => {
    expect(Review.safeParse({ ...base, provenance: "invented_composite" }).success).toBe(true);
  });

  it("rejects a fetch date on text nobody fetched", () => {
    expect(
      Review.safeParse({ ...base, provenance: "invented_composite", fetchedAt: "2026-09-20" })
        .success,
    ).toBe(false);
    expect(
      Review.safeParse({ ...base, provenance: "owner_supplied", fetchedAt: "2026-09-20" }).success,
    ).toBe(false);
  });

  it("accepts owner supplied text and dates it by the supply, not by a fetch", () => {
    expect(
      Review.safeParse({ ...base, provenance: "owner_supplied", suppliedOn: "2026-08-14" }).success,
    ).toBe(true);
  });

  it("requires the fetch date on live Business Profile content, because the purge clock keys on it", () => {
    expect(Review.safeParse({ ...base, provenance: "gbp_live" }).success).toBe(false);
    expect(
      Review.safeParse({ ...base, provenance: "gbp_live", fetchedAt: "2026-09-21" }).success,
    ).toBe(true);
  });
});

describe("a proof feed's aggregates follow its bodies", () => {
  it("refuses a rating or a count with no provenance of its own", () => {
    expect(ProofFeed.safeParse({ averageRating: 4.7, reviews: [] }).success).toBe(false);
    expect(ProofFeed.safeParse({ reviewCount: 87, reviews: [] }).success).toBe(false);
    expect(
      ProofFeed.safeParse({
        averageRating: 4.7,
        reviewCount: 87,
        aggregateProvenance: "invented_composite",
        reviews: [],
      }).success,
    ).toBe(true);
  });

  it("refuses a fetch date and a profile link on a feed with nothing live in it", () => {
    const invented = { aggregateProvenance: "invented_composite" as const, averageRating: 4.7 };
    expect(ProofFeed.safeParse({ ...invented, fetchedAt: "2026-09-20" }).success).toBe(false);
    expect(ProofFeed.safeParse({ ...invented, profileUrl: "https://example.com/x" }).success).toBe(
      false,
    );
  });

  it("allows both once the feed is live, which is the only case where either is true", () => {
    expect(
      ProofFeed.safeParse({
        aggregateProvenance: "gbp_live",
        averageRating: 4.7,
        reviewCount: 87,
        fetchedAt: "2026-09-21",
        reviews: [{ ...base, provenance: "gbp_live", fetchedAt: "2026-09-21" }],
      }).success,
    ).toBe(true);
  });
});

describe("a fixture may not carry live Business Profile content", () => {
  const liveFeed = {
    aggregateProvenance: "gbp_live" as const,
    averageRating: 4.7,
    reviewCount: 87,
    fetchedAt: "2026-09-21",
    reviews: [{ ...base, provenance: "gbp_live" as const, fetchedAt: "2026-09-21" }],
  };

  it("parses as a rendered feed and refuses to parse as a fixture", () => {
    expect(ProofFeed.safeParse(liveFeed).success).toBe(true);
    expect(FixtureProofFeed.safeParse(liveFeed).success).toBe(false);
  });

  it("refuses a live aggregate even when every body is invented", () => {
    const result = FixtureProofFeed.safeParse({
      aggregateProvenance: "gbp_live",
      averageRating: 4.7,
      reviews: [{ ...base, provenance: "invented_composite" }],
    });
    expect(result.success).toBe(false);
  });

  it("names the file and cites both invariants when a loader hits one", () => {
    expect(() => parseFixtureProof(JSON.stringify(liveFeed), "seeded/proof.json")).toThrow(
      /seeded\/proof\.json/,
    );
    expect(() => parseFixtureProof(JSON.stringify(liveFeed), "seeded/proof.json")).toThrow(
      /INV-21, INV-22/,
    );
  });
});

describe("the committed fixtures declare what their review text is", () => {
  const roofing = join(FIXTURES, "vandenberg-roofing");

  it("loads every proof feed in the tree through the fixture parser", () => {
    const files = fixtureProofFiles(FIXTURES);
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      expect(() => parseFixtureProof(readFileSync(file, "utf8"), file)).not.toThrow();
    }
  });

  it("reads the roofing feed as three invented composites and an invented aggregate", () => {
    const feed = loadFixtureProof(roofing);
    expect(feed?.aggregateProvenance).toBe("invented_composite");
    expect(feed?.reviews.map((r) => r.provenance)).toEqual([
      "invented_composite",
      "invented_composite",
      "invented_composite",
    ]);
  });

  it("carries no platform label and no fetch date in the file itself", () => {
    const raw = readFileSync(join(roofing, "proof.json"), "utf8");
    expect(raw).not.toContain("platform");
    expect(raw).not.toContain("fetchedAt");
  });

  it("carries no review content in any recorded page, reviews sections included", () => {
    // Ruling 2026-09-21b, backlog 10l: Section.reviews is gone. Every recorded
    // page parses, and no section, "reviews" kind included, carries anything
    // review shaped. The review bodies live in proof.json alone.
    const pages = join(roofing, "pages");
    const files = readdirSync(pages).filter(
      (f) => f.endsWith(".json") && !f.includes("hallucinated"),
    );
    expect(files.length).toBeGreaterThan(0);
    let reviewsSections = 0;
    for (const file of files) {
      const raw = readFileSync(join(pages, file), "utf8");
      expect(raw).not.toContain('"author"');
      expect(raw).not.toContain('"provenance"');
      const page = SitePage.parse(JSON.parse(raw));
      for (const section of page.sections) {
        expect(section.reviews).toBeUndefined();
        if (section.kind === "reviews") reviewsSections += 1;
      }
    }
    expect(reviewsSections).toBeGreaterThan(0);
  });

  it("refuses a generated page that carries review-shaped content, whatever it claims its provenance is", () => {
    const page = {
      path: "/",
      title: "Roofing in St. Clair Shores",
      metaDescription:
        "A roofer in St. Clair Shores who answers the phone, quotes in writing, and holds the price.",
      sections: [
        {
          kind: "reviews",
          heading: "What neighbors said",
          reviews: [{ ...base, provenance: "gbp_live", fetchedAt: "2026-09-21" }],
        },
      ],
    };
    expect(SitePage.safeParse(page).success).toBe(false);
    const owner = structuredClone(page);
    owner.sections[0]!.reviews[0] = { ...base, provenance: "owner_supplied" } as never;
    expect(SitePage.safeParse(owner).success).toBe(false);
    // No exception for invented_composite either, unlike before this ruling: the
    // model has no legitimate route to write review content at all now, so the
    // schema refuses this shape regardless of the label attached to it.
    const invented = structuredClone(page);
    invented.sections[0]!.reviews[0] = { ...base, provenance: "invented_composite" } as never;
    expect(SitePage.safeParse(invented).success).toBe(false);
    // The marker survives with no reviews key at all.
    const marker = { ...page, sections: [{ kind: "reviews", heading: "What neighbors said" }] };
    expect(SitePage.safeParse(marker).success).toBe(true);
  });
});
