import type { StoredIntake } from "@/app/_lib/intake/store";
import { INTAKE_TRADES } from "@/app/_lib/intake/schema";
import { addBusinessDays } from "@/app/_lib/change-requests/allowance";
import type { LedgerRow } from "./customer-write";
import type { InterestRow } from "./interest";
import { otherRequestDescription } from "./other-request";

/**
 * The Requests inbox (issue #170, phase 3 of #167): one list for the /start
 * build requests (Intake, ADR-0032) and the retired landing form's interest
 * submissions, each with where it stands, who has it, when it is due, the
 * next step, and whether it matches a business we already hold.
 *
 * WHERE THE TRIAGE STATE LIVES (ADR-0065). Neither request table has a status
 * column, and neither grants an update (0007, 0028, 0034), so a request's
 * triage is not written onto the request. It is read back from `ops_audit`,
 * the append-only operator ledger (0014), the way the plan lifecycle reads its
 * owed notices (ADR-0025): each triage act is one ledger row, targeted at the
 * request's key, naming the acting operator, and the state is the fold of
 * those rows in order. Nothing is overwritten, so the history survives a link
 * or a close, which is what the issue asks. No migration.
 *
 * A ledger row carries the request key, a slug, a fixed reason code and the
 * operator's own display name. Never the business name, an address, a phone
 * number or the owner's description: those stay in the request tables.
 *
 * Pure apart from the types: the page does the reads (`request-inbox-read.ts`).
 */

export type RequestKind = "start" | "interest";

export type RequestStatus = "new" | "researching" | "accepted" | "declined" | "linked" | "created" | "closed";

export const REQUEST_STATUS_LABEL: Readonly<Record<RequestStatus, string>> = {
  new: "New",
  researching: "Researching",
  accepted: "Accepted, ready to build",
  declined: "Declined",
  linked: "Linked to a business",
  created: "Business record created",
  closed: "Closed",
};

/** The ledger actions a triage act writes. `intake.create_prospect` is the existing Create act (issue #56). */
export const REQUEST_AUDIT = {
  research: "request.research",
  accept: "request.accept",
  decline: "request.decline",
  link: "request.link",
  close: "request.close",
  reopen: "request.reopen",
  created: "intake.create_prospect",
} as const;

export const REQUEST_AUDIT_ACTIONS: readonly string[] = Object.values(REQUEST_AUDIT);

/** Why a request was closed. A fixed list, so the ledger never carries free text. */
export const CLOSE_REASONS = ["not_a_fit", "duplicate", "no_reply", "answered_by_email", "withdrawn", "spam_or_test"] as const;
export type CloseReason = (typeof CLOSE_REASONS)[number];

export const CLOSE_REASON_LABEL: Readonly<Record<CloseReason, string>> = {
  not_a_fit: "Not a business we build for",
  duplicate: "Duplicate of another request",
  no_reply: "No reply from the owner",
  answered_by_email: "Answered by email, no site",
  withdrawn: "The owner withdrew it",
  spam_or_test: "Spam or a test",
};

export function isCloseReason(value: unknown): value is CloseReason {
  return typeof value === "string" && (CLOSE_REASONS as readonly string[]).includes(value);
}

/**
 * Why an Other business request was declined (issue #242). A fixed list for
 * the same reason: ADR-0065 keeps free text out of the ledger.
 */
export const DECLINE_REASONS = ["cannot_build", "not_allowed", "outside_area", "not_enough_detail", "not_a_business"] as const;
export type DeclineReason = (typeof DECLINE_REASONS)[number];

export const DECLINE_REASON_LABEL: Readonly<Record<DeclineReason, string>> = {
  cannot_build: "We cannot build a good site for this kind of business",
  not_allowed: "A kind of business we do not take",
  outside_area: "Outside where we work",
  not_enough_detail: "Not enough detail to decide",
  not_a_business: "Not a real business",
};

export function isDeclineReason(value: unknown): value is DeclineReason {
  return typeof value === "string" && (DECLINE_REASONS as readonly string[]).includes(value);
}

/**
 * An internal reply target for a request that is still open: one business
 * day from when it arrived. It is the operator's own target, not a promise
 * to the owner; /start promises only that we reply by email.
 */
