import { z } from "zod";
import { PACK_IDS, type PackId } from "@/lib/industry/packs";
import { BusinessFacts, FixtureProofFeed, type ProofFeed } from "@/lib/schemas/site";
import type { Finding } from "@/lib/pipeline/qa";
import { isDbError } from "@/lib/providers/db";
import { refuseSampleTenant } from "@/app/_lib/samples/refuse";
import {
  FACT_DRAFT_CHANNEL,
  REGENERATE_DISCARD_CHANNEL,
  regenerateDiscardReasonOf,
  type Db,
  type GenerationOutput,
  type SitePageInput,
  type SiteRow,
  type StoredSiteRow,
} from "@/lib/providers/db/types";
import { parseStoredInputs, type StoredSiteInputs } from "./inputs";
import { sitePromoteTableOf, type ServedSiteRow } from "./promote-tables";
import type {
  FactDraft,
  FactDraftInput,
  FailureRecord,
  GenerationRecord,
  GenerationStart,
  PromoteFailureRecord,
  PromoteInput,
  PromoteResult,
  ProspectRecord,
  RegenerateDiscardRecord,
  RegenerateDiscardView,
  ServedSite,
  StoredSite,
} from "./store";

/**
 * The postgres backend of the prospect and site stores. ADR-0014 and
 * ADR-0017: the prospect IS a `tenants` row in status `preview`, keyed by
 * slug; a stored site is a `sites` row plus its `site_pages`, and
 * `site_pages.rendered_html` is the byte-identical serving cache (0004's
 * flagged exception).
 *
 * Field mapping, from the migration comments in 0001 and 0004:
 *   ProspectRecord.facts        -> tenants.preview_facts (+ business_name, city)
 *   ProspectRecord.proof        -> tenants.preview_proof (the table's CHECK refuses gbp_live)
 *   ProspectRecord.seed         -> tenants.presentation_seed
 *   StoredSite.pages[path]      -> site_pages(path, rendered_html), title from the document
 *   GenerationRecord.channel    -> sites.channel
 *   GenerationRecord.costUsd    -> sites.gen_cost_usd (numeric(10,4): rounds past 4 places)
 *   GenerationRecord.ms         -> sites.gen_ms
 *   GenerationRecord.startedAt  -> sites.started_at
 *   GenerationRecord.finishedAt -> sites.finished_at
 *   GenerationRecord.qa         -> sites.qa_report
 *   FailureRecord.error         -> sites.last_error on a qa_failed row
 *   FailureRecord.at            -> sites.finished_at on that row
 *   FailureRecord.qa            -> sites.qa_report on that row
 *
 * `sites.plan_json` and `site_pages.sections` carry the stored generation
 * inputs when the writer has them (sprint 2026-09-25-s, `./inputs.ts`), and
 * are `{}` and `[]` otherwise, as every site stored before then has them. A
 * crash is recorded as `qa_failed` with no
 * `qa_report`, because the status CHECK has no separate crash state; 0004's
 * comment names this.
 *
 * Every JSON column is parsed with the owning zod schema on read: a database
 * row is an external input like any other.
 */

export async function loadProspect(db: Db, slug: string): Promise<ProspectRecord | null> {
  const tenant = await db.tenants.getBySlug(slug);
  // A tenants row with no preview facts is the database's "directory with no
  // facts.json": a slug, not a record, and the record gate's answer is 404.
  if (!tenant || tenant.previewFacts === null || tenant.previewFacts === undefined) return null;

  const facts = BusinessFacts.parse(tenant.previewFacts);
  // SG1: a flagged record in the store is refused on read, not served.
  refuseSampleTenant(slug, "tenant_store", facts);
  const proof = tenant.previewProof === null || tenant.previewProof === undefined ? undefined : parseProof(slug, tenant.previewProof);
  const seed = tenant.presentationSeed && tenant.presentationSeed.length > 0 ? tenant.presentationSeed : undefined;
  // The pack comes from the tenant record, never a default. A vertical that is
  // not one of our packs is left off, and PLAN picks from the list as before.
  const vertical = isPackId(tenant.vertical) ? tenant.vertical : undefined;
  return { slug, facts, proof, ...(seed ? { seed } : {}), ...(vertical ? { vertical } : {}) };
}

function isPackId(value: string | null | undefined): value is PackId {
  return typeof value === "string" && (PACK_IDS as readonly string[]).includes(value);
}

function parseProof(slug: string, raw: unknown): ProofFeed {
  const result = FixtureProofFeed.safeParse(raw);
  if (result.success) return result.data;
  const detail = result.error.issues.map((i) => `  ${i.path.join(".") || "(root)"}: ${i.message}`).join("\n");
  throw new Error(`Proof feed on tenant ${slug} is not loadable.\n${detail}`);
}

