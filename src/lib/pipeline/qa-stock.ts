import type { Finding } from "./qa";
import type { PackId } from "@/lib/industry/packs";
import { STOCK_SUBJECTS } from "@/lib/industry/stock-subjects";
import { STOCK_MAX_PAGES, STOCK_POSITIONS } from "@/lib/design/stock-positions";
import { STOCK_SLOT_KINDS, STOCK_SLOT_PREFIX, stockImageProblem, type PlacedImage, type StockImage } from "@/lib/photos/stock";
import type { BusinessFacts, Section, SitePage } from "@/lib/schemas/site";
import { stockAltProblem } from "./stock";

/**
 * The QA gate's structural stock checks, before render. INV-29 bounds 1, 4, 5
 * and 6, conditions S2, S5 and S6; ADR-0020 decisions 1 and 5.
 *
 * Every finding is a blocker. The rendered checks (hosts, credit on the page,
 * where the band sits in the markup) are in `qa-rendered.ts`; these are the
 * ones that can be judged from the placement record and the written pages.
 */

function textOfSection(section: Section): string {
  return [
    section.eyebrow ?? "",
    section.heading,
    ...section.takeaways,
    section.body ?? "",
    ...section.items.flatMap((i) => [i.title, i.text ?? "", i.meta ?? ""]),
    ...section.bullets,
    ...section.actions.map((a) => a.label),
  ].join("\n");
}

export function checkPlacedStock(
  images: readonly PlacedImage[],
  pages: readonly SitePage[],
  facts: BusinessFacts,
  packId: PackId | undefined,
): Finding[] {
  const findings: Finding[] = [];
  const block = (rule: string, where: string, detail: string) => findings.push({ severity: "blocker", rule, where, detail });

  // The credit is the renderer's, composed from the record, and it stays out
  // of the copy the word budget and reading grade are measured on. A model
  // that writes "Photo by ... on Pexels" into a section has put a credit
  // into counted copy, and has named a stock photo nobody asked it about.
  for (const page of pages) {
    for (const [i, section] of page.sections.entries()) {
      if (/\bpexels\b/i.test(textOfSection(section))) {
        block(
          "INV-29 stock-credit-in-copy",
          `${page.path} section[${i}] (${section.kind})`,
          "Generated copy names Pexels. The credit line is composed by the renderer from the media record, sits outside counted copy, and is never written by a model.",
        );
      }
    }
  }

  const positions = packId ? new Map(STOCK_POSITIONS[packId].map((p) => [p.id, p])) : new Map();
  const templateAlts = packId ? new Set(STOCK_SUBJECTS[packId].subjects.map((s) => s.alt)) : new Set<string>();
  const seenMedia = new Set<string>();
  const seenPositions = new Set<string>();
  const stockPages = new Set<string>();

  for (const image of images) {
    // Bound 1: the discriminant decides, whatever else a hand-built object carries.
    if (image.source === "owner") {
      if (image.slotId.startsWith(STOCK_SLOT_PREFIX)) {
        block("INV-29 S5 stock-in-owner-slot", `owner image ${image.mediaId}`, `An owner image claims the stock slot ${image.slotId}.`);
      }
      continue;
    }
    if (image.source !== "stock") {
      block("INV-29 S5 stock-in-owner-slot", "placed image", "A placed image has no known source.");
      continue;
    }
    const stock = image as StockImage & { slotKind?: unknown; slotId?: unknown };
    const where = `stock ${stock.positionId}`;
    if (stock.slotKind !== undefined || stock.slotId !== undefined) {
      block("INV-29 S5 stock-in-owner-slot", where, "A stock image carries an owner slot. Stock never fills an owner slot and is never a fallback for one (bound 1).");
    }
    if (!(STOCK_SLOT_KINDS as readonly string[]).includes(stock.kind)) {
      block("INV-29 S5 stock-in-owner-slot", where, `Stock kind ${String(stock.kind)} is not a stock slot kind.`);
    }
    const position = positions.get(stock.positionId);
    if (!position) {
      block("INV-29 stock-unmapped-position", where, "A stock image names a position that is not in this pack's map. The map is design data, never a model output.");
    } else {
      stockPages.add(position.page);
    }
    if (seenPositions.has(stock.positionId)) block("INV-29 stock-count", where, "Two stock images for one position.");
    seenPositions.add(stock.positionId);
    if (seenMedia.has(stock.mediaId)) block("INV-29 stock-count", where, "The same stock photo is placed twice on one site.");
    seenMedia.add(stock.mediaId);

    const problem = stockImageProblem(stock);
    if (problem) block("INV-29 S2 stock-image-refused", where, `The placed image fails the renderer's own check: ${problem}.`);

    if (!templateAlts.has(stock.alt)) {
      block("INV-29 S5 stock-alt-not-template", where, "Stock alt is not a subject template from this pack's allowlist. Stock alt is never written by a model (bound 4).");
    }
    const altProblem = stockAltProblem(stock.alt, facts);
    if (altProblem) block("INV-29 S5 stock-alt", where, `${altProblem}. Stock alt never names the business, speaks as it, names a place or makes a claim (bound 4).`);
  }

  if (stockPages.size > STOCK_MAX_PAGES) {
    block("INV-29 stock-count", [...stockPages].join(", "), `Stock placed on ${stockPages.size} pages. At most ${STOCK_MAX_PAGES}.`);
  }
  return findings;
}