export const REQUEST_REPLY_TARGET_BUSINESS_DAYS = 1;

const REQUEST_ID = /^[A-Za-z0-9._-]{1,200}$/;

/** `start:<id>` or `interest:<id>`: the ledger target for a request. */
export function requestKey(kind: RequestKind, id: string): string {
  return `${kind}:${id}`;
}

export function parseRequestKey(key: unknown): { kind: RequestKind; id: string } | null {
  if (typeof key !== "string") return null;
  const at = key.indexOf(":");
  if (at < 0) return null;
  const kind = key.slice(0, at);
  const id = key.slice(at + 1);
  if ((kind !== "start" && kind !== "interest") || !REQUEST_ID.test(id)) return null;
  return { kind, id };
}

// --------------------------------------------------------------- requests

export type RequestTrade =
  | { readonly kind: "trade"; readonly label: string; readonly pack: string }
  /** An Other business request (#240): the owner's own words, no pack, manual review. */
  | { readonly kind: "other"; readonly description: string }
  /** An interest submission names no trade. */
  | { readonly kind: "none" };

export interface InboxRequest {
  readonly key: string;
  readonly kind: RequestKind;
  readonly id: string;
  readonly receivedAt: string | null;
  readonly businessName: string;
  readonly contactName: string | null;
  readonly email: string;
  readonly phone: string | null;
  readonly city: string | null;
  readonly state: string | null;
  readonly website: string | null;
  readonly trade: RequestTrade;
  /** Why the stored row could not be read, or null. */
  readonly unreadable: string | null;
  /** The whole /start record, for the detail view. */
  readonly start: StoredIntake | null;
}

export function fromIntake(row: StoredIntake): InboxRequest {
  const other = otherRequestDescription(row.trade);
  const known = INTAKE_TRADES.find((t) => t.id === row.trade);
  const trade: RequestTrade = other !== null ? { kind: "other", description: other } : known ? { kind: "trade", label: known.label, pack: known.pack } : { kind: "none" };
  return {
    key: requestKey("start", row.id),
    kind: "start",
    id: row.id,
    receivedAt: row.submittedAt || null,
    businessName: row.businessName,
    contactName: row.ownerName || null,
    email: row.email,
    phone: row.phone || null,
    city: row.city || null,
    state: row.state,
    website: row.website,
    trade,
    unreadable: row.error,
    start: row,
  };
}

export function fromInterest(row: InterestRow): InboxRequest {
  return {
    key: requestKey("interest", row.file),
    kind: "interest",
    id: row.file,
    receivedAt: row.submittedAt || null,
    businessName: row.businessName ?? "",
    contactName: null,
    email: row.email ?? "",
    phone: null,
    city: row.city ?? null,
    state: row.state ?? null,
    website: null,
    trade: { kind: "none" },
    unreadable: row.error,
    start: null,
  };
}

export const SOURCE_LABEL: Readonly<Record<RequestKind, string>> = {
  start: "Request your site (/start)",
  interest: "Landing interest form (retired)",
};

// ------------------------------------------------------------------ triage

export type TriageAction = "research" | "accept" | "decline" | "link" | "created" | "close" | "reopen";

export interface TriageEvent {
  readonly at: string;
  readonly action: TriageAction;
  /** The operator's display name as the act recorded it; null when the row predates it (Create). */
  readonly by: string | null;
  readonly slug: string | null;
  readonly reason: CloseReason | null;
  /** Why it was declined, on a decline only (issue #242). */
  readonly declineReason?: DeclineReason;
}

export interface TriageState {
  readonly status: RequestStatus;
  readonly assignee: string | null;
  readonly slug: string | null;
  readonly closeReason: CloseReason | null;
  /** Set only while the request is declined (issue #242). */
  readonly declineReason?: DeclineReason;
  /** Every act on this request, oldest first. */
  readonly events: readonly TriageEvent[];
}

export const NEW_TRIAGE: TriageState = { status: "new", assignee: null, slug: null, closeReason: null, events: [] };

const SLUG = /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/;

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value.trim().slice(0, 80) : null;
}