/** 0001's bootstrap organization, which owns every tenant until a reseller exists. */
export const OPERATING_ORG_NAME = "The North";

/**
 * The prospect writer. A new slug becomes a `tenants` row in `preview`, owned
 * by The North's organization, whose id is looked up by name on every insert
 * and never hardcoded (the uuid differs between the live project and every
 * scratch database). An existing slug has its prospect-stage columns
 * overwritten and nothing else, so a claimed tenant's lifecycle is never
 * touched by an operator re-seeding facts. `lead_id` is never written here:
 * nothing in the store reads or writes the scraper bridge.
 */
export async function saveProspect(db: Db, record: ProspectRecord): Promise<void> {
  const facts = BusinessFacts.parse(record.facts);
  const proof = record.proof === undefined ? null : FixtureProofFeed.parse(record.proof);
  const fields = {
    businessName: facts.displayName,
    city: facts.city ?? null,
    previewFacts: facts,
    previewProof: proof,
    presentationSeed: record.seed ?? null,
    // Issue #221: the pack is written when the record names one, and an
    // absent one leaves `tenants.vertical` as it is (never cleared here).
    ...(record.vertical ? { vertical: record.vertical } : {}),
  };
  const existing = await db.tenants.getBySlug(record.slug);
  if (existing) {
    await db.tenants.updatePreview(record.slug, fields);
    return;
  }
  const orgId = await db.organizations.getIdByName(OPERATING_ORG_NAME);
  if (!orgId) {
    throw new Error(`No organization named "${OPERATING_ORG_NAME}": 0001's bootstrap row is missing, so no tenant can be created.`);
  }
  const { inserted } = await db.tenants.insert({ orgId, slug: record.slug, ...fields, ...(record.intakeRequestId ? { intakeRequestId: record.intakeRequestId } : {}) });
  // Lost a race with another writer for the same slug: its row exists now,
  // and this record's fields are written over the prospect-stage columns.
  if (!inserted) await db.tenants.updatePreview(record.slug, fields);
}

export async function markPreviewSent(db: Db, slug: string, at: Date): Promise<"first" | "again" | "unrecorded"> {
  const tenant = await db.tenants.getBySlug(slug);
  if (!tenant) return "unrecorded";
  if (tenant.previewSentAt !== null) return "again";
  await db.tenants.updatePreview(slug, { previewSentAt: at.toISOString() });
  return "first";
}

/** Every tenants row, prospects included: the operator console's listing. */
export async function listProspectSlugs(db: Db): Promise<string[]> {
  const rows = await db.tenants.listForOps();
  return rows.map((row) => row.slug);
}

export async function loadProspectVertical(db: Db, slug: string): Promise<string | null> {
  const tenant = await db.tenants.getBySlug(slug);
  return tenant?.vertical ?? null;
}

/** `tenants.vertical` only. Throws `DbError` kind `not_found` when the slug has no row. */
export async function saveProspectVertical(db: Db, slug: string, pack: PackId): Promise<void> {
  await db.tenants.updatePreview(slug, { vertical: pack });
}

export async function readStoredSite(db: Db, slug: string): Promise<StoredSite | null> {
  const row = await db.sites.getReady(slug);
  if (!row) return null;
  return { pages: pagesOf(slug, row), generation: generationOf(row) };
}

function pagesOf(slug: string, row: StoredSiteRow): Record<string, string> {
  const pages: Record<string, string> = {};
  for (const page of row.pages) {
    if (page.renderedHtml === null) {
      // A ready site with a page it cannot serve is a broken write, not a
      // page to render from sections on the fly: the request path serves
      // bytes that were written, never a re-render (ADR-0012 decision 2).
      throw new Error(`Site ${slug} v${row.version} has no rendered document for ${page.path}.`);
    }
    pages[page.path] = page.renderedHtml;
  }
  return pages;
}

const QaReport = z.object({
  passed: z.boolean(),
  metrics: z.object({ words: z.number(), readingGrade: z.number(), sections: z.number() }),
  findings: z.array(z.unknown()),
});

const FailureQa = z.object({ findings: z.array(z.unknown()) });

function generationOf(row: SiteRow): GenerationRecord {
  const qa = QaReport.parse(row.qaReport);
  return {
    channel: row.channel ?? "",
    costUsd: row.costUsd ?? 0,
    ms: row.ms ?? 0,
    startedAt: row.startedAt ?? row.createdAt,
    finishedAt: row.finishedAt ?? row.createdAt,
    qa: { passed: qa.passed, metrics: qa.metrics, findings: qa.findings as Finding[] },
  };
}

