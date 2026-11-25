import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { TierId } from "@/lib/providers/billing";
import { OWNED_SLUGS_LIMIT, type SubscriptionFields, type SubscriptionRow } from "@/lib/providers/db/types";
import { selectDataBackend, storeDb } from "@/app/_lib/data-backend";
import { holdsPlan, normalizeOwnerEmail, sameBusiness } from "./same-business";
import type { SubscriptionState } from "./state";

/**
 * The subscription record, one per slug: the one place that carries claim,
 * subscription and publish state together, mirroring how
 * `src/app/_lib/sites/store.ts` is the site record.
 *
 * Every function that touches storage returns a Promise in both backends
 * (ADR-0017 decision 1). `DATA_BACKEND` is read once, at module load; `root`
 * is the files backend's configuration and is ignored in postgres mode.
 *
 * ## files: `data/subscriptions/<slug>.json`
 * Gitignored JSON, Node only. MULTI-INSTANCE WARNING, same posture as
 * `sites/store.ts` and ADR-0012 decision 5: a webhook landing on instance B
 * will not see a claim written on instance A. The files backend refuses to
 * load on Vercel for that reason (ADR-0017 decision 2).
 *
 * ## postgres: the `subscriptions` table (0003), one row per tenant
 * Column names are the snake_case of the fields below; `slug` resolves to
 * `tenant_id` through `tenants`, so a subscription can only be saved for a
 * slug that has a tenants row (claim always does: the record gate runs
 * first). `processedEventKeys -> processed_event_keys text[]` and `receipts
 * -> receipts jsonb` are grow-only ledgers: `saveSubscription` writes the
 * scalar columns and both ledgers whole, and only over the version it read
 * (below), so one instance's save can never erase an event key another
 * instance just recorded. A slug with no row reads as `emptySubscription`,
 * exactly as a slug with no file does.
 *
 * ## Billing anchor day
 * A data-modeling decision this sprint had to make with no source in the
 * brief, so it is documented here rather than left implicit: the anchor day
 * is the calendar day-of-month of first activation (`startedAt`), clamped to
 * 1-28 so month-length arithmetic never has to decide what "the 31st" means
 * in February. `currentPeriodEnd` is the anchor day one calendar month after
 * the period it was last set from. A real renewal cron would recompute it
 * monthly; Phase 1 sets it once at `checkout.completed` and again at any
 * future reactivation, which is honest because nothing here claims to have
 * actually billed a second month.
 */

export interface StoreRoot {
  subscriptionsRoot: string;
}

export function defaultStoreRoot(): StoreRoot {
  return {
    subscriptionsRoot: process.env.NORTHLIGHT_SUBSCRIPTIONS_DIR ?? join(process.cwd(), "data/subscriptions"),
  };
}

/**
 * A receipt row, one per paid charge. Each carries its OWN live flag, copied
 * from the provider's `livemode` on the object that paid (a billing event's
 * `test`, which mirrors it) when the row is written, never defaulted and
 * never inferred from the environment, the key or the host (docs/03 INV-28,
 * "Ruling 2026-09-27 (sprint hh), the live billing lines", the key and
 * condition (a)). `live` is null or absent on a row written before the flag
 * existed: the account page then renders neither the live nor the test row.
 */
export type ReceiptLine = CheckoutReceiptLine | InvoiceReceiptLine;

/** The first charge of a TEST checkout (the fake, or Stripe test mode), as the checkout event recorded it. */
export interface CheckoutReceiptLine {
  readonly key: string;
  readonly type: "checkout.completed";
  readonly at: string;
  readonly tier: TierId;
  readonly priceUsd: number;
  /** Written only by a test checkout; a live first charge is recorded from its paid invoice instead. */
  readonly test: true;
  readonly live?: boolean | null;
}

/**
 * A paid invoice (renewals included, and a live checkout's first invoice):
 * the amount actually paid and the tier of the invoice's OWN price, never the
 * tenant's current tier (null when that price maps to no tier).
 */