/** One ledger row as a triage event, with the request key it belongs to, or null for a row this inbox does not read. */
export function triageEventOf(row: LedgerRow): { key: string; event: TriageEvent } | null {
  const d = row.detail ?? {};
  if (row.action === REQUEST_AUDIT.created) {
    // Issue #56's row: target is the slug, `detail.request` the /start id.
    const id = text(d.request);
    if (id === null || row.target === null || !SLUG.test(row.target) || !REQUEST_ID.test(id)) return null;
    return { key: requestKey("start", id), event: { at: row.at, action: "created", by: text(d.by), slug: row.target, reason: null } };
  }
  const action = (Object.keys(REQUEST_AUDIT) as (keyof typeof REQUEST_AUDIT)[]).find((k) => REQUEST_AUDIT[k] === row.action);
  if (!action || action === "created" || parseRequestKey(row.target) === null) return null;
  const slug = typeof d.slug === "string" && SLUG.test(d.slug) ? d.slug : null;
  if (action === "link" && slug === null) return null;
  const reason = isCloseReason(d.reason) ? d.reason : null;
  if (action === "close" && reason === null) return null;
  if (action === "accept" || action === "decline") {
    // Issue #242: only a /start request can be an Other business request.
    if (parseRequestKey(row.target)?.kind !== "start") return null;
    const base = { at: row.at, action, by: text(d.by), slug: null, reason: null };
    if (action === "accept") return { key: row.target as string, event: base };
    return isDeclineReason(d.reason) ? { key: row.target as string, event: { ...base, declineReason: d.reason } } : null;
  }
  return { key: row.target as string, event: { at: row.at, action, by: text(d.by), slug: action === "link" ? slug : null, reason: action === "close" ? reason : null } };
}

/** Whether an Accept changes a request that stands here (issue #242). A declined one is reopened first. */
export function canAccept(status: RequestStatus): boolean {
  return status === "new" || status === "researching";
}

/** Whether a Decline changes a request that stands here (issue #242). An accepted one can still be declined. */
export function canDecline(status: RequestStatus): boolean {
  return canAccept(status) || status === "accepted";
}

/** Folds a request's events, oldest first, into where it stands. A reopen returns to the state before the close or the decline. */
export function foldTriage(events: readonly TriageEvent[]): TriageState {
  let state: TriageState = NEW_TRIAGE;
  let beforeClose: TriageState | null = null;
  for (const e of events) {
    switch (e.action) {
      case "research":
        if (state.status === "new" || state.status === "researching") state = { ...state, status: "researching", assignee: e.by ?? state.assignee };
        else state = { ...state, assignee: e.by ?? state.assignee };
        break;
      case "accept":
        if (canAccept(state.status)) state = { ...state, status: "accepted", assignee: state.assignee ?? e.by };
        break;
      case "decline":
        if (!canDecline(state.status)) break;
        beforeClose = state;
        state = { ...state, status: "declined", declineReason: e.declineReason, assignee: state.assignee ?? e.by };
        break;
      case "link":
        // A late link or create cannot overwrite a recorded decline either; reopen it first.
        if (state.status === "declined") break;
        state = { ...state, status: "linked", slug: e.slug, assignee: state.assignee ?? e.by };
        break;
      case "created":
        if (state.status === "declined") break;
        state = { ...state, status: "created", slug: e.slug, assignee: state.assignee ?? e.by };
        break;
      case "close":
        // A late close cannot overwrite a recorded decline; reopen it first.
        if (state.status === "declined") break;
        if (state.status !== "closed") beforeClose = state;
        state = { ...state, status: "closed", closeReason: e.reason };
        break;
      case "reopen":
        if (isFinished(state.status)) state = { ...(beforeClose ?? NEW_TRIAGE), events: state.events };
        beforeClose = null;
        break;
    }
    state = { ...state, events: [...state.events, e] };
  }
  return state;
}

/** Every request's triage, by key, from the ledger rows (any order). */
export function triageByKey(rows: readonly LedgerRow[]): Map<string, TriageState> {
  const grouped = new Map<string, TriageEvent[]>();
  const sorted = [...rows].sort((a, b) => a.at.localeCompare(b.at));
  for (const row of sorted) {
    const found = triageEventOf(row);
    if (!found) continue;
    const list = grouped.get(found.key) ?? [];
    list.push(found.event);
    grouped.set(found.key, list);
  }
  const out = new Map<string, TriageState>();
  for (const [key, events] of grouped) out.set(key, foldTriage(events));
  return out;
}

