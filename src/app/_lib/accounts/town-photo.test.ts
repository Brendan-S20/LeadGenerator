import { describe, expect, it } from "vitest";
import type { ProspectRecord } from "@/app/_lib/sites/store";
import type { OwnerEnteredStore } from "@/app/_lib/sites/owner-entered-facts";
import { vandenbergFacts } from "@/app/_lib/publish/testing";
import { galleryWorld } from "@/app/_lib/owner-gallery/testing";
import { townEntry } from "@/lib/pipeline/town-pages.fixture";
import { SitePlan, type BusinessFacts } from "@/lib/schemas/site";
import { townPagePath, TOWN_PHOTO_MARK } from "@/lib/seo/town-evidence";
import { composeTownPages } from "@/lib/pipeline/town-pages";
import { renderSite } from "@/lib/render/html";
import { saveTownEvidence, type TownEvidenceDeps } from "./town-evidence";
import { TOWN_PHOTO_REFUSED_LINE } from "./town-evidence-copy";
import { serveWithTownPhoto, townPhotoChoices } from "./town-photo";
import { factRows } from "./fact-confirm";

/** Issue #487: a photo from the town, picked by the owner, drawn on that town's page only while it may be shown. */

const SLUG = "vandenberg";
const TOWN = "Harper Woods";
const PATH = townPagePath(TOWN)!;
const PAGE = `<html><head></head><body><main><section id="about" class="band">job</section><section id="reviews" class="band">r</section></main></body></html>`;

const PLAN = SitePlan.parse({
  tone: "plainspoken",
  theme: "ironwood",
  pack: "trades_replacement",
  pages: [{ path: PATH, title: TOWN, navLabel: TOWN, purpose: `Town page for ${TOWN}`, sections: ["hero", "about", "summary", "reviews"] }],
});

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

function serveDeps(w: ReturnType<typeof galleryWorld>, held: string[] = []) {
  return { tables: () => w.tables, held: async () => new Set(held) };
}

/** The stored page as a confirmed build wrote it, with a slot naming `mediaId`. */
const slotted = (mediaId: string) => PAGE.replace('</section><section id="reviews"', `</section><!--town-photo:${mediaId} ${TOWN}--><section id="reviews"`);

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
    expect(h.state.record.facts.townEvidence?.[0]?.photo).toEqual({ mediaId: mine, alt: "Test job photo" });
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

describe("the build's photo slot", () => {
  it("is written from the confirmed facts after the job, only on that town's page and only for a well-formed id", () => {
    const { mine } = world();
    const facts = factsWith(mine);
    const page = composeTownPages(facts, "growth", "trades_replacement").pages.find((p) => p.path === PATH)!;
    const render = (f: BusinessFacts, path = PATH) => renderSite({ facts: f, plan: PLAN, pages: [page], activePath: path, siteUrl: "https://t.customerready.app", previewBanner: false });
    const html = render(facts);
    const mark = TOWN_PHOTO_MARK.exec(html);
    expect(mark?.[1]).toBe(mine);
    expect(mark?.[2]).toBe(TOWN);
    expect(html.indexOf("<!--town-photo:")).toBeGreaterThan(html.indexOf('<section id="about"'));
    expect(html.indexOf("<!--town-photo:")).toBeLessThan(html.indexOf('<section id="reviews"'));
    expect(render(factsWith(null))).not.toMatch(TOWN_PHOTO_MARK);
    expect(render(factsWith("../../etc/passwd"))).not.toMatch(TOWN_PHOTO_MARK);
    expect(render({ ...facts, sample: true })).not.toMatch(TOWN_PHOTO_MARK);
  });
});

describe("serving a town page with its photo", () => {
  it("fills the stored slot through the tenant's own media path, captioned only as a photo from the town", async () => {
    const { w, mine } = world();
    const html = await serveWithTownPhoto(slotted(mine), SLUG, PATH, serveDeps(w));
    expect(html).toContain('<figure class="town-photo">');
    expect(html).toContain(`/_media/${mine}/`);
    expect(html).toContain(`<figcaption>Photo from ${TOWN}</figcaption>`);
    expect(html).not.toContain("A job in");
    expect(html).not.toMatch(TOWN_PHOTO_MARK);
    expect(html.indexOf("town-photo")).toBeLessThan(html.indexOf('<section id="reviews"'));
  });

  it("draws only what the stored page names, never the latest unconfirmed facts", async () => {
    const { w } = world();
    // No slot in the stored (confirmed) page: nothing is drawn, whatever the owner saved since.
    expect(await serveWithTownPhoto(PAGE, SLUG, PATH, serveDeps(w))).toBe(PAGE);
  });

  it("removes the slot off a town path, and when the photo is withdrawn, revoked, held or another tenant's", async () => {
    const { w, mine } = world();
    expect(await serveWithTownPhoto(slotted(mine), SLUG, "/", serveDeps(w))).toBe(PAGE);
    const a = world();
    a.w.withdraw(a.mine);
    expect(await serveWithTownPhoto(slotted(a.mine), SLUG, PATH, serveDeps(a.w))).toBe(PAGE);
    const b = world();
    b.w.revoke(b.mine);
    expect(await serveWithTownPhoto(slotted(b.mine), SLUG, PATH, serveDeps(b.w))).toBe(PAGE);
    const c = world();
    expect(await serveWithTownPhoto(slotted(c.mine), SLUG, PATH, serveDeps(c.w, [c.mine]))).toBe(PAGE);
    expect(await serveWithTownPhoto(slotted(c.theirs), SLUG, PATH, serveDeps(c.w))).toBe(PAGE);
  });

  it("serves the page without the slot when a read fails", async () => {
    const { w, mine } = world();
    const deps = { ...serveDeps(w), held: async () => Promise.reject(new Error("down")) };
    expect(await serveWithTownPhoto(slotted(mine), SLUG, PATH, deps)).toBe(PAGE);
  });
});

describe("the confirm step names a town photo", () => {
  const lineOf = (facts: BusinessFacts) => factRows(facts).find((r) => r.key === "townEvidence")!.lines.find((l) => l.includes("a photo from"));

  it("by the photo's own description when one was kept", () => {
    const facts = factsWith("79334d27-1a82-4e54-8488-a7d56e5f3502");
    facts.townEvidence![0]!.photo = { mediaId: "79334d27-1a82-4e54-8488-a7d56e5f3502", alt: "New gray shingle roof on a brick house" };
    expect(lineOf(facts)).toBe(`${TOWN}, a photo from ${TOWN}: New gray shingle roof on a brick house`);
  });

  it("by the short ref for an entry saved before the description was kept", () => {
    expect(lineOf(factsWith("79334d27-1a82-4e54-8488-a7d56e5f3502"))).toBe(`${TOWN}, a photo from ${TOWN}: your approved photo ref 79334d27`);
  });
});
