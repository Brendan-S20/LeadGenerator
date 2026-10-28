import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { TermsAcceptanceInput, TermsAcceptanceRow } from "@/lib/providers/db/types";
import { validAcceptance } from "@/lib/providers/db/terms-acceptances";
import { selectDataBackend, storeDb } from "@/app/_lib/data-backend";
import { defaultStoreRoot, type StoreRoot } from "./store";

/**
 * Issue #55: the record that a buyer agreed to the Terms before paying.
 *
 * Stripe asks with its own required checkbox (`consent_collection`, only
 * while `STRIPE_TERMS_URL_SET` is on) and reports `consent.terms_of_service`
 * on the completed session. The webhook stores it here with the time and the
 * Terms version, before it saves the subscription record, so a failed write
 * fails the event and Stripe retries it. Postgres: `terms_acceptances`
 * (0036). Files: one JSON file per tenant beside the subscription records.
 */

/**
 * The Terms the checkout links to, named by the effective date printed at the
 * top of `docs/legal/terms.md`, which the /terms page shows. A Terms change
 * moves that date, and `terms-acceptance.test.ts` fails until this moves with
 * it, so a stored version always names wording a buyer could have read.
 */
export const TERMS_VERSION = "2026-10-27";

const BACKEND = selectDataBackend();

function file(slug: string, root: StoreRoot): string {
  return join(root.subscriptionsRoot, "terms", `${slug}.json`);
}

function readFile(slug: string, root: StoreRoot): TermsAcceptanceRow[] {
  const f = file(slug, root);
  return existsSync(f) ? (JSON.parse(readFileSync(f, "utf8")) as TermsAcceptanceRow[]) : [];
}

/** Appends one session's acceptance. A second write for the same session adds nothing. */
export async function recordTermsAcceptance(slug: string, input: TermsAcceptanceInput, root: StoreRoot = defaultStoreRoot()): Promise<void> {
  if (BACKEND === "postgres") {
    await storeDb().termsAcceptances.record(slug, input);
    return;
  }
  const a = validAcceptance("termsAcceptances.record", input);
  const rows = readFile(slug, root);
  if (rows.some((r) => r.sessionId === a.sessionId)) return;
  rows.push({ slug, sessionId: a.sessionId, termsOfService: a.termsOfService, acceptedAt: a.acceptedAt.toISOString(), termsVersion: a.termsVersion, live: a.live });
  mkdirSync(join(root.subscriptionsRoot, "terms"), { recursive: true });
  writeFileSync(file(slug, root), JSON.stringify(rows, null, 2), "utf8");
}

/** The tenant's newest acceptance, or null. */
export async function latestTermsAcceptance(slug: string, root: StoreRoot = defaultStoreRoot()): Promise<TermsAcceptanceRow | null> {
  if (BACKEND === "postgres") return storeDb().termsAcceptances.latest(slug);
  return readFile(slug, root).at(-1) ?? null;
}
