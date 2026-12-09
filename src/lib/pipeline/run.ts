import { composeTownPages } from "./town-pages";
import { townOfPath } from "@/lib/seo/town-evidence";
import { townPagesOf } from "@/lib/seo";
import { SitePage, SitePlan, type BusinessFacts, type ClaimsContract, type ProofFeed } from "@/lib/schemas/site";
import { providers } from "@/lib/providers";
import { checkPlanFit, populatedFields, runQaGate, servicePages, type QaReport, type QaSurface } from "./qa";
import { renderSite } from "@/lib/render/html";
import type { StockImage } from "@/lib/photos/stock";
import { placeStock, type StockLibraryPort, type StockPlacement, type StockSkip } from "./stock";
import { checkPlacedStock } from "./qa-stock";
import { gateRenderedSite, mediaIdsInText } from "./qa-rendered";
import { composePages } from "./dress";
import { THEME_IDS, type ThemeId } from "@/lib/design/themes";
import type { PresentationRecord } from "@/lib/design/variation";
import { SECTION_FACTS, type PackId } from "@/lib/industry/packs";
import type { OwnerPhotoMap, OwnerPhotoRender } from "@/lib/photos/owner";
import type { SlotKind } from "@/lib/photos/slots";
import type { OwnerImage } from "@/lib/photos/stock";
import { refuseSample } from "@/lib/schemas/sample";
import { capSitePlan } from "@/lib/seo";
import { planCall, writeCall } from "./model-calls";
import { dropRepaymentPeriods } from "./repayment-period";
import { dropUnsupportedFacts } from "./unsupported-facts";
import { carryFinancingTerms, carryMethodName, dropEmptyLicenceLines, ensureHomeContactAnchor, rewriteUnplannedLinks } from "./pre-gate";
import { applyRewrites, NUMBER_RULE, repairTargets, requestRewrites } from "./number-repair";

/**
 * The generation pipeline. docs/02-architecture.md section 4.
 *
 * Six stages: DISCOVER, CONFIRM, PLAN, WRITE, DRESS, QA. DISCOVER and CONFIRM
 * live in the onboarding flow because CONFIRM is a human step and it is the
 * licensing boundary (ADR-0003). This module owns PLAN through QA.
 *
 * Budget: under $1.00 and under 180 seconds at p95 for a full preview. Both are
 * measured here and returned, because an unmeasured budget is a wish.
 */

export interface GenerationResult {
  /**
   * ADR-0026: present only on a contract 2 run, so a contract 1 result is
   * exactly what it was before contracts existed. Store it as the version's
   * `claimsContract`; absent means 1.
   */
  claimsContract?: 2;
  plan: SitePlan;
  pages: SitePage[];
  qa: QaReport;
  /**
   * The stock DRESS placed, gated with the pages. Pass it to `renderSite` as
   * `stock` so the stored pages draw exactly what the gate saw; omit it and
   * the pages render with no stock, which is always safe.
   */
  stock: StockImage[];
  /** Positions left without stock, and why. Informational: a skipped position is a correct outcome. */
  stockSkipped: StockSkip[];
  costUsd: number;
  ms: number;
  /**
   * Present only when the run was pinned (`GenerateSiteOptions.pin`): the
   * pinned presentation, verbatim, which the rendered gate drew with. Store
   * this as the candidate's `inputs.presentation`; never re-derive it. Absent
   * on an unpinned run, so an unpinned result is exactly what it was before
   * the pin existed.
   */
  presentation?: PresentationRecord;
  /**
   * Present only when the run was given owner photos
   * (`GenerateSiteOptions.ownerPhotos`): the photos the renderer actually
   * drew, a subset of the offered map, and exactly the map the rendered gate
   * held the pages to. Store this as the version's owner map. An offered
   * photo the plan has no position for is not in it and waits, unrendered
   * (ADR-0019 decision 7). Absent when none were offered, so a run without
   * owner photos returns exactly what it did before they existed.
   */
  ownerPhotos?: OwnerPhotoMap;
}

