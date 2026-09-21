import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { formatHits, scanText, scanTree, type MarkerClass } from "./maps-content-scan";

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