// ----------------------------------------------------------------- matches

/** What the inbox knows about one business record, to match a request against. */
export interface BusinessIndexEntry {
  readonly slug: string;
  readonly name: string | null;
  readonly phone: string | null;
  /** Domains the business is known by: its own domain, its facts email's domain. */
  readonly domains: readonly string[];
}

export type MatchField = "name" | "phone" | "domain";

export interface BusinessMatch {
  readonly slug: string;
  readonly name: string | null;
  readonly on: readonly MatchField[];
}

const NAME_TAIL = /\s+(llc|l l c|inc|incorporated|co|company|corp|corporation|ltd)$/;

/** A business name reduced for comparison: case, punctuation, "&", and a trailing company form ignored. */
export function nameKey(name: string | null | undefined): string {
  const base = (name ?? "")
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
  return base.replace(NAME_TAIL, "").trim();
}

/** The last ten digits of a US phone, or null. */
export function phoneKey(phone: string | null | undefined): string | null {
  const digits = (phone ?? "").replace(/\D/g, "").replace(/^1(\d{10})$/, "$1");
  return digits.length === 10 ? digits : null;
}

/** Mailbox providers whose domain says nothing about the business. */
const SHARED_MAIL = new Set([
  "gmail.com", "googlemail.com", "yahoo.com", "hotmail.com", "outlook.com", "live.com", "msn.com", "aol.com", "icloud.com", "me.com",
  "mac.com", "comcast.net", "att.net", "sbcglobal.net", "verizon.net", "proton.me", "protonmail.com", "ymail.com", "charter.net", "example.com",
]);

/** A host name reduced for comparison (no scheme, path, port or `www.`), or null for a shared mailbox domain or nothing usable. */
export function domainKey(value: string | null | undefined): string | null {
  if (!value) return null;
  let host = value.trim().toLowerCase();
  if (host.includes("@")) host = host.slice(host.lastIndexOf("@") + 1);
  host = host.replace(/^[a-z]+:\/\//, "").replace(/[/?#:].*$/, "").replace(/^www\./, "").replace(/\.$/, "");
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(host) || SHARED_MAIL.has(host)) return null;
  return host;
}

/** The businesses a request matches, on name, phone or domain, strongest first. */
export function matchBusinesses(req: InboxRequest, index: readonly BusinessIndexEntry[]): BusinessMatch[] {
  if (req.unreadable) return [];
  const name = nameKey(req.businessName);
  const phone = phoneKey(req.phone);
  const domains = [domainKey(req.website), domainKey(req.email)].filter((d): d is string => d !== null);
  const out: BusinessMatch[] = [];
  for (const b of index) {
    const on: MatchField[] = [];
    if (name.length >= 3 && nameKey(b.name) === name) on.push("name");
    if (phone !== null && phoneKey(b.phone) === phone) on.push("phone");
    const theirs = b.domains.map(domainKey).filter((d): d is string => d !== null);
    if (domains.some((d) => theirs.includes(d))) on.push("domain");
    if (on.length > 0) out.push({ slug: b.slug, name: b.name, on });
  }
  return out.sort((a, b) => b.on.length - a.on.length || (a.name ?? a.slug).localeCompare(b.name ?? b.slug));
}

export const MATCH_FIELD_LABEL: Readonly<Record<MatchField, string>> = { name: "name", phone: "phone", domain: "domain" };

// ---------------------------------------------------------------- the rows

export interface InboxRow {
  readonly request: InboxRequest;
  readonly triage: TriageState;
  readonly matches: readonly BusinessMatch[];
  /** The internal reply target while open, ISO; null once linked, created or closed. */
  readonly due: string | null;
  readonly overdue: boolean;
  readonly nextStep: string;
  /** The actions this request offers (the page draws them only for a write-capable session). */
  readonly canCreate: boolean;
  /** Issue #242: offered only on a readable Other business request, by where it stands. */
  readonly canAccept: boolean;
  readonly canDecline: boolean;
}

/** Accepted is still open work: the owner has not been answered and nothing is built (issue #242). */
export function isOpen(status: RequestStatus): boolean {
  return status === "new" || status === "researching" || status === "accepted";
}