/**
 * Approved owner photos for a first generation. ADR-0019 decision 6 ("with
 * no served version yet, approval only records, and the next generation's
 * DRESS stage reads approved rows") and decision 7 (the renderer places them
 * from the fixed per-pack map; the model never sees a photo).
 *
 * THE MAP IS THE CALLER'S, AND THE GATE TRUSTS IT. The rendered gate's owner
 * rule passes any photo in the map it is handed (ADR-0019 sprint hh
 * addendum), so the caller builds it from LIVE rows: approved, the grant
 * unrevoked, the 640 WebP variant readable, placed by the promote's own
 * `buildOwnerMap`. Never from a stored version's map, which can still hold a
 * photo withdrawn or a grant revoked since.
 *
 * A function of the pack, because the pack is PLAN's output: the photos were
 * asked for against a pack's slots, and which of them has a position depends
 * on the pack the plan chose. Called once, after PLAN and after a pin, before
 * anything renders. The map it returns is copied, so a caller mutating its
 * own object while the run is in flight cannot change what is drawn.
 *
 * Placing a photo on a site is a photo going up: INV-1's amendment wants one
 * site_photos action_log row on its grant and INV-2 the photos-up email. The
 * pipeline writes neither. It returns what it drew (`ownerPhotos` on the
 * result); the caller that stores the version records it as that version's
 * owner change, which the promote's ledger finish and email then complete.
 */
export interface OwnerPhotoSource {
  readonly mapFor: (pack: PackId) => OwnerPhotoMap;
  /**
   * The owner slot id a media id was uploaded to, for the placed-image
   * record the stock checks read (`OwnerImage.slotId`). Missing, the slot
   * kind stands in, as the promote's gate does for a row it cannot find.
   */
  readonly slotIdOf?: (mediaId: string) => string | undefined;
}

/** A shallow copy of each entry, variant sets included, so the map drawn is the map gated. */
function snapshotOwnerMap(map: OwnerPhotoMap): OwnerPhotoMap {
  const out: Partial<Record<SlotKind, OwnerPhotoRender>> = {};
  for (const [kind, photo] of Object.entries(map ?? {}) as [SlotKind, OwnerPhotoRender | undefined][]) {
    if (!photo) continue;
    out[kind] = {
      ...photo,
      variants: { avif: { ...photo.variants.avif }, webp: { ...photo.variants.webp } },
    };
  }
  return out;
}

/** Only the entries whose media id the pages drew. */
function drawnOnly(map: OwnerPhotoMap, drawn: ReadonlySet<string>): OwnerPhotoMap {
  const out: Partial<Record<SlotKind, OwnerPhotoRender>> = {};
  for (const [kind, photo] of Object.entries(map) as [SlotKind, OwnerPhotoRender][]) if (drawn.has(photo.mediaId)) out[kind] = photo;
  return out;
}

function mediaIdsDrawn(rendered: readonly { html: string }[]): Set<string> {
  const out = new Set<string>();
  for (const page of rendered) for (const id of mediaIdsInText(page.html)) out.add(id);
  return out;
}

/**
 * The look of an already served site, held fixed across a regenerate. INV-20:
 * a claimed customer's look does not change on a regenerate. ADR-0023
 * decision 6.
 *
 * One field on purpose. The served `inputs.presentation` already carries its
 * theme id, so a separate theme field could only ever disagree with it.
 */
export interface GenerationPin {
  /**
   * The served site's `inputs.presentation`, passed verbatim. Its `theme`
   * replaces the theme PLAN chose, before WRITE runs, so WRITE, DRESS, plan
   * fit and the whole QA gate see only the pinned theme. Its accent, motif and
   * rhythm ids are reused as they are: not re-derived, not validated against
   * the current option sets (the renderer's INV-20 fallback covers a retired
   * option id). An unknown theme id refuses with `GenerationPinError`.
   */
  readonly presentation: PresentationRecord;
}

/**
 * `unknown_theme`: the pinned theme id is not in `THEME_IDS`.
 * `malformed_presentation`: accent, motif or rhythm is not a string, so the
 * record cannot be reused verbatim.
 */
