import type { StoredIntake } from "@/app/_lib/intake/store";
import { listProspectSlugs, loadProspect } from "@/app/_lib/sites/store";
import { lifecycleLedger, type LedgerRow, type LifecycleLedger } from "./customer-write";
import { thrownKind } from "./write-audit";
import { listTenantDomains } from "./domains";
import { loadIntakeView } from "./intake";
import { listInterest, type InterestRow } from "./interest";
import {
  fromIntake,
  fromInterest,
  inboxRows,
  REQUEST_AUDIT_ACTIONS,
  triageByKey,
  type BusinessIndexEntry,
  type InboxRow,
} from "./request-inbox";

/**
 * The Requests inbox's reads (issue #170): the /start requests, the interest
 * submissions, the triage ledger (`ops_audit`, ADR-0065) and a small index of
 * the businesses we hold to match against. Every read is behind the ops
 * fence; nothing here writes or logs a value.
 *
 * The ledger is read only under DATA_BACKEND=postgres (`lifecycleLedger`).
 * In files mode there is no ledger and no named operator, so every request
 * reads as New and the page says triage is not recorded here.
 */

export type LedgerReadState = "read" | "unavailable" | "failed";

export interface InboxView {
  readonly rows: readonly InboxRow[];
  readonly ledger: LedgerReadState;
  readonly businesses: readonly BusinessIndexEntry[];
  readonly backend: "files" | "postgres";
}

export interface InboxReadDeps {
  readonly intake: () => Promise<{ backend: "files" | "postgres"; rows: StoredIntake[] }>;
  readonly interest: () => Promise<InterestRow[]>;
  readonly ledger: () => LifecycleLedger | null;
  readonly businesses: () => Promise<BusinessIndexEntry[]>;
}

export function defaultInboxReadDeps(): InboxReadDeps {
  return {
    intake: () => loadIntakeView(),
    interest: () => listInterest(),
    ledger: () => lifecycleLedger(),
    businesses: () => loadBusinessIndex(),
  };
}

/** Every business record we hold: its name, phone and the domains it is known by. A record that fails to read keeps its slug. */
export async function loadBusinessIndex(): Promise<BusinessIndexEntry[]> {
  const slugs = await listProspectSlugs().catch(() => [] as string[]);
  const domains = await listTenantDomains().catch(() => null);
  const out: BusinessIndexEntry[] = [];
  for (const slug of slugs) {
    const record = await loadProspect(slug).catch(() => null);
    const own = (domains ?? []).filter((d) => d.slug === slug).map((d) => d.domain);
    const email = record?.facts.email ?? null;
    out.push({ slug, name: record?.facts.displayName ?? null, phone: record?.facts.phone ?? null, domains: email ? [...own, email] : own });
  }
  return out;
}

export async function readTriageLedger(ledger: LifecycleLedger | null): Promise<{ state: LedgerReadState; rows: readonly LedgerRow[] }> {
  if (ledger === null) return { state: "unavailable", rows: [] };
  try {
    return { state: "read", rows: await ledger.list({ actions: REQUEST_AUDIT_ACTIONS, since: new Date(0) }) };
  } catch (err) {
    console.error(`[ops] request triage ledger not read: ${thrownKind(err)}`);
    return { state: "failed", rows: [] };
  }
}

export async function loadRequestInbox(now: Date = new Date(), deps: InboxReadDeps = defaultInboxReadDeps()): Promise<InboxView> {
  const intake = await deps.intake();
  const interest = await deps.interest();
  const ledger = await readTriageLedger(deps.ledger());
  const businesses = await deps.businesses();
  const requests = [...intake.rows.map(fromIntake), ...interest.map(fromInterest)];
  return { rows: inboxRows(requests, triageByKey(ledger.rows), businesses, now), ledger: ledger.state, businesses, backend: intake.backend };
}
