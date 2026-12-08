import { describe, expect, it } from "vitest";
import type { ProspectRecord } from "@/app/_lib/sites/store";
import type { OwnerEnteredStore } from "@/app/_lib/sites/owner-entered-facts";
import { vandenbergFacts } from "@/app/_lib/publish/testing";
import { galleryWorld } from "@/app/_lib/owner-gallery/testing";
import { townEntry } from "@/lib/pipeline/town-pages.fixture";
import type { BusinessFacts } from "@/lib/schemas/site";
import { townPagePath } from "@/lib/seo/town-evidence";
import { saveTownEvidence, type TownEvidenceDeps } from "./town-evidence";
import { TOWN_PHOTO_REFUSED_LINE } from "./town-evidence-copy";
import { serveWithTownPhoto, townPhotoChoices } from "./town-photo";

/** Issue #487: a photo from the town, picked by the owner, drawn on that town's page only while it may be shown. */

const SLUG = "vandenberg";
const TOWN = "Harper Woods";
const PATH = townPagePath(TOWN)!;
const PAGE = `<html><head></head><body><main><section id="about" class="band">job</section><section id="reviews" class="band">r</section></main></body></html>`;

function world() {
  const w = galleryWorld();
  const mine = w.photo(SLUG, "job_after_1");
  const theirs = w.photo("someone-else", "job_after_1");
  const pending = w.photo(SLUG, "job_after_1", { status: "pending" });
  return { w, mine, theirs, pending };
}

function factsWith(mediaId: string | null): BusinessFacts {
  const facts = vandenbergFacts();
  const e = townEntry(TOWN);
  return { ...facts, townEvidence: [{ ...e, town: TOWN, ...(mediaId ? { photo: { mediaId } } : {}) }] };
}

function serveDeps(w: ReturnType<typeof galleryWorld>, facts: BusinessFacts, held: string[] = []) {
  return { tables: () => w.tables, facts: async () => facts, held: async () => new Set(held) };
}

function saveHarness(w: ReturnType<typeof galleryWorld>, held: string[] = []) {
  const state = { record: { slug: SLUG, facts: vandenbergFacts() } as unknown as ProspectRecord };
  const deps: TownEvidenceDeps = {
    loadProspect: async () => state.record,
    saveProspect: async (r) => {
      state.record = r;
    },
    loadPack: async () => "trades_replacement",
    loadTier: async () => "growth",
    store: { insert: async () => [] } as unknown as OwnerEnteredStore,
    photoTables: () => w.tables,
    held: async () => new Set(held),
  };
  return { deps, state };
}

function input(photo: string) {
  const e = townEntry(TOWN);
  return { town: TOWN, job: e.job, detail: e.detail, review: e.review.body, author: e.review.author, rating: "5", attested: true, accountId: "acct_1", photo };
}

describe("saving a town photo", () => {
  it("keeps the owner's own approved photo on the town's entry", async () => {
    const { w, mine } = world();
    const h = saveHarness(w);
    expect(await saveTownEvidence(SLUG, input(mine), h.deps)).toEqual({ kind: "saved" });
    expect(h.state.record.facts.townEvidence?.[0]?.photo).toEqual({ mediaId: mine });
  });

  it("saves the entry with no photo when none is picked", async () => {
    const { w } = world();
    const h = saveHarness(w);
    expect(await saveTownEvidence(SLUG, input(""), h.deps)).toEqual({ kind: "saved" });
    expect(h.state.record.facts.townEvidence?.[0]?.photo).toBeUndefined();
  });

  it("refuses another tenant's photo, one not approved, a revoked one, a held one, and a made-up id", async () => {
    const { w, mine, theirs, pending } = world();
    const revoked = w.photo(SLUG, "job_after_1");
    w.revoke(revoked);
    const held = w.photo(SLUG, "job_after_1");
    for (const id of [theirs, pending, revoked, held, "not-a-photo", "../../etc"]) {
      const h = saveHarness(w, [held]);
      const result = await saveTownEvidence(SLUG, input(id), h.deps);
      expect(result).toMatchObject({ kind: "error", message: TOWN_PHOTO_REFUSED_LINE, field: "photo" });
      expect(h.state.record.facts.townEvidence).toBeUndefined();
    }
    expect(mine).toBeTruthy();
  });
});

describe("the photos offered for a town", () => {
  it("lists only this tenant's approved, granted, unheld photos", async () => {
    const { w, mine } = world();
    const revoked = w.photo(SLUG, "job_after_1");
    w.revoke(revoked);
    const held = w.photo(SLUG, "job_after_1");
    expect((await townPhotoChoices(SLUG, w.tables, new Set([held]))).map((c) => c.mediaId)).toEqual([mine]);
  });
});

describe("serving a town page with its photo", () => {
  it("draws the photo before the review band, through the tenant's own media path", async () => {
    const { w, mine } = world();
    const html = await serveWithTownPhoto(PAGE, SLUG, PATH, serveDeps(w, factsWith(mine)));
    expect(html).toContain('<figure class="town-photo">');
    expect(html).toContain(`/_media/${mine}/`);
    expect(html.indexOf("town-photo")).toBeLessThan(html.indexOf('<section id="reviews"'));
  });

  it("leaves the page as it was off a town path, with no photo, or for another town's path", async () => {
    const { w, mine } = world();
    const facts = factsWith(mine);
    expect(await serveWithTownPhoto(PAGE, SLUG, "/", serveDeps(w, facts))).toBe(PAGE);
    expect(await serveWithTownPhoto(PAGE, SLUG, PATH, serveDeps(w, factsWith(null)))).toBe(PAGE);
    const other = townPagePath(facts.serviceArea.find((t) => t !== TOWN)!)!;
    expect(await serveWithTownPhoto(PAGE, SLUG, other, serveDeps(w, facts))).toBe(PAGE);
  });

  it("takes the photo off on the next request once it is withdrawn, revoked or held, or names another tenant's photo", async () => {
    const a = world();
    a.w.withdraw(a.mine);
    expect(await serveWithTownPhoto(PAGE, SLUG, PATH, serveDeps(a.w, factsWith(a.mine)))).toBe(PAGE);
    const b = world();
    b.w.revoke(b.mine);
    expect(await serveWithTownPhoto(PAGE, SLUG, PATH, serveDeps(b.w, factsWith(b.mine)))).toBe(PAGE);
    const c = world();
    expect(await serveWithTownPhoto(PAGE, SLUG, PATH, serveDeps(c.w, factsWith(c.mine), [c.mine]))).toBe(PAGE);
    expect(await serveWithTownPhoto(PAGE, SLUG, PATH, serveDeps(c.w, factsWith(c.theirs)))).toBe(PAGE);
  });

  it("serves the page unchanged when a read fails", async () => {
    const { w, mine } = world();
    const deps = { ...serveDeps(w, factsWith(mine)), held: async () => Promise.reject(new Error("down")) };
    expect(await serveWithTownPhoto(PAGE, SLUG, PATH, deps)).toBe(PAGE);
  });
});
