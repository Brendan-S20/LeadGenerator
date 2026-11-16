import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { StockLibraryView } from "@/app/_lib/ops/stock";
import type { StockPhotoRow } from "@/app/_lib/media/stock-tables";
import type { PendingUploadsView } from "@/app/_lib/ops/uploads";
import type { OwnerUploadOpsRow } from "@/app/_lib/ops/uploads-reads";
import type { OpsGalleryRow } from "@/app/_lib/ops/owner-gallery";
import { PACKS } from "@/lib/industry/packs";
import { PEXELS_PROVIDER_LINK } from "@/lib/providers/stock";
import { eligibleStockSubjects } from "@/lib/industry/stock-subjects";
import { FLAGS_OFF } from "@/app/control/ops/_components/ops-nav";
import { parseStockFilter, StockMediaView } from "./stock-view";
import { GalleryMediaView, OWNER_REVIEW_RULE, parseUploadFilter, slotFloorLine, UploadsMediaView } from "./uploads-view";

/**
 * Issue #171: a reviewer sees the image and the rule before deciding. Each
 * review view is rendered as the page renders it, with made-up TEST rows.
 */

const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const SUBJECT = eligibleStockSubjects("trades_emergency", "atmosphere")[0]!;
const WRITE = { operator: { displayName: "Test Operator" }, csrf: "tok" };

function photo(n: number, status: StockPhotoRow["status"], extra: Partial<StockPhotoRow> = {}): StockPhotoRow {
  return {
    id: ID(n),
    provider: "pexels",
    providerPhotoId: String(9000 + n),
    pack: "trades_emergency",
    subjectId: SUBJECT.id,
    kind: "atmosphere",
    altText: "TEST alt",
    contentType: "image/jpeg",
    width: 4000,
    height: 2667,
    providerPageUrl: `https://www.pexels.com/photo/${9000 + n}/`,
    photographerName: `Test Photographer ${n}`,
    photographerUrl: "https://www.pexels.com/@test",
    licenseName: "Pexels License",
    termsUrl: "https://www.pexels.com/license/",
    termsVersion: "v1",
    termsReadOn: "2026-09-20",
    retrievedAt: "2026-10-01T00:00:00.000Z",
    sourceUrl: "https://images.pexels.com/x.jpeg",
    sourceSha256: "a".repeat(64),
    storagePath: `stock-photos/${ID(n)}/source.jpg`,
    status,
    reviewedAt: null,
    reviewedBy: null,
    reviewAttestation: null,
    withdrawnAt: null,
    withdrawnBy: null,
    withdrawReason: null,
    createdAt: "2026-10-01T00:00:00.000Z",
    ...extra,
  } as StockPhotoRow;
}

function library(photos: StockPhotoRow[]): StockLibraryView {
  const counts = { pending: 0, approved: 0, rejected: 0, withdrawn: 0 };
  for (const p of photos) counts[p.status] += 1;
  return {
    state: "ready",
    providerLink: PEXELS_PROVIDER_LINK,
    counts,
    total: photos.length,
    packs: [
      {
        pack: "trades_emergency",
        label: PACKS.trades_emergency.label,
        examples: PACKS.trades_emergency.examples,
        subjects: [{ id: SUBJECT.id, query: SUBJECT.query, alt: SUBJECT.alt, rejectIf: SUBJECT.rejectIf, photos }],
      },
    ],
    offList: [],
  };
}

const STOCK = [photo(1, "pending"), photo(2, "approved"), photo(3, "rejected")];

function stockHtml(over: Partial<Parameters<typeof StockMediaView>[0]> = {}): string {
  return renderToStaticMarkup(
    createElement(StockMediaView, { view: library(STOCK), filter: "pending", reviewId: null, usage: null, write: null, previews: true, flags: FLAGS_OFF, ...over }),
  );
}

describe("stock media view", () => {
  it("lists thumbnails, not a wide table, filtered to pending by default", () => {
    const html = stockHtml();
    expect(html).not.toContain("<table");
    expect(html).toContain(`src="/ops/media/stock/${ID(1)}/640.webp"`);
    expect(html).not.toContain(ID(2));
    expect(parseStockFilter(undefined)).toBe("pending");
    expect(html).toContain('href="/ops/media?status=withdrawn"');
  });

  it("opens one photo with the image, full size, where used, source and license, the rule, then the decision, in that order", () => {
    const html = stockHtml({ reviewId: ID(1), usage: [], write: WRITE });
    const order = [
      `src="/ops/media/stock/${ID(1)}/1280.webp"`,
      `href="/ops/media/stock/${ID(1)}/1920.webp"`,
      "Where it is used",
      "Source and license",
      "Pexels photo by",
      "The rule that applies",
      SUBJECT.rejectIf.slice(0, 20),
      "Decision",
      'action="/ops/stock/act"',
    ].map((s) => html.indexOf(s));
    for (const i of order) expect(i).toBeGreaterThan(-1);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    // The bound-3 attestation is on the form, verbatim, in the operator's name.
    expect(html).toContain("I, Test Operator, reviewed this photo at full size");
    expect(html).toContain(`/ops/stock/confirm?action=reject&amp;id=${ID(1)}`);
  });

  it("offers withdraw for an approved photo through its confirm step, and no form to a read-only session", () => {
    const write = stockHtml({ filter: "approved", reviewId: ID(2), usage: ["Willow Test Roofing"], write: WRITE });
    expect(write).toContain(`/ops/stock/confirm?action=withdraw&amp;id=${ID(2)}`);
    expect(write).toContain("Willow Test Roofing");
    const read = stockHtml({ reviewId: ID(1) });
    expect(read).not.toContain("<form");
    expect(read).toContain("View only");
  });

  it("never requests a rejected photo's bytes, which are deleted on reject", () => {
    const html = stockHtml({ filter: "rejected", reviewId: ID(3) });
    expect(html).not.toContain(`/ops/media/stock/${ID(3)}/`);
    expect(html).toContain("Image deleted when it was rejected");
  });

  it("says plainly that files mode has no stock library", () => {
    const html = renderToStaticMarkup(
      createElement(StockMediaView, { view: { state: "files", providerLink: PEXELS_PROVIDER_LINK }, filter: "pending", reviewId: null, usage: null, write: null, previews: false, flags: FLAGS_OFF }),
    );
    expect(html).toContain("The stock library is not in this backend.");
    expect(html).toContain("Photos provided by Pexels");
  });
});