/** Turned away, by a close or a decline; Reopen undoes either. */
export function isFinished(status: RequestStatus): boolean {
  return status === "closed" || status === "declined";
}

export function dueOf(req: InboxRequest, triage: TriageState): string | null {
  if (!isOpen(triage.status) || req.receivedAt === null) return null;
  const t = Date.parse(req.receivedAt);
  return Number.isFinite(t) ? addBusinessDays(new Date(t), REQUEST_REPLY_TARGET_BUSINESS_DAYS).toISOString() : null;
}

export function nextStepOf(req: InboxRequest, triage: TriageState, matches: readonly BusinessMatch[]): string {
  if (req.unreadable) return "The stored request could not be read. Check it under Diagnostics.";
  switch (triage.status) {
    case "closed":
      return "Nothing. Reopen it if it was closed by mistake.";
    case "declined":
      return "Reply to the owner by email if you have not; nothing was sent. Reopen it if it was declined by mistake.";
    case "accepted":
      return "Ready to build. Reply to the owner by email; nothing was sent. Then link it to its business record.";
    case "linked":
    case "created":
      return "Work continues on the business record.";
    default:
      break;
  }
  const started = triage.status === "researching";
  if (req.trade.kind === "other") {
    return started
      ? "Accept or decline it, then reply to the owner by email. Nothing is sent from here."
      : "Manual review: read what they do, accept or decline it, then reply by email. Nothing is built or sent from it.";
  }
  if (matches.length > 0) return "It may be a business we already hold. Check the match, then link it or create a record.";
  if (req.kind === "interest") return started ? "Link it to a business record, or close it with a reason." : "Research it. It names no trade, so link it to a record or close it.";
  return started ? "Create the business record, or link it to one we hold." : "Research the business, then create its record or link it.";
}

/** The rows, in inbox order: open requests first (overdue, then oldest due), then the rest newest first. */
export function inboxRows(
  requests: readonly InboxRequest[],
  triage: ReadonlyMap<string, TriageState>,
  index: readonly BusinessIndexEntry[],
  now: Date,
): InboxRow[] {
  const rows = requests.map((request): InboxRow => {
    const t = triage.get(request.key) ?? NEW_TRIAGE;
    const matches = matchBusinesses(request, index);
    const due = dueOf(request, t);
    const decidable = request.kind === "start" && request.trade.kind === "other" && request.unreadable === null;
    return {
      request,
      triage: t,
      matches,
      due,
      overdue: due !== null && Date.parse(due) < now.getTime(),
      nextStep: nextStepOf(request, t, matches),
      canCreate: request.kind === "start" && request.trade.kind === "trade" && request.unreadable === null && isOpen(t.status),
      canAccept: decidable && canAccept(t.status),
      canDecline: decidable && canDecline(t.status),
    };
  });
  return rows.sort((a, b) => {
    const ao = isOpen(a.triage.status);
    const bo = isOpen(b.triage.status);
    if (ao !== bo) return ao ? -1 : 1;
    if (ao) return (a.due ?? "~").localeCompare(b.due ?? "~") || a.request.key.localeCompare(b.request.key);
    return (b.request.receivedAt ?? "").localeCompare(a.request.receivedAt ?? "") || a.request.key.localeCompare(b.request.key);
  });
}

export type InboxFilter = "open" | "done" | "closed" | "all";

export function inboxFilterOf(raw: unknown): InboxFilter {
  return raw === "done" || raw === "closed" || raw === "all" ? raw : "open";
}

export function filterRows(rows: readonly InboxRow[], filter: InboxFilter): InboxRow[] {
  switch (filter) {
    case "open":
      return rows.filter((r) => isOpen(r.triage.status));
    case "done":
      return rows.filter((r) => r.triage.status === "linked" || r.triage.status === "created");
    case "closed":
      return rows.filter((r) => isFinished(r.triage.status));
    case "all":
      return [...rows];
  }
}

/** The requests that belong to one business: linked to it or created as it. For the record's Requests tab. */
export function requestsForSlug(rows: readonly InboxRow[], slug: string): InboxRow[] {
  return rows.filter((r) => r.triage.slug === slug);
}