export type GenerationPinErrorKind = "unknown_theme" | "malformed_presentation";

/**
 * A pin the pipeline will not honor. Thrown before any model call, so a
 * refused pin spends nothing. Never a fallback to the model's choice or to a
 * default theme: a regenerate that cannot keep the served look must not run.
 */
/**
 * ADR-0026 migration: the API channel refuses to write contract 1. Thrown
 * before the first model call, so a misconfigured caller spends nothing.
 */
export class ClaimsContractError extends Error {
  constructor(readonly channel: string) {
    super(`The ${channel} channel writes claims contract 2 only (ADR-0026). Pass claimsContract: 2.`);
    this.name = "ClaimsContractError";
  }
}

/** The live model channel's label, as the app's provider bootstrap records it. */
export const API_CHANNEL = "api";

export class GenerationPinError extends Error {
  readonly name = "GenerationPinError";
  readonly kind: GenerationPinErrorKind;
  /** The pinned theme id, as given. A design id, safe to log. */
  readonly theme: string;
  constructor(kind: GenerationPinErrorKind, theme: string) {
    super(
      kind === "unknown_theme"
        ? `Pinned theme "${theme}" is not a known theme (${THEME_IDS.join(", ")}). Refusing; the served look cannot be kept.`
        : `Pinned presentation for theme "${theme}" is missing an accent, motif or rhythm id. Refusing; the served look cannot be kept.`,
    );
    this.kind = kind;
    this.theme = theme;
  }
}

export function isGenerationPinError(value: unknown): value is GenerationPinError {
  return value instanceof GenerationPinError;
}

function isThemeId(value: unknown): value is ThemeId {
  return typeof value === "string" && (THEME_IDS as readonly string[]).includes(value);
}

/**
 * Validate a pin and take a snapshot of it, so a caller mutating its own
 * record while the run is in flight cannot change what was pinned.
 */
function acceptPin(pin: GenerationPin): PresentationRecord {
  const record = pin.presentation as Partial<Record<keyof PresentationRecord, unknown>> | undefined;
  const themeId = record?.theme;
  if (!isThemeId(themeId)) throw new GenerationPinError("unknown_theme", String(themeId));
  const { accent, motif, rhythm } = record ?? {};
  if (typeof accent !== "string" || typeof motif !== "string" || typeof rhythm !== "string") {
    throw new GenerationPinError("malformed_presentation", themeId);
  }
  return { theme: themeId, accent, motif, rhythm };
}

export interface GenerateSiteOptions {
  /**
   * The site's live proof, reviews included. The QA gate needs this to check
   * what a rendered reviews section will actually be filled with: reviews no
   * longer travel through generated page copy. Ruling 2026-09-21b, 10l.
   */
  proof?: ProofFeed;
  /** Which surface this run is being built for. Defaults to the safer, narrower preview rules. */
  surface?: QaSurface;
  /**
   * The site's own canonical URL, `https://<slug>.<TENANT_ROOT>`. The rendered
   * gate treats an absolute image URL on this origin as ours (S2). Omitted,
   * every absolute image URL fails, which is the stricter reading.
   */
  siteUrl?: string;
  /**
   * The stock library, for DRESS's placement step (INV-29, ADR-0020). Omitted,
   * no stock is placed and no store is called: the site renders exactly as it
   * did before stock existed. An empty library behaves the same way.
   */
  stock?: {
    readonly port: StockLibraryPort;
    /** The store key the tenant's media rows are written under. */
    readonly slug: string;
    /** ADR-0010's tenant identity. Defaults to the slug. */
    readonly seed?: string;
  };
  /**
   * Keep a served site's look (ADR-0023 decision 6, INV-20). Applied after
   * PLAN: the plan's theme is overwritten with the pinned one before WRITE,
   * DRESS, plan fit and the QA gate, and the rendered gate draws with the
   * pinned presentation. Omitted, the run is exactly the unpinned pipeline.
   */
  pin?: GenerationPin;
  /**
   * Approved owner photos to place (ADR-0019 decisions 6 and 7), for a first
   * generation only: a regenerate carries served photos forward itself and
   * never puts a new one up (docs/03 INV-14, the carry-forward review), so it
   * never passes this. Omitted, no owner photo is drawn and the run is
   * exactly the pipeline before this option existed.
   */
  ownerPhotos?: OwnerPhotoSource;
  /**
   * ADR-0026. Absent means 1: today's prompt and gate, byte for byte, for the
   * fixture replay and every stored site. 2 masks the template-owned fields
   * from WRITE and gates under contract 2. New writes pass 2.
   */
  claimsContract?: ClaimsContract;
  /**
   * The model channel this run writes on, as the provider bootstrap records it
   * ("api", "fixture-replay", "handoff"). "api" with a contract other than 2
   * is refused before any model call (ADR-0026 migration).
   */
  channel?: string;
  /** Tenant subscription tier. Unknown values use Foundation caps. */
  tier?: string | null;
  /**
   * The industry pack the tenant record names (`tenants.vertical`). Given, PLAN
   * is told the pack and its schema allows only that one, so the model cannot
   * pick another. Omitted, the model picks from the pack list, as before: the
   * pack is never defaulted.
   */
  pack?: PackId;
  /**
   * Issue #66: true when the tenant is a Growth or Command owner (active or
   * past due) with owner gallery pairs. PLAN is then told a gallery the record
   * cannot back is added at serve from those pairs, not waiting for the owner
   * (`requiredHomeSections`). Omitted, the prompt is exactly as before.
   */
  ownerGalleryPairs?: boolean;
}