const SLUG = "willow-test-roofing";
function upload(n: number, status: OwnerUploadOpsRow["reviewStatus"], slot = "hero"): OwnerUploadOpsRow {
  return { slug: SLUG, mediaId: ID(n), slot, width: 2400, height: 1600, bytes: 300000, reviewStatus: status, photoRequestId: ID(99), createdAt: "2026-11-10T00:00:00.000Z" };
}
const ready = (photos: OwnerUploadOpsRow[]): PendingUploadsView => ({ state: "ready", backend: "files", total: photos.length, tenants: photos.length ? [{ slug: SLUG, photos }] : [] });
const VIEWS = { pending: ready([upload(11, "pending")]), approved: ready([upload(12, "approved", "job_after")]), rejected: ready([upload(13, "rejected")]), withdrawn: ready([]) };
const NAMES = new Map([[SLUG, "Willow Test Roofing"]]);
const PAIR: OpsGalleryRow = {
  pair: { id: ID(21), slug: SLUG, beforeMediaId: ID(14), afterMediaId: ID(12), caption: "TEST: new roof", position: 0, setBy: "owner", createdAt: "x", updatedAt: "x" },
  status: "showing",
};

function uploadsHtml(over: Partial<Parameters<typeof UploadsMediaView>[0]> = {}): string {
  return renderToStaticMarkup(
    createElement(UploadsMediaView, { views: VIEWS, filter: "pending", reviewId: null, names: NAMES, gallery: [PAIR], thumbs: { pending: true, approved: true }, write: null, flags: FLAGS_OFF, ...over }),
  );
}

describe("owner uploads media view", () => {
  it("names the business and shows the thumbnail through the operator route", () => {
    const html = uploadsHtml();
    expect(html).toContain("Willow Test Roofing");
    expect(html).toContain(`src="/ops/uploads/${SLUG}/${ID(11)}"`);
    expect(html).not.toContain("<table");
    expect(parseUploadFilter("withdrawn")).toBe("withdrawn");
  });

  it("puts the image and the rule before the approve form, with the explicit confirm line kept", () => {
    const html = uploadsHtml({ reviewId: ID(11), write: WRITE });
    const img = html.indexOf(`class="media-review-img" src="/ops/uploads/${SLUG}/${ID(11)}"`);
    const rule = html.indexOf(OWNER_REVIEW_RULE.slice(0, 30), html.indexOf("The rule that applies"));
    const form = html.indexOf('action="/ops/uploads/act"');
    expect(img).toBeGreaterThan(-1);
    expect(rule).toBeGreaterThan(img);
    expect(form).toBeGreaterThan(rule);
    expect(html).toContain("I have opened this photo at full size and confirm it goes live on willow-test-roofing&#x27;s site.");
    expect(html).toContain("Hero floor");
  });

  it("says when an approved photo is half of a gallery pair, and withdraws through the typed-slug confirm", () => {
    const html = uploadsHtml({ filter: "approved", reviewId: ID(12), write: WRITE });
    expect(html).toContain("Half of a before and after pair");
    expect(html).toContain(`/ops/uploads/confirm?action=withdraw&amp;slug=${SLUG}&amp;id=${ID(12)}`);
  });

  it("shows no bytes for a rejected photo", () => {
    const html = uploadsHtml({ filter: "rejected", reviewId: ID(13) });
    expect(html).not.toContain(`/ops/uploads/${SLUG}/${ID(13)}"`);
    expect(html).toContain("Deleted when it was rejected");
  });

  it("states each slot's floor from the design module", () => {
    expect(slotFloorLine({ slot: "hero", width: 1200, height: 800 })).toContain("not met");
    expect(slotFloorLine({ slot: "job_before", width: 1200, height: 800 })).toContain("meets the long edge");
    expect(slotFloorLine({ slot: "crew", width: 800, height: 1000 })).toContain("met");
    expect(slotFloorLine({ slot: "exterior", width: 800, height: 1000 })).toBe("No size floor applies to this slot.");
  });
});

describe("gallery media view", () => {
  it("shows the pair with its rule and the withdraw links only for a write session", () => {
    const write = renderToStaticMarkup(
      createElement(GalleryMediaView, { rows: [PAIR], filter: "all", reviewId: ID(21), names: NAMES, approvedThumbs: true, write: WRITE, flags: FLAGS_OFF }),
    );
    expect(write).toContain("Growth or Command");
    expect(write).toContain(`/ops/uploads/confirm?action=withdraw&amp;slug=${SLUG}&amp;id=${ID(14)}`);
    expect(write).toContain(`src="/ops/uploads/${SLUG}/${ID(12)}"`);
    const read = renderToStaticMarkup(
      createElement(GalleryMediaView, { rows: [PAIR], filter: "all", reviewId: ID(21), names: NAMES, approvedThumbs: true, write: null, flags: FLAGS_OFF }),
    );
    expect(read).not.toContain("action=withdraw");
  });
});
