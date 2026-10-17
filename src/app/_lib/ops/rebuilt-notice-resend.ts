import { refuseSampleTenant } from "@/app/_lib/samples/refuse";
import { isSiteLinkOnly } from "@/app/_lib/photos/copy";
import { composeSiteRebuiltEmail, G1_NOTICE_APPROVED } from "@/app/_lib/sites/rebuilt-notice";
import type { NoticeSender } from "@/app/_lib/sites/regenerate";
import { lifecycleLedger, type LedgerRow, type LifecycleLedger } from "./customer-write";
import { thrownKind } from "./write-audit";

/**
 * Compliance condition G2 (docs/03 INV-28, status 2026-09-27, wave 2): a
 * `site_rebuilt` notice that failed to send lists in needs-attention, and a
 * console act re-sends it from the pinned composer and the stored
 * `created_at`, WITHOUT regenerating, only while the version it describes is
 * still the one served. ADR-0023 decision 5 ("a failed send ... shows in
 * needs-attention").
 *
 * THE RECORD. The regenerate's own ops_audit row (`site.regenerate`, outcome
 * `promoted`) carries `notice` (`sent`, `not_claimed`, or `failed:<Class>`),
 * and since sprint ff wave 3 the promoted version's `ref` and its `rebuiltAt`
 * (the row's `created_at`). A re-send writes one `site.rebuilt_notice` row
 * naming the same ref and its own notice outcome. The notice is owed while the
 * tenant's LATEST promoted regenerate failed its notice and no later re-send
 * for that ref went out. A later promoted regenerate replaces the question:
 * its own row says whether its notice went.
 *
 * THE RE-SEND. Plain confirm, from `/ops/generation/act` (`resend_notice`),
 * behind `requireWriteOperator`, CSRF checked; see `generation-write.ts`. The
 * preflight refuses by name and sends nothing: no ledger, nothing owed, a row
 * written before refs were recorded (`no_record`), the version no longer
 * served (`not_served`: a photo promote or another regenerate swapped since,
 * so "it has replaced the old version" would describe a site that is not
 * there), and the G1 preflight's own checks (sender, watched reply-to, account
 * address, a site link that is only a site link, approved wording). No model
 * call, no store write, no `action_log` row: a notice acts under no grant.
 */

export const REBUILT_NOTICE_AUDIT = {
  regenerate: "site.regenerate",
  resend: "site.rebuilt_notice",
} as const;

const ACTIONS = [REBUILT_NOTICE_AUDIT.regenerate, REBUILT_NOTICE_AUDIT.resend];

/** A site_rebuilt notice still owed to a customer. */
export interface OwedRebuiltNotice {
  readonly slug: string;
  /** The served ref the notice is about; null on a row written before refs were recorded. */
  readonly ref: string | null;
  /** The promoted version's `created_at`, the notice's `{rebuilt_on}`; null likewise. */
  readonly rebuiltAt: string | null;
  /** The latest failure, `failed:<Class>`. */
  readonly notice: string;
  /** When that failure was recorded. */
  readonly at: string;
}

const str = (v: unknown): string | null => (typeof v === "string" && v.trim() !== "" ? v : null);

/** From one tenant's rows, oldest first. */
export function owedFromRows(slug: string, rows: readonly LedgerRow[]): OwedRebuiltNotice | null {
  let promoted = -1;
  for (let i = rows.length - 1; i >= 0; i--) {
    const row = rows[i];
    if (row?.action === REBUILT_NOTICE_AUDIT.regenerate && row.detail?.outcome === "promoted") {
      promoted = i;
      break;
    }
  }
  if (promoted < 0) return null;
  const row = rows[promoted] as LedgerRow;
  const notice = str(row.detail?.notice);
  if (notice === null || !notice.startsWith("failed")) return null;
  const ref = str(row.detail?.ref);
  const rebuiltAt = str(row.detail?.rebuiltAt);
  let last = { notice, at: row.at };
  for (const later of rows.slice(promoted + 1)) {
    if (later.action !== REBUILT_NOTICE_AUDIT.resend || ref === null || str(later.detail?.ref) !== ref) continue;
    const outcome = str(later.detail?.notice) ?? "unknown";
    if (outcome === "sent") return null;
    last = { notice: outcome, at: later.at };
  }
  return { slug, ref, rebuiltAt, notice: last.notice, at: last.at };
}

/** The notice owed to one tenant, or null. Throws when the ledger read does. */
export async function owedRebuiltNotice(ledger: LifecycleLedger, slug: string): Promise<OwedRebuiltNotice | null> {
  return owedFromRows(slug, await ledger.list({ actions: ACTIONS, target: slug, since: new Date(0) }));
}

/** Every tenant owed a site_rebuilt notice, oldest failure first. Null when the ledger cannot be read. */
export async function rebuiltNoticesOwed(ledger: LifecycleLedger | null = lifecycleLedger()): Promise<OwedRebuiltNotice[] | null> {
  if (ledger === null) return null;
  let rows: readonly LedgerRow[];
  try {
    rows = await ledger.list({ actions: ACTIONS, since: new Date(0) });
  } catch {
    return null;
  }
  const bySlug = new Map<string, LedgerRow[]>();
  for (const row of rows) {
    if (!row.target) continue;
    const list = bySlug.get(row.target) ?? [];
    list.push(row);
    bySlug.set(row.target, list);
  }
  const out: OwedRebuiltNotice[] = [];
  for (const [slug, list] of bySlug) {
    const owed = owedFromRows(slug, list);
    if (owed) out.push(owed);
  }
  return out.sort((a, b) => a.at.localeCompare(b.at));
}

