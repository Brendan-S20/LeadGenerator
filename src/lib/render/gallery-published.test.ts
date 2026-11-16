import { describe, expect, it } from "vitest";
import { BusinessFacts, SitePage, SitePlan } from "@/lib/schemas/site";
import { renderSite, talksAboutPhotos } from "./html";
import type { OwnerPhotoMap, OwnerPhotoRender } from "@/lib/photos/owner";
import type { OwnerMediaRow } from "@/lib/providers/db/types";
import { ownerRenderOf } from "@/app/_lib/photos/promote";

/**
 * Issue #66, the read-only review of 2026-11-15: a PUBLISHED gallery band that
 * draws no before and after pair must not talk about photos. The live
 * cr-test-roofing plan led its job cards with "This is a real job in East
 * Lansing. Look at the before and after photos of the roof." on a page with no
 * photographs. The preview keeps the plan's words, under the frame that asks
 * the owner for the photos.
 */

const FACTS = BusinessFacts.parse({
  tenantId: "00000000-0000-4000-8000-0000000000ab",
  legalName: "CR Test Roofing LLC",
  displayName: "CR Test Roofing",
  phone: "(517) 555-0101",
  city: "Okemos",
  services: [{ name: "Roof replacement" }],
  gallery: [{ caption: "Full tear off, cedar to architectural", town: "East Lansing", date: "June 2026" }],
});
const PLAN = SitePlan.parse({
  tone: "plainspoken",
  theme: "ironwood",
  pack: "trades_replacement",
  pages: [{ path: "/", title: "Home", navLabel: "Home", purpose: "Home", sections: ["hero", "gallery", "cta"] }],
});
const LEAD = "This is a real job in East Lansing. Look at the before and after photos of the roof.";
const pages = (gallery: Record<string, unknown>) => [
  SitePage.parse({
    path: "/",
    title: "Home",
    metaDescription: "Roof replacement in Okemos, Michigan, from a family run crew that answers its own phone.",
    sections: [
      { kind: "hero", heading: "Roofing in Okemos" },
      {
        kind: "gallery",
        heading: "Recent jobs",
        body: LEAD,
        gallery: [{ caption: "Full tear off, cedar to architectural", town: "East Lansing", date: "June 2026" }],
        ...gallery,
      },
      { kind: "cta", heading: "Get a number" },
    ],
  }),
];

function render(previewBanner: boolean, gallery: Record<string, unknown> = {}, ownerPhotos?: OwnerPhotoMap): string {
  return renderSite({
    facts: FACTS,
    plan: PLAN,
    pages: pages(gallery),
    activePath: "/",
    siteUrl: "https://cr-test-roofing.customerready.app",
    previewBanner,
    ...(ownerPhotos ? { ownerPhotos } : {}),
  });
}

const band = (html: string) => /<section id="gallery" [\s\S]*?<\/section>/.exec(html)?.[0] ?? "";

function photo(id: string, slot: "job_before" | "job_after"): OwnerPhotoRender {
  const row = { id, width: 1600, height: 1200, altText: "The roof, from the street" } as unknown as OwnerMediaRow;
  return ownerRenderOf(row, slot);
}

describe("a published gallery band with no pair does not talk about photos (issue #66)", () => {
  it("drops the lead's photo sentence and keeps the rest, and keeps the text job card", () => {
    const html = band(render(false));
    expect(html).not.toMatch(/photo/i);
    expect(html).not.toMatch(/before and after/i);
    expect(html).toContain('<p class="band-lead">This is a real job in East Lansing.</p>');
    expect(html).toContain('<li class="jobcard">');
    expect(html).toContain("Full tear off, cedar to architectural");
    expect(html).not.toContain("job waiting");
  });

  it("replaces a heading and drops an eyebrow or takeaway that talks about photos", () => {
    const html = band(render(false, { heading: "Before and after photos", eyebrow: "See the pictures", takeaways: ["Photos of every job", "We clean up the same day"] }));
    expect(html).toContain("<h2>Recent jobs</h2>");
    expect(html).not.toMatch(/photo|picture|before and after/i);
    expect(html).toContain("We clean up the same day");
  });

  it("drops the lead whole when it is all about photos", () => {
    const html = band(render(false, { body: "Look at the before and after photos." }));
    expect(html).not.toContain("band-lead");
    expect(html).toContain('<li class="jobcard">');
  });

  it("leaves a photo-neutral band exactly as the plan wrote it", () => {
    const body = "Every one of these is a house on the east side. Ask us for the address and go look at it.";
    const html = band(render(false, { heading: "Recent jobs, and where", eyebrow: "Our work", body }));
    expect(html).toContain("<h2>Recent jobs, and where</h2>");
    expect(html).toContain(`<p class="band-lead">${body}</p>`);
  });

  it("keeps the plan's words on the preview, under the frame that asks for the photos", () => {
    const html = band(render(true));
    expect(html).toContain('<p class="band-lead">This is a real job in East Lansing. Look at the before and after photos of the roof.</p>');
    expect(html).toContain("job waiting");
  });

  it("keeps the plan's words on a published page that draws the pair", () => {
    const html = band(
      render(false, {}, {
        job_before: photo("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", "job_before"),
        job_after: photo("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", "job_after"),
      }),
    );
    expect(html).toContain('class="job filled"');
    expect(html).toContain("Look at the before and after photos of the roof.");
  });

  it("talksAboutPhotos names photographs, not houses", () => {
    for (const yes of ["Look at the photos", "a picture of it", "Before-and-after", "before & after", "before/after shots", "Images from the job"]) {
      expect(talksAboutPhotos(yes), yes).toBe(true);
    }
    for (const no of ["Go look at it", "See the job in person", "Recent jobs, and where", "photogenic"]) {
      expect(talksAboutPhotos(no), no).toBe(false);
    }
  });
});