/**
 * The site id `beginGeneration` created, per database and slug, so the write
 * that settles the generation settles that same row rather than leaving it
 * `generating` beside a second one. A write handle held by the process that
 * began the generation, not a cache of anything read: it is consumed by the
 * settling write, and a process that never began one (an ops fixture, a
 * script) writes one shot. Keyed by the `Db` so a handle can never be spent
 * against a different database than the one that issued it.
 */
const begun = new WeakMap<Db, Map<string, string>>();

function takeBegun(db: Db, slug: string): string | undefined {
  const handles = begun.get(db);
  const id = handles?.get(slug);
  handles?.delete(slug);
  return id;
}

function isNotFound(err: unknown): boolean {
  return isDbError(err) && err.kind === "not_found";
}

/**
 * Insert if absent (ADR-0017), enforced by the provider: a tenant has at most
 * one `ready` site and the first completion keeps it; a later completion is
 * recorded `superseded` and the served site does not change. Two instances
 * finishing the same first generation therefore serve the same bytes.
 */
export async function writeStoredSite(db: Db, slug: string, site: StoredSite): Promise<void> {
  const output = outputOf(site);
  const siteId = takeBegun(db, slug);
  if (siteId) {
    try {
      await db.sites.completeGeneration(slug, siteId, output);
      return;
    } catch (err) {
      // The begun row is no longer ours to settle (an operator cleared it, or
      // it was settled elsewhere). Write one shot; the provider still keeps
      // any site already served.
      if (!isNotFound(err)) throw err;
    }
  }
  await db.sites.insertGeneration(slug, output);
}

/**
 * The stored inputs (`./inputs.ts`) go where 0001 meant them to: each page's
 * written content in its `site_pages.sections`, and the rest (plan, stock,
 * presentation, digests, the owner photo map) in `sites.plan_json` with the
 * page order. A site written without inputs (an ops fixture, a script) keeps
 * the old `{}` and `[]`, and the promote refuses it by name.
 */
export function planJsonOf(inputs: StoredSiteInputs): Record<string, unknown> {
  const { pages, ...rest } = inputs;
  return { ...rest, pagePaths: pages.map((p) => p.path) };
}

/** The stored inputs back from a served row, or null when the row has none (or they do not parse). */
export function inputsFromRow(row: ServedSiteRow): StoredSiteInputs | null {
  const plan = row.planJson;
  if (!plan || typeof plan !== "object" || Array.isArray(plan)) return null;
  const { pagePaths, ...rest } = plan as { pagePaths?: unknown } & Record<string, unknown>;
  if (!Array.isArray(pagePaths)) return null;
  const pages: unknown[] = [];
  for (const path of pagePaths) {
    const page = row.pages.find((p) => p.path === path);
    if (!page) return null;
    pages.push(page.sections);
  }
  return parseStoredInputs({ ...rest, pages });
}

function outputOf(site: StoredSite): GenerationOutput {
  const pages: SitePageInput[] = Object.entries(site.pages).map(([path, html]) => ({
    path,
    title: titleOf(html, path),
    sections: site.inputs?.pages.find((p) => p.path === path) ?? [],
    renderedHtml: html,
  }));
  return {
    planJson: site.inputs ? planJsonOf(site.inputs) : {},
    channel: site.generation.channel,
    costUsd: site.generation.costUsd,
    ms: site.generation.ms,
    startedAt: site.generation.startedAt,
    finishedAt: site.generation.finishedAt,
    qaReport: site.generation.qa,
    pages,
  };
}

/** `site_pages.title` is NOT NULL. The document's own `<title>`, else the path. */
export function titleOf(html: string, path: string): string {
  const match = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  const title = match?.[1]?.replace(/\s+/g, " ").trim();
  return title && title.length > 0 ? title : path;
}

export async function readFailure(db: Db, slug: string): Promise<FailureRecord | null> {
  const row = await db.sites.getLatestFailure(slug);
  if (!row) return null;
  const failure: FailureRecord = { error: row.lastError ?? "", at: row.finishedAt ?? row.createdAt };
  if (row.qaReport !== null && row.qaReport !== undefined) {
    const qa = FailureQa.parse(row.qaReport);
    failure.qa = { findings: qa.findings as Finding[] };
  }
  return failure;
}

export async function writeFailure(db: Db, slug: string, failure: FailureRecord): Promise<void> {
  const input = {
    error: failure.error,
    at: failure.at,
    ...(failure.qa ? { qaReport: failure.qa } : {}),
    ...(failure.costUsd !== undefined ? { costUsd: failure.costUsd } : {}),
    ...(failure.ms !== undefined ? { ms: failure.ms } : {}),
  };
  const siteId = takeBegun(db, slug);
  if (siteId) {
    try {
      await db.sites.failGeneration(slug, siteId, input);
      return;
    } catch (err) {
      if (!isNotFound(err)) throw err;
    }
  }
  await db.sites.recordFailure(slug, input);
}