/**
 * The plan with every section the record cannot back taken out, before WRITE
 * sees it. A kind listed in SECTION_FACTS is written from those fields, and
 * with none populated it has nothing true to say (`results` has no field at
 * all), so the planner's choice of it is dropped here rather than written and
 * refused. The QA gate refuses the same sections on the written pages, which
 * is the backstop for a writer that adds one. A page left with no section is
 * dropped with it; a plan is never cut to no pages, the gate answers that.
 */
export function backedPlan(plan: SitePlan, facts: BusinessFacts): SitePlan {
  // One definition of "populated", the gate's, so the plan and the gate agree.
  const known = populatedFields(facts);
  const backed = (kind: SitePlan["pages"][number]["sections"][number]): boolean => {
    const fields = SECTION_FACTS[kind];
    return !fields || fields.some((f) => known.has(f));
  };
  const pages = plan.pages
    .map((page) => ({ ...page, sections: page.sections.filter(backed) }))
    .filter((page) => page.sections.length > 0);
  return pages.length > 0 ? { ...plan, pages } : plan;
}

/** Where a thrown run's model spend rides on its error (CR #66 v6). Not enumerable, so it never prints. */
const SPEND_KEY = "generationSpendUsd";

/** The model spend a failed run had made before it threw, or undefined when the error carries none. */
export function spendOfError(err: unknown): number | undefined {
  const value = err && typeof err === "object" ? (err as Record<string, unknown>)[SPEND_KEY] : undefined;
  return typeof value === "number" ? value : undefined;
}

function withSpend(err: unknown, usd: number): unknown {
  if (err && typeof err === "object") {
    try {
      Object.defineProperty(err, SPEND_KEY, { value: usd, enumerable: false, configurable: true });
    } catch {
      // A frozen error keeps its own shape; the spend is then unknown.
    }
  }
  return err;
}

export async function generateSite(facts: BusinessFacts, options: GenerateSiteOptions = {}): Promise<GenerationResult> {
  // The running spend, so a run that throws still says what it cost (d).
  const spent = { usd: 0 };
  try {
    return await runGeneration(facts, options, spent);
  } catch (err) {
    throw withSpend(err, spent.usd);
  }
}