export interface InvoiceReceiptLine {
  readonly key: string;
  readonly type: "invoice.paid";
  /** When the invoice was paid. */
  readonly at: string;
  readonly invoiceId: string;
  /** Integer minor units, as the provider reports `amount_paid`. */
  readonly amountPaidCents: number;
  /** Lowercase ISO code, as the provider reports it. */
  readonly currency: string;
  readonly tier: TierId | null;
  readonly live: boolean | null;
}

export interface SubscriptionRecord {
  slug: string;
  state: SubscriptionState;
  ownerEmail: string | null;
  accountId: string | null;
  claimedAt: string | null;
  tier: TierId | null;
  startedAt: string | null;
  billingAnchorDay: number | null;
  currentPeriodEnd: string | null;
  canceledAt: string | null;
  /** Set once, the first time this slug ever reaches "active". Never cleared
   * on cancel: it is a historical fact, "this tenant was published starting
   * on X", not a live flag. Current live status is `state === "active"`. */
  publishedAt: string | null;
  /** The billing provider's checkout session id behind the current or most
   * recent subscription. The fake's `cancelSubscription`/`failPayment` are
   * keyed by session id, not tenant slug (`src/lib/providers/billing/fake.ts`),
   * so this is what the cancel action and a fail-payment simulation call
   * back with. */
  activeSessionId: string | null;
  /**
   * The subscription's own mode at the provider: true live, false test,
   * null when not known. Copied from the provider's `livemode` on the
   * subscription's own objects (a billing event's `test`, which mirrors it)
   * and nothing else; never defaulted, never inferred from the environment,
   * the key or the host. The account page keys every mode-worded line on it,
   * and a null renders neither version (docs/03 INV-28, sprint hh ruling).
   */
  live: boolean | null;
  /** Idempotency ledger for webhook-shaped events: `${type}:${sessionId}:
   * ${occurredAt}`, derived from the event's own content rather than a
   * provider-assigned id, since `BillingEvent` carries none. */
  processedEventKeys: string[];
  receipts: ReceiptLine[];
}

export function emptySubscription(slug: string): SubscriptionRecord {
  return {
    slug,
    state: "none",
    ownerEmail: null,
    accountId: null,
    claimedAt: null,
    tier: null,
    startedAt: null,
    billingAnchorDay: null,
    currentPeriodEnd: null,
    canceledAt: null,
    publishedAt: null,
    activeSessionId: null,
    live: null,
    processedEventKeys: [],
    receipts: [],
  };
}

const flagOf = (value: unknown): boolean | null => (typeof value === "boolean" ? value : null);

/** A record as stored, with `live` read strictly: a file written before the flag existed reads null, never a guess. */
function normalized(raw: SubscriptionRecord): SubscriptionRecord {
  return { ...raw, live: flagOf((raw as { live?: unknown }).live) };
}

const BACKEND = selectDataBackend();

function file(slug: string, root: StoreRoot): string {
  return join(root.subscriptionsRoot, `${slug}.json`);
}

/**
 * Issue #298: a save made from a stale read. Another writer (a second webhook,
 * a claim) changed the record after this copy was loaded, so nothing was
 * written. The caller reloads and decides again; `handleBillingEvent` does,
 * a bounded number of times, then lets this throw so the route answers non-2xx
 * and the provider redelivers.
 */
export class SubscriptionConflictError extends Error {
  constructor(readonly slug: string) {
    super(`The subscription record for ${slug} changed after it was read. Nothing was written.`);
    this.name = "SubscriptionConflictError";
  }
}

/**
 * What each loaded record was read at, kept beside the record rather than in
 * it so a record stays plain data.
 *   version  Postgres: the row's `updated_at` as stored. Files: the file's
 *            exact text. Null when there was no row or file. `STALE` marks a
 *            copy that another writer has already moved past.
 *   tokens   the save tokens stored with the record (below).
 */
const STALE = Symbol("stale");
interface Held {
  readonly version: string | null | typeof STALE;
  readonly tokens: readonly string[];
}
const versions = new WeakMap<SubscriptionRecord, Held>();

