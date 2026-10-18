import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { selectDataBackend, storeDb } from "@/app/_lib/data-backend";
import { validEvent, validReview } from "@/lib/providers/db/publishing";
import { TENANT_STATUS_SET } from "@/lib/providers/db/rules";
import type {
  Db,
  PublishEventAction,
  PublishEventInput,
  PublishEventRow,
  PublishReviewInput,
  PublishReviewRow,
  TenantStatus,
} from "@/lib/providers/db/types";

/**
 * The publish record, one per slug (ADR-0034): where the tenant is in its
 * lifecycle (`tenants.status`, `tenants.published_at`), the owner's review
 * confirmations and the publish ledger. Every function returns a Promise in
 * both backends (ADR-0017 decision 1).
 *
 * ## files: `data/publish/<slug>.json`
 * Gitignored JSON, Node only, for dev, tests and the screenshot run. Files
 * mode has no tenants row, so the status lives here; a slug with no file is
 * `preview`. The middleware never reads it (it cannot, on the Edge), so in
 * files mode no tenant host serves without the share token. The same
 * MULTI-INSTANCE WARNING as `billing/store.ts` applies.
 *
 * ## postgres: `tenants` (0001) and `Db.publishing` (0032)
 * Status and `published_at` are the tenant row's own columns, written
 * through `tenants.updateLifecycle`. 0019's guard refuses any return to
 * `preview`, which is why the publish step runs every check before its first
 * write. Before 0032 is applied the publishing methods throw, and every
 * caller treats a throw as "unavailable" and refuses.
 */

export interface PublishState {
  readonly status: TenantStatus;
  readonly publishedAt: string | null;
}

export interface PublishStatePatch {
  readonly status: TenantStatus;
  /** Undefined leaves the column alone. */
  readonly publishedAt?: string;
}

export interface PublishStore {
  state(slug: string): Promise<PublishState>;
  setState(slug: string, patch: PublishStatePatch): Promise<void>;
  recordReview(slug: string, input: PublishReviewInput): Promise<PublishReviewRow>;
  latestReview(slug: string): Promise<PublishReviewRow | null>;
  logEvent(slug: string, event: PublishEventInput): Promise<void>;
  latestEvent(slug: string, action?: PublishEventAction): Promise<PublishEventRow | null>;
}

export const PREVIEW_STATE: PublishState = Object.freeze({ status: "preview", publishedAt: null });

// ------------------------------------------------------------------ files

export interface PublishRoot {
  readonly publishRoot: string;
}

export function defaultPublishRoot(): PublishRoot {
  return { publishRoot: process.env.NORTHLIGHT_PUBLISH_DIR ?? join(process.cwd(), "data/publish") };
}

interface PublishFile {
  slug: string;
  status: TenantStatus;
  publishedAt: string | null;
  reviews: PublishReviewRow[];
  events: PublishEventRow[];
}

function readFile(slug: string, root: PublishRoot): PublishFile {
  const f = join(root.publishRoot, `${slug}.json`);
  if (!existsSync(f)) return { slug, status: "preview", publishedAt: null, reviews: [], events: [] };
  const raw = JSON.parse(readFileSync(f, "utf8")) as Partial<PublishFile>;
  // Read strictly: an unknown status reads as preview, never as live.
  const status = typeof raw.status === "string" && TENANT_STATUS_SET.has(raw.status as TenantStatus) ? (raw.status as TenantStatus) : "preview";
  return {
    slug,
    status,
    publishedAt: typeof raw.publishedAt === "string" ? raw.publishedAt : null,
    reviews: Array.isArray(raw.reviews) ? raw.reviews : [],
    events: Array.isArray(raw.events) ? raw.events : [],
  };
}

function writeFile(record: PublishFile, root: PublishRoot): void {
  mkdirSync(root.publishRoot, { recursive: true });
  writeFileSync(join(root.publishRoot, `${record.slug}.json`), JSON.stringify(record, null, 2), "utf8");
}

export function filesPublishStore(root: PublishRoot = defaultPublishRoot()): PublishStore {
  return {
    async state(slug) {
      const r = readFile(slug, root);
      return { status: r.status, publishedAt: r.publishedAt };
    },
    async setState(slug, patch) {
      const r = readFile(slug, root);
      if (r.status !== "preview" && patch.status === "preview") throw new Error("A tenant never returns to preview (0019).");
      writeFile({ ...r, status: patch.status, publishedAt: patch.publishedAt ?? r.publishedAt }, root);
    },
    async recordReview(slug, input) {
      const v = validReview("publishing.recordReview", input);
      const row: PublishReviewRow = {
        slug,
        accountId: v.accountId,
        ownerEmail: v.ownerEmail,
        siteRef: v.siteRef,
        pagesSha256: v.pagesSha256,
        paths: [...v.paths],
        confirmedAt: v.confirmedAt.toISOString(),
      };
      const r = readFile(slug, root);
      writeFile({ ...r, reviews: [...r.reviews, row] }, root);
      return row;
    },
    async latestReview(slug) {
      const reviews = readFile(slug, root).reviews;
      return reviews[reviews.length - 1] ?? null;
    },
    async logEvent(slug, event) {
      const e = validEvent("publishing.logEvent", event);
      const r = readFile(slug, root);
      const row: PublishEventRow = { slug, action: e.action, result: e.result, actor: e.actor, siteRef: e.siteRef, rules: [...e.rules], at: e.at.toISOString() };
      writeFile({ ...r, events: [...r.events, row] }, root);
    },
    async latestEvent(slug, action) {
      const events = readFile(slug, root).events.filter((e) => action === undefined || e.action === action);
      return events[events.length - 1] ?? null;
    },
  };
}

// --------------------------------------------------------------- postgres

export function dbPublishStore(db: Db): PublishStore {
  return {
    async state(slug) {
      const row = await db.tenants.getBySlug(slug);
      return row ? { status: row.status, publishedAt: row.publishedAt } : PREVIEW_STATE;
    },
    async setState(slug, patch) {
      await db.tenants.updateLifecycle(slug, { status: patch.status, ...(patch.publishedAt !== undefined ? { publishedAt: patch.publishedAt } : {}) });
    },
    recordReview: (slug, input) => db.publishing.recordReview(slug, input),
    latestReview: (slug) => db.publishing.latestReview(slug),
    logEvent: (slug, event) => db.publishing.logEvent(slug, event),
    latestEvent: (slug, action) => db.publishing.latestEvent(slug, action),
  };
}

// -------------------------------------------------------------- selection

let installed: PublishStore | null = null;

/** Test hook: install a store, or null to return to the backend's own. */
export function installPublishStore(store: PublishStore | null): void {
  installed = store;
}

/** The store for this process's backend. `DATA_BACKEND` is read per call, like `storeDb`, so tests can switch. */
export function publishStore(): PublishStore {
  if (installed) return installed;
  return selectDataBackend() === "postgres" ? dbPublishStore(storeDb()) : filesPublishStore();
}
