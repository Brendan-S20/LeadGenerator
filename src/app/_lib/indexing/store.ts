import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { selectDataBackend, storeDb } from "@/app/_lib/data-backend";
import { pgHelpersOf } from "@/lib/providers/db/postgres";
import { postgresIndexing } from "@/lib/providers/db/indexing-postgres";
import { INDEX_APPROVAL_ACTIONS, NOT_APPROVED, validIndexEvent, type IndexApprovalAction, type IndexApprovalEventRow, type IndexApprovalState, type IndexingTable } from "@/lib/providers/db/indexing";

/**
 * Brendan's per-site index approval, stored (issue #41, ADR-0055). One record
 * per slug: the approval columns and the approve/revoke ledger. Every method
 * returns a Promise in both backends (ADR-0017 decision 1).
 *
 * ## files: `data/indexing/<slug>.json`
 * Gitignored JSON, Node only, for dev, tests and the screenshot run. A slug
 * with no file is not approved. `NORTHLIGHT_INDEXING_DIR` moves it.
 *
 * ## postgres: `tenants.index_approved_at`, `index_approved_by` and
 * `index_approval_events` (0057), through `postgresIndexing` on the shared
 * adapter's helpers. Before 0057 is applied every read answers an error,
 * which every caller treats as "not approved", and every write throws, which
 * the console reports as failed. A `Db` that is not the postgres adapter (the
 * fake) has no helpers, so postgres mode then fails closed the same way.
 */

export type { IndexApprovalEventRow, IndexApprovalState, IndexingTable };

export interface IndexingRoot {
  readonly indexingRoot: string;
}

export function defaultIndexingRoot(): IndexingRoot {
  return { indexingRoot: process.env.NORTHLIGHT_INDEXING_DIR ?? join(process.cwd(), "data/indexing") };
}

interface IndexingFile {
  slug: string;
  approvedAt: string | null;
  approvedBy: string | null;
  events: IndexApprovalEventRow[];
}

function readFile(slug: string, root: IndexingRoot): IndexingFile {
  const f = join(root.indexingRoot, `${slug}.json`);
  if (!existsSync(f)) return { slug, approvedAt: null, approvedBy: null, events: [] };
  const raw = JSON.parse(readFileSync(f, "utf8")) as Partial<IndexingFile>;
  // Read strictly: both set, or neither. A half record reads as not approved.
  const whole = typeof raw.approvedAt === "string" && typeof raw.approvedBy === "string";
  return {
    slug,
    approvedAt: whole ? (raw.approvedAt as string) : null,
    approvedBy: whole ? (raw.approvedBy as string) : null,
    events: Array.isArray(raw.events)
      ? raw.events.filter((e): e is IndexApprovalEventRow => !!e && typeof e === "object" && INDEX_APPROVAL_ACTIONS.includes((e as { action: IndexApprovalAction }).action))
      : [],
  };
}

function writeFile(record: IndexingFile, root: IndexingRoot): void {
  mkdirSync(root.indexingRoot, { recursive: true });
  writeFileSync(join(root.indexingRoot, `${record.slug}.json`), JSON.stringify(record, null, 2), "utf8");
}

export function filesIndexingStore(root: IndexingRoot = defaultIndexingRoot()): IndexingTable {
  return {
    async state(slug) {
      const r = readFile(slug, root);
      return r.approvedAt !== null && r.approvedBy !== null ? { approvedAt: r.approvedAt, approvedBy: r.approvedBy } : NOT_APPROVED;
    },
    async approve(slug, event) {
      const e = validIndexEvent("indexing.approve", { action: "approve", actor: event.actor, paths: event.paths, reason: null, at: event.at });
      const r = readFile(slug, root);
      const row: IndexApprovalEventRow = { slug, action: "approve", actor: e.actor, paths: [...e.paths], reason: null, at: e.at.toISOString() };
      writeFile({ ...r, approvedAt: row.at, approvedBy: e.actor, events: [...r.events, row] }, root);
    },
    async revoke(slug, event) {
      const e = validIndexEvent("indexing.revoke", { action: "revoke", actor: event.actor, paths: [], reason: event.reason, at: event.at });
      const r = readFile(slug, root);
      const row: IndexApprovalEventRow = { slug, action: "revoke", actor: e.actor, paths: [], reason: e.reason, at: e.at.toISOString() };
      writeFile({ ...r, approvedAt: null, approvedBy: null, events: [...r.events, row] }, root);
    },
    async events(slug) {
      return [...readFile(slug, root).events];
    },
  };
}

/**
 * Thrown by every method of the store postgres mode hands out for a `Db`
 * that is not the postgres adapter (the fake, a stub): that `Db` has no
 * approval columns at all, so there is no approval to read, write or be
 * stale. The publish backstop reads it as "nothing to clear", the same as
 * the missing-column error before 0057 is applied.
 */
export class IndexingUnavailableError extends Error {
  override readonly name = "IndexingUnavailableError";
  constructor() {
    super("The indexing table is unavailable: the database adapter in use carries no postgres helpers.");
  }
}

/** Postgres mode with a `Db` that has no helpers (the fake, a stub): every read errors and every write throws. */
function unavailableStore(): IndexingTable {
  const refuse = async (): Promise<never> => {
    throw new IndexingUnavailableError();
  };
  return { state: refuse, approve: refuse, revoke: refuse, events: refuse };
}

// -------------------------------------------------------------- selection

let installed: IndexingTable | null = null;

/** Test hook: install a store, or null to return to the backend's own. */
export function installIndexingStore(store: IndexingTable | null): void {
  installed = store;
}

/** The store for this process's backend. `DATA_BACKEND` is read per call, like `publishStore`, so tests can switch. */
export function indexingStore(): IndexingTable {
  if (installed) return installed;
  if (selectDataBackend() !== "postgres") return filesIndexingStore();
  const helpers = pgHelpersOf(storeDb());
  return helpers ? postgresIndexing(helpers) : unavailableStore();
}