/**
 * Every conditional save stores one random token in `processed_event_keys`, in
 * the same statement as everything else. A save whose answer was lost (a 5xx,
 * timeout or dropped connection after the commit, then a retry that matches no
 * row) is told apart from a real conflict by finding its own token on a fresh
 * read. A timestamp could not do that: two writers can share a millisecond.
 * Tokens are never removed, so a later writer cannot hide an earlier one. They
 * are not events, so a loaded record's `processedEventKeys` leaves them out
 * and the next save writes them back.
 */
export const SAVE_TOKEN_PREFIX = "save_token:";

function hold(record: SubscriptionRecord, version: string | null): SubscriptionRecord {
  const tokens = record.processedEventKeys.filter((k) => k.startsWith(SAVE_TOKEN_PREFIX));
  record.processedEventKeys = record.processedEventKeys.filter((k) => !k.startsWith(SAVE_TOKEN_PREFIX));
  versions.set(record, { version, tokens });
  return record;
}

export async function loadSubscription(slug: string, root: StoreRoot = defaultStoreRoot()): Promise<SubscriptionRecord> {
  if (BACKEND === "postgres") {
    const { row, version } = await storeDb().subscriptions.getVersioned(slug);
    return hold(row ? recordFromRow(slug, row) : emptySubscription(slug), version);
  }
  const f = file(slug, root);
  if (!existsSync(f)) return hold(emptySubscription(slug), null);
  const text = readFileSync(f, "utf8");
  return hold(normalized(JSON.parse(text) as SubscriptionRecord), text);
}

/**
 * Reads the row again and answers whether the write carrying `token` is
 * stored. If it is still the newest write (its token is the last ledger
 * entry: every later save or ledger append adds after it), the row's version
 * is that write's own and the caller may save again from it. Otherwise another
 * writer has moved on, and the caller's copy is `STALE`: the write counts, but
 * a further save from that copy conflicts.
 */
async function storedWrite(slug: string, token: string): Promise<{ version: string | typeof STALE } | null> {
  const { row, version } = await storeDb().subscriptions.getVersioned(slug);
  if (!row || version === null || !row.processedEventKeys.includes(token)) return null;
  return { version: row.processedEventKeys.at(-1) === token ? version : STALE };
}

async function writeConditionally(record: SubscriptionRecord, version: string | null, ledgerKeys: readonly string[], token: string): Promise<string | typeof STALE> {
  let result;
  try {
    result = await storeDb().subscriptions.writeIfCurrent(record.slug, version, fieldsFromRecord(record), {
      processedEventKeys: ledgerKeys,
      receipts: record.receipts,
    });
  } catch (err) {
    // The error does not say whether the statement committed. Only a read that
    // finds our token turns it into a success; otherwise it is thrown as it was.
    const found = await storedWrite(record.slug, token).catch(() => null);
    if (found) return found.version;
    throw err;
  }
  if (result.written) return result.version;
  // No row matched: another writer, or our own first attempt whose answer was
  // lost before the client retried. A failed read here throws, never guesses.
  const found = await storedWrite(record.slug, token);
  if (found) return found.version;
  throw new SubscriptionConflictError(record.slug);
}

/** A save of a record that never came from `loadSubscription`. A programming error, so nothing is written. */
export class UnversionedSaveError extends Error {
  constructor(readonly slug: string) {
    super(`The subscription record for ${slug} was not loaded, so a save cannot be conditional. Pass the record it was copied from as basedOn. Nothing was written.`);
    this.name = "UnversionedSaveError";
  }
}

/**
 * Writes the record, scalars and both ledgers together, only if the stored
 * record is still the one it was read from; otherwise it throws
 * `SubscriptionConflictError` and writes nothing. Postgres does that in one
 * conditional statement (`subscriptions.writeIfCurrent`), so an event key is
 * stored in the same write as the status it belongs to. Files do it with a
 * synchronous compare and write, which is atomic inside one Node process (the
 * only place that backend runs). A copy made with `{ ...record }` carries no
 * version: pass the record it was copied from as `basedOn`, or the save throws
 * `UnversionedSaveError`.
 */
