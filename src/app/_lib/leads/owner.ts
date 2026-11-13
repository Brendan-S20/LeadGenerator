import type { SubscriptionRecord } from "@/app/_lib/billing/store";
import type { LeadEnv } from "./config";
import { ownerLeadCountVisible } from "./counts";
import { CUSTOM_ORDER_FIELD_KEYS, CUSTOM_ORDER_FIELD_SPECS, CUSTOM_ORDER_FILE_COUNT_KEY, CUSTOM_ORDER_FILE_COUNT_LABEL } from "@/lib/schemas/custom-order";
import { hasOwnerMethods, leadStore, type LeadOwnerStore, type LeadStore, type OwnerLead } from "./store";

/**
 * The owner's own requests on /account (compliance ll2 condition 5, INV-27;
 * ll3b P9 "they can see it in their CustomerReady account" and P12 "{business}
 * can delete it sooner" rest on this). Every function takes the signed-in
 * owner's slug and touches only that tenant's rows:
 *   - the list, newest first, everything the visitor gave;
 *   - delete one, which is real deletion (the row is gone, not hidden);
 *   - mark one "not a request", or clear the mark (ADR-0028 decision 8: the
 *     count leaves marked rows out);
 *   - a CSV of all of them (INV-27's export).
 * Shown under the same switch as the count (LL2-S1 included). Null, never an
 * empty list, when the store lacks the owner methods (the open join point in
 * `store.ts`), so "you have no requests" is never said for "we cannot read".
 */

export type { OwnerLead };

function ownerStore(store: LeadStore | null): (LeadStore & LeadOwnerStore) | null {
  return store !== null && hasOwnerMethods(store) ? store : null;
}

export function ownerRequestsVisible(sub: Pick<SubscriptionRecord, "publishedAt">, env: LeadEnv = process.env, captureLive?: boolean): boolean {
  return ownerLeadCountVisible(sub, env, captureLive);
}

/** True when the owner controls can work on this deployment (a store with the owner methods). */
export function ownerControlsAvailable(store: LeadStore | null = leadStore()): boolean {
  return ownerStore(store) !== null;
}

export async function ownerRequests(slug: string, store: LeadStore | null = leadStore()): Promise<OwnerLead[] | null> {
  const s = ownerStore(store);
  return s === null ? null : s.listForTenant(slug);
}

export async function deleteOwnerRequest(slug: string, id: string, store: LeadStore | null = leadStore()): Promise<boolean> {
  const s = ownerStore(store);
  return s === null ? false : s.deleteForTenant(slug, id);
}

export async function setOwnerNotRequest(slug: string, id: string, notRequest: boolean, store: LeadStore | null = leadStore()): Promise<boolean> {
  const s = ownerStore(store);
  return s === null ? false : s.setNotRequest(slug, id, notRequest);
}

// Issue #178: a custom order's fields and its artwork file count follow, empty on every other request.
const CSV_HEADER = [
  "Received (UTC)",
  "Name",
  "Phone",
  "Email",
  "What they need",
  "Town or ZIP",
  "Year make and model",
  "Not a request",
  ...CUSTOM_ORDER_FIELD_KEYS.map((k) => CUSTOM_ORDER_FIELD_SPECS[k].ownerLabel),
  CUSTOM_ORDER_FILE_COUNT_LABEL,
];

/** One CSV cell: always quoted, quotes doubled, and a leading = + - @ tab or CR defused so a spreadsheet never runs it as a formula. */
function cell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return `"${safe.replace(/"/g, '""')}"`;
}

/** Every request of this tenant as CSV (RFC 4180, CRLF rows), or null when the store cannot list them. */
export async function ownerRequestsCsv(slug: string, store: LeadStore | null = leadStore()): Promise<string | null> {
  const rows = await ownerRequests(slug, store);
  if (rows === null) return null;
  // The header is fixed text with no comma or quote; the cells are quoted.
  const lines = [CSV_HEADER.join(",")];
  for (const r of rows) {
    lines.push(
      [
        r.receivedAt,
        r.name,
        r.phone,
        r.email ?? "",
        r.message ?? "",
        r.extra.town_or_zip ?? "",
        r.extra.vehicle ?? "",
        r.notRequest ? "yes" : "no",
        ...CUSTOM_ORDER_FIELD_KEYS.map((k) => r.extra[k] ?? ""),
        r.extra[CUSTOM_ORDER_FILE_COUNT_KEY] ?? "",
      ]
        .map(cell)
        .join(","),
    );
  }
  return lines.join("\r\n") + "\r\n";
}