async function runGeneration(facts: BusinessFacts, options: GenerateSiteOptions, spent: { usd: number }): Promise<GenerationResult> {
  const started = Date.now();
  // SG1: a made-up business never reaches a publish run, and never spends a
  // model call trying. docs/03 INV-10, ruling 2026-09-29 (sprint kk).
  if ((options.surface ?? "preview") === "publish") refuseSample(facts, "publish");
  // A sample never carries owner photos: nobody owns it, so nobody uploaded them.
  if (options.ownerPhotos) refuseSample(facts, "photo_link");
  // A refused pin refuses here, before the first model call spends anything.
  const pinned = options.pin ? acceptPin(options.pin) : undefined;
  const claimsContract: ClaimsContract = options.claimsContract ?? 1;
  if (options.channel === API_CHANNEL && claimsContract !== 2) throw new ClaimsContractError(options.channel);
  const { models } = providers();

  const modelPlan = await models.structured(planCall(facts, options.pack, options.ownerGalleryPairs === true ? { ownerGalleryPairs: true } : {}));
  spent.usd += modelPlan.costUsd;
  // The pin, applied after PLAN and before everything that reads the plan.
  // The model's theme choice is discarded, not merged; plan fit below judges
  // the pinned theme against the pack, so a pin the pack does not allow fails
  // the gate rather than being quietly swapped for one it does.
  const themed = pinned ? { ...modelPlan.value, theme: pinned.theme } : modelPlan.value;
  // CR #66 v6: the home page always has a contact or cta section, so an
  // estimate link always has a real place to land (see rewriteUnplannedLinks).
  const planned = { ...modelPlan, value: ensureHomeContactAnchor(capSitePlan(backedPlan(themed, facts), facts, options.tier)) };

  // Issue #487: town pages come from the owner's evidence, not from WRITE. A
  // plan page for a town that gets one is dropped before WRITE spends on it.
  const towns = composeTownPages(facts, options.tier, planned.value.pack);
  const townNames = new Set(towns.pages.map((p) => townOfPath(p.path, facts.serviceArea)));
  const replaced = new Set(townPagesOf(planned.value.pages, facts).filter((p) => townNames.has(p.town)).map((p) => p.path));
  const modelPages = planned.value.pages.filter((p) => !replaced.has(p.path));
  const writePlan = { ...planned.value, pages: modelPages };
  const sitePlan = { ...planned.value, pages: [...modelPages, ...towns.specs] };

  // Pages share a cached prompt prefix. That caching is the difference between
  // roughly eighteen cents and sixty cents per site.
  const written: SitePage[] = [];
  for (const spec of writePlan.pages) {
    const page = await models.structured(writeCall(facts, writePlan, spec, claimsContract));
    spent.usd += page.costUsd;
    written.push(page.value);
  }

  // DRESS: page composition. The standard close on a page WRITE left without
  // one, and the neutral reviews heading on service pages. No model is asked;
  // the gate below judges, and the caller stores, exactly these pages.
  // CR #66 v6, before the gate: an internal link with no page behind it is
  // pointed at the contact target, and a licence line with no number on
  // record is dropped. Neither adds a fact or a page; the gate judges the
  // result unchanged.
  const linked = rewriteUnplannedLinks(composePages(written, facts, writePlan));
  const licensed = dropEmptyLicenceLines(linked.pages, facts);
  // #520 v3 run: the financing terms and the named process on record are
  // carried onto the pages the gate requires them on, taken from the record
  // (financing cut only by gateSafeTerms). The gate's checks are unchanged and judge the result.
  const periodFree = dropRepaymentPeriods(licensed.pages, facts);
  // #520 third run: a sentence stating years, a licence or another business fact with nothing on record comes off before the gate.
  const factFree = dropUnsupportedFacts(periodFree.pages, facts, claimsContract);
  const financed = carryFinancingTerms(factFree.pages, facts);
  const methodPaths = new Set(["/", ...servicePages(financed.pages, facts).map((p) => p.path)]);
  let pages: SitePage[] = carryMethodName(financed.pages, facts, methodPaths).pages;

  // DRESS: stock placement. Design data and the tenant's identity pick; no
  // model is asked anything. INV-29, ADR-0020 decision 3.
  const placement: StockPlacement = options.stock
    ? await placeStock(
        {
          pack: planned.value.pack,
          pages,
          facts,
          slug: options.stock.slug,
          seed: options.stock.seed ?? options.stock.slug,
        },
        options.stock.port,
      )
    : { images: [], media: [], skipped: [] };

  // Added after placement: a stock photo never sits on a town page, where it would read as local.
  pages = [...pages, ...towns.pages];

  const surface = options.surface ?? "preview";
  // The gate below is told the same address, so what the render names on it (the share card) reads as ours.
  const renderUrl = options.siteUrl ?? "https://preview.invalid";
  const renderAll = (owner: OwnerPhotoMap) =>
    pages.map((page) => ({
      path: page.path,
      html: renderSite({
        facts,
        plan: sitePlan,
        pages,
        activePath: page.path,
        siteUrl: renderUrl,
        ...(options.proof ? { proof: options.proof } : {}),
        previewBanner: surface === "preview",
        stock: placement.images,
        ...(pinned ? { presentation: pinned } : {}),
        // An empty map is omitted, so a run with no owner photos renders byte
        // for byte as it did before they existed.
        ...(Object.keys(owner).length > 0 ? { ownerPhotos: owner } : {}),
      }),
    }));

  // DRESS: owner photo placement (ADR-0019 decisions 6 and 7). The caller's
  // map, built from live approved rows, is offered to the renderer, which
  // places each photo at its kind's fixed position or draws the plate; only
  // what it drew is kept. The pages are then rendered from the kept map
  // alone, and the gate below holds them to that same map: a photo is served
  // only where the map the gate passed says it is. No model sees a photo.
  const offered = options.ownerPhotos ? snapshotOwnerMap(options.ownerPhotos.mapFor(planned.value.pack)) : {};
  const offeredIds = new Set(Object.values(offered).map((p) => (p as OwnerPhotoRender).mediaId));
  const runGate = (): { qa: QaReport; ownerPlaced: OwnerPhotoMap; ownerCount: number } => {
    let ownerPlaced: OwnerPhotoMap = {};
    let unstable = false;
    // QA over what will be served: every page rendered with its stock and owner
    // photos and gated for image hosts (S2), stock placement in the markup (S5),
    // the band's placement and media row, and the owner image rule. The caller
    // renders again to store; the inputs that decide an image URL are the same
    // ones passed here.
    let rendered: { path: string; html: string }[];
    if (offeredIds.size === 0) {
      rendered = renderAll({});
    } else {
      const drawn = new Set([...mediaIdsDrawn(renderAll(offered))].filter((id) => offeredIds.has(id)));
      ownerPlaced = drawnOnly(offered, drawn);
      rendered = renderAll(ownerPlaced);
      const drawnAgain = new Set([...mediaIdsDrawn(rendered)].filter((id) => offeredIds.has(id)));
      unstable = drawnAgain.size !== drawn.size || [...drawn].some((id) => !drawnAgain.has(id));
    }
    const owners: OwnerImage[] = (Object.entries(ownerPlaced) as [SlotKind, OwnerPhotoRender][]).map(([kind, photo]) => ({
      source: "owner",
      slotKind: kind,
      slotId: options.ownerPhotos?.slotIdOf?.(photo.mediaId) ?? kind,
      mediaId: photo.mediaId,
      alt: photo.alt,
    }));
    const ownerCount = owners.length;

    const qa = runQaGate(pages, facts, planned.value.pack, options.proof, surface, undefined, claimsContract, options.tier);
    qa.findings.push(...checkPlanFit(planned.value));
    qa.findings.push(...checkPlacedStock([...placement.images, ...owners], pages, facts, planned.value.pack));
    if (unstable) {
      qa.findings.push({
        severity: "blocker",
        rule: "ADR-0019 render-unstable",
        where: "owner photos",
        detail: "The renderer drew a different set of owner photos from the kept map than from the offered map.",
      });
    }
    qa.findings.push(
      ...gateRenderedSite(rendered, {
        siteUrl: renderUrl,
        stock: placement.images,
        media: placement.media,
        // KK7-F1: the record and pack, so the free offer's drawn terms are checked.
        pack: planned.value.pack,
        facts,
        ...(ownerCount > 0 ? { ownerPhotos: ownerPlaced } : {}),
      }),
    );
    qa.passed = qa.findings.every((f) => f.severity !== "blocker");
    return { qa, ownerPlaced, ownerCount };
  };

  let { qa, ownerPlaced } = runGate();
  const townNotes = towns.leftOut.map((t) => ({ severity: "warning" as const, rule: "town-page left-out", where: t.town, detail: t.why }));
  qa.findings.push(...townNotes);
  for (const r of linked.rewritten) {
    qa.findings.push({ severity: "warning", rule: "link rewritten-to-contact", where: `${r.path} action "${r.label}"`, detail: `Pointed at ${r.from}, which is not a page on this site; sent to ${r.to} before the gate.` });
  }
  for (const d of periodFree.dropped) {
    qa.findings.push({ severity: "warning", rule: "financing period-dropped", where: `${d.path} ${d.kind}`, detail: d.to === null ? `"${d.from}" only stated a repayment period, and no payment schedule is on record, so it was removed before the gate.` : `"${d.from}" became "${d.to}": a repayment period with no payment schedule on record was cut before the gate.` });
  }
  for (const d of factFree.dropped) {
    qa.findings.push({ severity: "warning", rule: "fact sentence-dropped", where: `${d.path} ${d.where}`, detail: `"${d.text}" stated a fact about the business that the confirmed record does not hold, so it was removed before the gate.` });
  }
  for (const d of licensed.dropped) {
    qa.findings.push({ severity: "warning", rule: "licence line-dropped", where: d.path, detail: `"${d.text}" cited licenses, and no licence on record has a number, so the line was dropped before the gate.` });
  }

  // CR #66 v6 (c): one bounded repair pass. Only when every blocker is a
  // number-not-on-record finding on a sentence it can find exactly; one model
  // call, the gate once more, and a recorded note of what it did. Still
  // failing, the run fails as before.
  if (!qa.passed) {
    const targets = repairTargets(qa.findings, pages);
    if (targets) {
      const flagged = targets.length;
      let note: string;
      try {
        const reply = await requestRewrites(models, facts, claimsContract, targets);
        spent.usd += reply.costUsd;
        const applied = applyRewrites(pages, targets, reply.value);
        const reparsed = applied.pages.map((p) => SitePage.safeParse(p));
        if (applied.applied.length > 0 && reparsed.every((r) => r.success)) {
          pages = reparsed.map((r) => r.data!);
          const carried = qa.findings.filter((f) => f.rule === "link rewritten-to-contact" || f.rule === "licence line-dropped" || f.rule === "financing period-dropped" || f.rule === "fact sentence-dropped");
          ({ qa, ownerPlaced } = runGate());
          qa.findings.push(...carried, ...townNotes);
          const what = applied.applied.map((a) => `${a.where}: "${a.original}" became "${a.replacement}"`).join("; ");
          note = `One repair pass rewrote ${applied.applied.length} of ${flagged} sentences flagged ${NUMBER_RULE}, and the gate ran again: ${qa.passed ? "passed" : "still failed"}. ${what}`;
        } else {
          note = `One repair pass was tried on ${flagged} sentences flagged ${NUMBER_RULE}; the reply had no usable rewrite, so nothing changed and the run fails as before.`;
        }
      } catch (err) {
        note = `One repair pass was tried on ${flagged} sentences flagged ${NUMBER_RULE}; the model call failed (${err instanceof Error ? err.message.slice(0, 200) : String(err)}), so nothing changed and the run fails as before.`;
      }
      qa.findings.push({ severity: "warning", rule: "INV-9 number-repair", where: "pipeline", detail: note.slice(0, 2000) });
    }
  }

  return {
    ...(claimsContract === 2 ? { claimsContract: 2 as const } : {}),
    plan: sitePlan,
    pages,
    qa,
    stock: placement.images,
    stockSkipped: placement.skipped,
    costUsd: spent.usd,
    ms: Date.now() - started,
    ...(pinned ? { presentation: { ...pinned } } : {}),
    ...(options.ownerPhotos ? { ownerPhotos: ownerPlaced } : {}),
  };
}