export async function saveSubscription(record: SubscriptionRecord, root: StoreRoot = defaultStoreRoot(), basedOn: SubscriptionRecord = record): Promise<void> {
  const held = versions.get(basedOn);
  if (!held) throw new UnversionedSaveError(record.slug);
  if (held.version === STALE) throw new SubscriptionConflictError(record.slug);
  const token = `${SAVE_TOKEN_PREFIX}${randomUUID()}`;
  // The new token goes last: `storedWrite` relies on that.
  const tokens = [...held.tokens, token];
  const ledgerKeys = [...record.processedEventKeys.filter((k) => !k.startsWith(SAVE_TOKEN_PREFIX)), ...tokens];
  if (BACKEND === "postgres") {
    const version = await writeConditionally(record, held.version, ledgerKeys, token);
    versions.set(record, { version, tokens });
    return;
  }
  const f = file(record.slug, root);
  mkdirSync(root.subscriptionsRoot, { recursive: true });
  const current = existsSync(f) ? readFileSync(f, "utf8") : null;
  if (current !== held.version) throw new SubscriptionConflictError(record.slug);
  const text = JSON.stringify({ ...record, processedEventKeys: ledgerKeys }, null, 2);
  writeFileSync(f, text, "utf8");
  versions.set(record, { version: text, tokens });
}

/**
 * Writes the record without reading first, whatever is stored: for fixtures
 * and seeding only. Request and webhook code uses `saveSubscription`.
 * Postgres writes the scalar columns and appends missing ledger entries; files
 * replace the whole file.
 */
export async function overwriteSubscription(record: SubscriptionRecord, root: StoreRoot = defaultStoreRoot()): Promise<void> {
  if (BACKEND === "postgres") {
    const db = storeDb();
    await db.subscriptions.upsert(record.slug, fieldsFromRecord(record));
    for (const key of record.processedEventKeys) await db.subscriptions.appendProcessedEventKey(record.slug, key);
    for (const receipt of record.receipts) await db.subscriptions.appendReceipt(record.slug, receipt);
    return;
  }
  mkdirSync(root.subscriptionsRoot, { recursive: true });
  writeFileSync(file(record.slug, root), JSON.stringify(record, null, 2), "utf8");
}

/**
 * Every slug with a subscription record, sorted. The operator console's list;
 * the request paths never enumerate, they already know their slug. Files: the
 * `.json` files directly inside the root (the `checkout/` subdirectory beside
 * them holds checkout contexts, not subscriptions). Postgres: the provider's
 * ops-only listing of `subscriptions`, ordered by slug.
 */
export async function listSubscriptionSlugs(root: StoreRoot = defaultStoreRoot()): Promise<string[]> {
  if (BACKEND === "postgres") {
    const rows = await storeDb().subscriptions.listForOps();
    return rows.map((row) => row.slug);
  }
  if (!existsSync(root.subscriptionsRoot)) return [];
  return readdirSync(root.subscriptionsRoot, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".json"))
    .map((entry) => entry.name.slice(0, -".json".length))
    .sort();
}

/**
 * Issue #85: every slug whose owner is this address, sorted, at most
 * `OWNED_SLUGS_LIMIT`. The signed-out sign-in link form's read and nothing
 * else's. Postgres: `subscriptions.slugsOwnedBy` (slugs only). Files: every
 * record, by its stored owner email. Pass the address normalized.
 */
export async function subscriptionSlugsOwnedBy(ownerEmail: string, root: StoreRoot = defaultStoreRoot()): Promise<string[]> {
  const email = normalizeOwnerEmail(ownerEmail);
  if (email === null) return [];
  if (BACKEND === "postgres") return storeDb().subscriptions.slugsOwnedBy(email);
  const owned: string[] = [];
  for (const slug of await listSubscriptionSlugs(root)) {
    if (normalizeOwnerEmail((await loadSubscription(slug, root)).ownerEmail) === email) owned.push(slug);
  }
  return owned.slice(0, OWNED_SLUGS_LIMIT);
}