// ------------------------------------------------------------ the promote

/**
 * The served site with its stored inputs, through the declared promote table
 * (`./promote-tables.ts`); `SitePromoteNotWiredError` until the provider
 * carries it. The ref is the served row's id, the compare-and-set key.
 */
export async function readServedSite(db: Db, slug: string): Promise<ServedSite | null> {
  const row = await sitePromoteTableOf(db).getServed(slug);
  if (!row) return null;
  return { ref: row.id, pages: pagesOf(slug, row), generation: generationOf(row), inputs: inputsFromRow(row) };
}

/** Records `builtFacts` on the served row `ref` (see `SitePromoteTable.stampBuiltFacts`). */
export async function stampBuiltFacts(db: Db, slug: string, args: { ref: string; factsSha256: string; builtFacts: BusinessFacts }): Promise<boolean> {
  return sitePromoteTableOf(db).stampBuiltFacts(slug, { siteId: args.ref, factsSha256: args.factsSha256, builtFacts: args.builtFacts });
}

export async function promoteServedSite(db: Db, slug: string, args: PromoteInput): Promise<PromoteResult> {
  const result = await sitePromoteTableOf(db).promote(slug, { replaces: args.replaces, output: outputOf(args.site) });
  return result.outcome === "promoted" ? { outcome: "promoted", ref: result.site.id, createdAt: result.site.createdAt } : { outcome: "stale" };
}

export async function recordPromoteFailure(db: Db, slug: string, failure: PromoteFailureRecord): Promise<void> {
  await sitePromoteTableOf(db).recordPromoteFailure(slug, {
    error: failure.error,
    at: failure.at,
    qaReport: { findings: failure.findings, mediaIds: failure.mediaIds },
  });
}

/** The marked `regenerate_discarded` row (ADR-0023 decision 4), through the provider's own writer. */
export async function recordRegenerateDiscard(db: Db, slug: string, discard: RegenerateDiscardRecord): Promise<void> {
  await db.sites.recordRegenerateDiscard(slug, discard);
}

/** The tenant's newest row when it is a discard; a later version hides it. */
export async function readRegenerateDiscard(db: Db, slug: string): Promise<RegenerateDiscardView | null> {
  const row = await db.sites.getLatest(slug);
  if (!row || row.channel !== REGENERATE_DISCARD_CHANNEL) return null;
  const reason = regenerateDiscardReasonOf(row);
  const colon = row.lastError?.indexOf(":") ?? -1;
  return {
    reason,
    detail: row.lastError !== null && colon >= 0 ? row.lastError.slice(colon + 1).trim() || null : null,
    costUsd: row.costUsd,
    ms: row.ms,
    at: row.finishedAt ?? row.createdAt,
  };
}

/**
 * The fact-edit draft as the third marked row (ADR-0041). The mark takes the
 * `channel` column, so the candidate's own channel and the served ref it was
 * built beside ride in `qa_report.draft`.
 */
const DraftMeta = z.object({ draft: z.object({ basedOn: z.string().min(1), channel: z.string() }) });

export async function writeFactDraft(db: Db, slug: string, draft: FactDraftInput): Promise<FactDraft> {
  const output = outputOf(draft.site);
  const row = await db.sites.recordDraft(slug, {
    ...output,
    qaReport: { ...draft.site.generation.qa, draft: { basedOn: draft.basedOn, channel: draft.site.generation.channel } },
  });
  const written = await readFactDraft(db, slug);
  if (!written || written.ref !== row.id) throw new Error(`The draft for ${slug} was not readable after its write.`);
  return written;
}

export async function readFactDraft(db: Db, slug: string): Promise<FactDraft | null> {
  const row = await db.sites.getDraft(slug);
  if (!row || row.channel !== FACT_DRAFT_CHANNEL) return null;
  const meta = DraftMeta.safeParse(row.qaReport);
  if (!meta.success) return null;
  return {
    ref: row.id,
    basedOn: meta.data.draft.basedOn,
    pages: pagesOf(slug, row),
    generation: { ...generationOf(row), channel: meta.data.draft.channel },
    inputs: inputsFromRow(row),
    createdAt: row.createdAt,
  };
}

/** Writes a `generating` row the console can see while the model runs. */
export async function beginGeneration(db: Db, slug: string, start: GenerationStart): Promise<void> {
  const row = await db.sites.beginGeneration(slug, { channel: start.channel, startedAt: start.startedAt });
  const handles = begun.get(db) ?? new Map<string, string>();
  handles.set(slug, row.id);
  begun.set(db, handles);
}

/** True when the newest `sites` row for the slug is still `generating`. */
export async function isGenerating(db: Db, slug: string): Promise<boolean> {
  const latest = await db.sites.getLatest(slug);
  return latest?.status === "generating";
}
