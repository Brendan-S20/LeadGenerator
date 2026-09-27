import { describe, expect, it } from "vitest";
import { ownerImageFindings, ownerRenderOf } from "./promote";
import type { OwnerMediaRow } from "./tables";

/**
 * ADR-0019 decision 6's second enforcement, the rule the promote adds to the
 * full QA gate: every `/_media` image resolves to placed stock or an approved
 * owner photo in this promote's map, drawn only at a variant approval made,
 * with its media row's alt, and never as a share image or structured data.
 */

const ID = "5b0a7c1e-2d3f-4a5b-8c6d-7e8f9a0b1c2d";
const STOCK = "0a0a7c1e-2d3f-4a5b-8c6d-7e8f9a0b1c2d";

const row: OwnerMediaRow = {
  id: ID,
  tenantId: "a1111111-1111-4111-8111-111111111111",
  slug: "alpha-roofing",
  slot: "crew",
  storagePath: `owner-photos/a1111111-1111-4111-8111-111111111111/${ID}/master.jpg`,
  altText: "Alpha Roofing crew on a job",
  license: "owner_upload",
  reviewStatus: "approved",
  reviewedAt: "2026-09-25T12:00:00.000Z",
  reviewedBy: "Test Operator",
  consentGrantId: "g",
  photoRequestId: "r",
  width: 1600,
  height: 1000,
  bytes: 1,
  contentSha256: "0".repeat(64),
  clientUploadId: null,
  createdAt: "2026-09-25T12:00:00.000Z",
};
const map = { crew: ownerRenderOf(row, "crew") };
const img = (src: string, alt = row.altText, srcset = "") => `<img src="${src}" alt="${alt}"${srcset ? ` srcset="${srcset}"` : ""}>`;
const page = (body: string, head = "") => ({ "/": `<!doctype html><html><head>${head}</head><body>${body}</body></html>` });
const rules = (pages: Record<string, string>) => ownerImageFindings(pages, map, new Set([STOCK])).map((f) => f.rule);

describe("the owner image rule", () => {
  it("passes a drawn variant of an approved photo with its row's alt, and placed stock", () => {
    expect(rules(page(img(`/_media/${ID}/1280.webp`, row.altText, `/_media/${ID}/640.avif 640w, /_media/${ID}/1280.avif 1280w`)))).toEqual([]);
    expect(rules(page(img(`/_media/${STOCK}/1280.webp`, "Clouds.")))).toEqual([]);
  });

  it("fails an image under /_media that is neither placed stock nor in the approved map", () => {
    expect(rules(page(img("/_media/9a9a9a9a-9a9a-4a9a-8a9a-9a9a9a9a9a9a/640.webp")))).toEqual(["ADR-0019 image-unresolved"]);
  });

  it("fails a variant approval did not make (the master is 1600 wide, so no 1920)", () => {
    expect(rules(page(img(`/_media/${ID}/1920.webp`)))).toEqual(["ADR-0019 owner-variant-unlisted"]);
  });

  it("fails an owner image whose alt is not its media row's", () => {
    expect(rules(page(img(`/_media/${ID}/640.webp`, "A proud roofer delivering excellence")))).toEqual(["ADR-0019 owner-alt-mismatch"]);
  });

  it("fails an owner photo as the share image or in structured data (the consent's nowhere else)", () => {
    expect(rules(page("", `<meta property="og:image" content="https://alpha-roofing.customerready.app/_media/${ID}/1280.webp">`))).toEqual([
      "INV-14 owner-photo-share-image",
    ]);
    expect(rules(page("", `<script type="application/ld+json">{"image":"/_media/${ID}/1280.webp"}</script>`))).toEqual([
      "INV-14 owner-photo-in-jsonld",
    ]);
  });
});