/**
 * Issue #38: whether another tenant of the same business already holds a plan
 * (`./same-business.ts`), so this slug may not open a checkout. Yes or no
 * only. Postgres: `subscriptions.planHeldElsewhere` (owner email, and the
 * tenants' place id when both have one). Files: every record beside this
 * one, by owner email (files mode keeps no place id).
 */
export async function businessPlanHeldElsewhere(slug: string, ownerEmails: readonly (string | null)[], root: StoreRoot = defaultStoreRoot()): Promise<boolean> {
  const emails = ownerEmails.map(normalizeOwnerEmail).filter((e): e is string => e !== null);
  if (BACKEND === "postgres") return storeDb().subscriptions.planHeldElsewhere(slug, emails);
  if (emails.length === 0) return false;
  for (const other of await listSubscriptionSlugs(root)) {
    if (other === slug) continue;
    const record = await loadSubscription(other, root);
    if (!holdsPlan(record.state)) continue;
    if (emails.some((email) => sameBusiness({ ownerEmail: email, placeId: null }, { ownerEmail: record.ownerEmail, placeId: null }))) return true;
  }
  return false;
}

/**
 * Adds one key to the record's grow-only `processedEventKeys` ledger and
 * nothing else, so a marker (a sent receipt, a sent ops alert) never rewrites
 * the plan's own fields. True when this call added it. Postgres: the
 * ledger's compare-and-swap append. Files: read, add, write.
 */
export async function appendProcessedEventKey(slug: string, key: string, root: StoreRoot = defaultStoreRoot()): Promise<boolean> {
  if (BACKEND === "postgres") return (await storeDb().subscriptions.appendProcessedEventKey(slug, key)).appended;
  for (let attempt = 1; ; attempt += 1) {
    const record = await loadSubscription(slug, root);
    if (record.processedEventKeys.includes(key)) return false;
    record.processedEventKeys.push(key);
    try {
      await saveSubscription(record, root);
      return true;
    } catch (err) {
      if (!(err instanceof SubscriptionConflictError) || attempt >= 5) throw err;
    }
  }
}

/** The scalar columns, `live` (0018's `subscriptions.live`) among them. */
function fieldsFromRecord(record: SubscriptionRecord): SubscriptionFields {
  return {
    live: record.live,
    state: record.state,
    ownerEmail: record.ownerEmail,
    accountId: record.accountId,
    claimedAt: record.claimedAt,
    tier: record.tier,
    startedAt: record.startedAt,
    billingAnchorDay: record.billingAnchorDay,
    currentPeriodEnd: record.currentPeriodEnd,
    canceledAt: record.canceledAt,
    publishedAt: record.publishedAt,
    activeSessionId: record.activeSessionId,
  };
}

function recordFromRow(slug: string, row: SubscriptionRow): SubscriptionRecord {
  return {
    slug,
    state: row.state,
    ownerEmail: row.ownerEmail,
    accountId: row.accountId,
    claimedAt: row.claimedAt,
    tier: row.tier,
    startedAt: row.startedAt,
    billingAnchorDay: row.billingAnchorDay,
    currentPeriodEnd: row.currentPeriodEnd,
    canceledAt: row.canceledAt,
    publishedAt: row.publishedAt,
    activeSessionId: row.activeSessionId,
    live: row.live,
    processedEventKeys: [...row.processedEventKeys],
    // As stored: the provider checks every row against its receipt schema on
    // read, and a checkout row written before the flag existed reads without
    // one (no row renders), never a guess.
    receipts: row.receipts.map((r) => ({ ...r })),
  };
}

/** Day-of-month of `date`, clamped so the anchor never lands on the 29th,
 * 30th or 31st, which is what keeps `addOneMonthClamped` simple. */
export function anchorDayFrom(date: Date): number {
  return Math.min(date.getUTCDate(), 28);
}

/** Advances `date` by one calendar month, landing on `anchorDay` in UTC. */
export function addOneMonthClamped(date: Date, anchorDay: number): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, anchorDay));
}