// ------------------------------------------------------------------ re-send

export type RebuiltResendRefusal =
  | "ledger_unavailable"
  | "read_failed"
  | "nothing_owed"
  | "no_record"
  | "not_served"
  | "not_found"
  | "no_email_sender"
  | "no_reply_to"
  | "no_recipient"
  | "no_site_link"
  | "notice_unapproved"
  | "notice_facts_missing"
  | "in_progress";

export const REBUILT_RESEND_REFUSALS: readonly RebuiltResendRefusal[] = Object.freeze([
  "ledger_unavailable",
  "read_failed",
  "nothing_owed",
  "no_record",
  "not_served",
  "not_found",
  "no_email_sender",
  "no_reply_to",
  "no_recipient",
  "no_site_link",
  "notice_unapproved",
  "notice_facts_missing",
  "in_progress",
]);

export interface RebuiltResendDeps {
  readonly ledger: () => LifecycleLedger | null;
  /** The ref of the version served now, or null when nothing is served. */
  readonly servedRef: (slug: string) => Promise<string | null>;
  /** `business_facts.displayName`, confirmed, or null when there is no record. */
  readonly businessName: (slug: string) => Promise<string | null>;
  /** The claimed account's address, or null. */
  readonly recipient: (slug: string) => Promise<string | null>;
  /** The INV-14 B5 site link. Throws when none can be made. */
  readonly siteLink: (slug: string) => Promise<string>;
  readonly email: NoticeSender | null;
  readonly replyTo: string | null;
  /** Compliance's approval of the wording. Defaults to `G1_NOTICE_APPROVED`. */
  readonly approved?: boolean;
  readonly now: () => Date;
  /** The business's own zone for the date in the email (ADR-0033). Eastern when absent. */
  readonly timeZone?: (slug: string) => Promise<string>;
}

interface ResendReady {
  readonly owed: OwedRebuiltNotice & { readonly ref: string; readonly rebuiltAt: string };
  readonly to: string;
  readonly replyTo: string;
  readonly siteUrl: string;
  readonly businessName: string;
  readonly email: NoticeSender;
}

/** Everything checked before a re-send, each miss by name; reads only, sends nothing. */
export async function rebuiltResendPreflight(slug: string, deps: RebuiltResendDeps): Promise<ResendReady | RebuiltResendRefusal> {
  const ledger = deps.ledger();
  if (ledger === null) return "ledger_unavailable";
  let owed: OwedRebuiltNotice | null;
  let served: string | null;
  try {
    owed = await owedRebuiltNotice(ledger, slug);
    if (owed === null) return "nothing_owed";
    if (owed.ref === null || owed.rebuiltAt === null) return "no_record";
    served = await deps.servedRef(slug);
  } catch {
    return "read_failed";
  }
  if (served === null || served !== owed.ref) return "not_served";
  if (!deps.email) return "no_email_sender";
  if (!deps.replyTo) return "no_reply_to";
  let to: string | null;
  let businessName: string | null;
  let siteUrl: string;
  try {
    to = await deps.recipient(slug);
    businessName = await deps.businessName(slug);
  } catch {
    return "read_failed";
  }
  if (!to) return "no_recipient";
  try {
    siteUrl = await deps.siteLink(slug);
  } catch {
    return "no_site_link";
  }
  if (!isSiteLinkOnly(siteUrl)) return "no_site_link";
  if (!(deps.approved ?? G1_NOTICE_APPROVED)) return "notice_unapproved";
  if (!businessName) return "not_found";
  return { owed: owed as ResendReady["owed"], to, replyTo: deps.replyTo, siteUrl, businessName, email: deps.email };
}

export type RebuiltResendOutcome =
  | { readonly kind: "refused"; readonly reason: RebuiltResendRefusal }
  | { readonly kind: "sent"; readonly ref: string; readonly rebuiltAt: string }
  | { readonly kind: "failed"; readonly ref: string; readonly rebuiltAt: string; readonly error: string };

const sending = new Set<string>();

/**
 * Re-sends the owed notice, byte for byte the approved `site_rebuilt` block
 * filled with the stored `rebuiltAt`, never a regenerate. One per slug per
 * process: a second click while one sends answers `in_progress`. Never throws
 * after the send; a failed send is an outcome the caller records.
 */
export async function resendRebuiltNotice(slug: string, deps: RebuiltResendDeps): Promise<RebuiltResendOutcome> {
  if (sending.has(slug)) return { kind: "refused", reason: "in_progress" };
  sending.add(slug);
  try {
    const ready = await rebuiltResendPreflight(slug, deps);
    if (typeof ready === "string") return { kind: "refused", reason: ready };
    let message;
    try {
      const timeZone = deps.timeZone ? await deps.timeZone(slug) : undefined;
      message = composeSiteRebuiltEmail(
        {
          to: ready.to,
          replyTo: ready.replyTo,
          businessName: ready.businessName,
          rebuiltAt: ready.owed.rebuiltAt,
          siteUrl: ready.siteUrl,
          ...(timeZone ? { timeZone } : {}),
        },
        deps.now(),
      );
    } catch {
      return { kind: "refused", reason: "notice_facts_missing" };
    }
    const { ref, rebuiltAt } = ready.owed;
    // SG1: never mail about a made-up sample (docs/03 INV-10, sprint kk).
    refuseSampleTenant(slug, "transactional_email");
    try {
      await ready.email.send(message);
      return { kind: "sent", ref, rebuiltAt };
    } catch (err) {
      return { kind: "failed", ref, rebuiltAt, error: thrownKind(err) };
    }
  } finally {
    sending.delete(slug);
  }
}
