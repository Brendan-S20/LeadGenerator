import { refuseSampleTenant } from "@/app/_lib/samples/refuse";
import type { SubscriptionRecord } from "@/app/_lib/billing/store";
import { isDbError } from "@/lib/providers/db/errors";
import { isCommandRowId } from "@/lib/providers/db/command-service";
import type { CallActor, CallBookingRow, CallSlotRow, CommandServiceTable, LandingPageRow } from "@/lib/providers/db";
import type { EmailMessage } from "@/lib/providers/email";
import type { TransactionalEmail } from "@/lib/providers/types";
import { COMMAND_SENDER_ADDRESS, COMMAND_SUPPORT_ADDRESS, namedContactOr } from "./contact";
import {
  CALL_LEAD_HOURS,
  callEmailSubject,
  callEmailText,
  callIcsDescription,
  callIcsSummary,
  callTimeLabel,
  type CallEmailKind,
} from "./copy";
import { buildCallIcs, callUid } from "./ics";
import { commandServiceAvailable, commandServiceOn, commandServiceStore } from "./store";

/**
 * Issue #70: the quarterly call, booked in-house (Brendan, Oct 24, 2026: no
 * third-party booking tool). An operator sets open times in /ops; a Command
 * owner books, moves or cancels one in /account; an operator can cancel one
 * in /ops. Every change sends the owner and the tenant's named contact the
 * same email with a calendar file, from and replying to the support address.
 *
 * The owner's half is Command only, on an active or past-due plan, and only
 * while COMMAND_SERVICE_ENABLED is true: the view renders nothing otherwise
 * and every action refuses again on the server. An operator's cancel works
 * whatever the flag, so a booking can always be taken down, but sends email
 * only while the flag is on.
 */

const HOUR_MS = 60 * 60 * 1000;
const LEAD_MS = CALL_LEAD_HOURS * HOUR_MS;
/** How far ahead the owner sees open times. */
export const CALL_WINDOW_DAYS = 120;

export interface CallDeps {
  readonly table?: CommandServiceTable;
  readonly enabled?: boolean;
  readonly now?: Date;
  /** The transactional sender, or null for none configured. Omitted, nothing is sent. */
  readonly email?: TransactionalEmail | null;
}

export type OwnerCommandView =
  | { readonly kind: "hidden" }
  | { readonly kind: "error" }
  | {
      readonly kind: "ready";
      readonly contact: string;
      readonly booking: CallBookingRow | null;
      /** Open times at least CALL_LEAD_HOURS away, soonest first. */
      readonly open: readonly CallSlotRow[];
      /** The tenant's live ad landing pages, so nothing serves on the owner's site they cannot see (ruling on #70, item 5a). */
      readonly landings: ReadonlyArray<Pick<LandingPageRow, "path" | "serviceName" | "areaName">>;
    };

/** Command only: every other plan, and every plan while the flag is off, sees nothing. */
export async function ownerCommandView(
  slug: string,
  subscription: Pick<SubscriptionRecord, "state" | "tier">,
  deps: CallDeps = {},
): Promise<OwnerCommandView> {
  if (!commandServiceAvailable(subscription, deps.enabled)) return { kind: "hidden" };
  const table = deps.table ?? commandServiceStore();
  const now = deps.now ?? new Date();
  try {
    const [override, booking, open, landings] = await Promise.all([
      table.contactOf(slug),
      table.bookingOf(slug),
      table.listOpenSlots(new Date(now.getTime() + LEAD_MS)),
      table.listLandingPages(slug),
    ]);
    const until = now.getTime() + CALL_WINDOW_DAYS * 24 * HOUR_MS;
    return {
      kind: "ready",
      contact: namedContactOr(override),
      booking,
      open: open.filter((s) => new Date(s.startsAt).getTime() <= until),
      landings: landings.map((l) => ({ path: l.path, serviceName: l.serviceName, areaName: l.areaName })),
    };
  } catch {
    return { kind: "error" };
  }
}

/** Who the email is about, from the signed-in owner's session and the facts on record. */
export interface CallParty {
  readonly businessName: string;
  /** True when the facts on record carry a phone we can call (the call is to that number). */
  readonly hasPhone: boolean;
  /** The owner's account address. */
  readonly ownerEmail: string | null;
  readonly timeZone: string;
}

export type CallOutcome =
  | { readonly ok: true; readonly kind: CallEmailKind; readonly booking: CallBookingRow; readonly emailed: number }
  | { readonly ok: false; readonly reason: "unavailable" | "no_phone" | "taken" | "late" | "missing" | "failed" };

async function openSlot(table: CommandServiceTable, slotId: string, now: Date): Promise<CallSlotRow | "taken" | "late"> {
  if (!isCommandRowId(slotId)) return "taken";
  const slot = (await table.listOpenSlots(now)).find((s) => s.id === slotId);
  if (!slot) return "taken";
  return new Date(slot.startsAt).getTime() - now.getTime() < LEAD_MS ? "late" : slot;
}

const refusalOf = (error: unknown): "taken" | "missing" | "failed" =>
  isDbError(error) && error.kind === "conflict" ? "taken" : isDbError(error) && error.kind === "not_found" ? "missing" : "failed";

/** The owner books an open time. `by` is `owner:<account id>`. */
export async function bookCall(
  slug: string,
  subscription: Pick<SubscriptionRecord, "state" | "tier">,
  input: { readonly slotId: string; readonly by: string; readonly party: CallParty },
  deps: CallDeps = {},
): Promise<CallOutcome> {
  if (!commandServiceAvailable(subscription, deps.enabled)) return { ok: false, reason: "unavailable" };
  // The confirmation says we call the number on the site, so there must be one (compliance ruling on #70, item 3).
  if (!input.party.hasPhone) return { ok: false, reason: "no_phone" };
  const table = deps.table ?? commandServiceStore();
  const now = deps.now ?? new Date();
  let booking: CallBookingRow;
  try {
    const slot = await openSlot(table, input.slotId, now);
    if (slot === "taken" || slot === "late") return { ok: false, reason: slot };
    booking = await table.book(slug, slot.id, input.by, now);
  } catch (error) {
    return { ok: false, reason: refusalOf(error) };
  }
  const emailed = await sendCallEmails("booked", slug, booking, null, input.party, deps, table, now);
  return { ok: true, kind: "booked", booking, emailed };
}

/** The owner moves their booking to another open time. */
export async function moveCall(
  slug: string,
  subscription: Pick<SubscriptionRecord, "state" | "tier">,
  input: { readonly bookingId: string; readonly slotId: string; readonly by: string; readonly party: CallParty },
  deps: CallDeps = {},
): Promise<CallOutcome> {
  if (!commandServiceAvailable(subscription, deps.enabled)) return { ok: false, reason: "unavailable" };
  const table = deps.table ?? commandServiceStore();
  const now = deps.now ?? new Date();
  let previous: CallBookingRow | null;
  let booking: CallBookingRow;
  try {
    previous = await table.bookingOf(slug);
    if (!previous || previous.id !== input.bookingId) return { ok: false, reason: "missing" };
    const slot = await openSlot(table, input.slotId, now);
    if (slot === "taken" || slot === "late") return { ok: false, reason: slot };
    booking = await table.reschedule(slug, previous.id, slot.id, "owner", input.by, now);
  } catch (error) {
    return { ok: false, reason: refusalOf(error) };
  }
  const emailed = await sendCallEmails("moved", slug, booking, previous, input.party, deps, table, now);
  return { ok: true, kind: "moved", booking, emailed };
}

/**
 * Cancels a booking. The owner's cancel needs the plan and the flag, as
 * booking does; an operator's works whatever they say, so ops can always
 * take a call down.
 */
export async function cancelCall(
  slug: string,
  subscription: Pick<SubscriptionRecord, "state" | "tier">,
  input: { readonly bookingId: string; readonly actor: CallActor; readonly party: CallParty },
  deps: CallDeps = {},
): Promise<CallOutcome> {
  if (input.actor === "owner" && !commandServiceAvailable(subscription, deps.enabled)) return { ok: false, reason: "unavailable" };
  const table = deps.table ?? commandServiceStore();
  const now = deps.now ?? new Date();
  let booking: CallBookingRow | null;
  try {
    booking = await table.bookingOf(slug);
    if (!booking || booking.id !== input.bookingId) return { ok: false, reason: "missing" };
    if (!(await table.cancelBooking(slug, booking.id, input.actor, now))) return { ok: false, reason: "missing" };
  } catch (error) {
    return { ok: false, reason: refusalOf(error) };
  }
  const canceled: CallBookingRow = { ...booking, canceledAt: now.toISOString(), canceledBy: input.actor };
  const emailed = await sendCallEmails("canceled", slug, canceled, null, input.party, deps, table, now);
  return { ok: true, kind: "canceled", booking: canceled, emailed };
}

/** The messages for one change: one per distinct recipient, owner first, each with the same calendar file. */
export function callMessages(
  kind: CallEmailKind,
  slug: string,
  booking: CallBookingRow,
  previous: CallBookingRow | null,
  party: CallParty,
  contact: string,
  now: Date,
): EmailMessage[] {
  const when = callTimeLabel(booking.startsAt, party.timeZone);
  const startsAt = new Date(booking.startsAt);
  // A moved call keeps the old call's UID, so the calendar replaces it.
  const uid = callUid(slug, new Date((previous ?? booking).startsAt));
  const recipients = [...new Set([party.ownerEmail, contact].filter((a): a is string => typeof a === "string" && a.includes("@")).map((a) => a.toLowerCase()))];
  const content = buildCallIcs({
    uid,
    method: kind === "canceled" ? "CANCEL" : "REQUEST",
    sequence: Math.floor(now.getTime() / 1000),
    startsAt,
    minutes: booking.minutes,
    summary: callIcsSummary(party.businessName),
    description: callIcsDescription(contact),
    organizer: COMMAND_SUPPORT_ADDRESS,
    attendees: recipients,
    stamp: now,
  });
  const facts = {
    businessName: party.businessName,
    when,
    minutes: booking.minutes,
    contact,
    ...(previous ? { previous: callTimeLabel(previous.startsAt, party.timeZone) } : {}),
    ...(booking.canceledBy ? { canceledBy: booking.canceledBy } : {}),
  };
  return recipients.map((to) => ({
    to,
    from: COMMAND_SENDER_ADDRESS,
    replyTo: COMMAND_SUPPORT_ADDRESS,
    template: "quarterly_call" as const,
    data: {
      businessName: party.businessName,
      tenantSlug: slug,
      startsAt,
      minutes: booking.minutes,
      subject: callEmailSubject(kind, facts),
      text: callEmailText(kind, facts),
      ics: { filename: "quarterly-call.ics", method: kind === "canceled" ? ("CANCEL" as const) : ("REQUEST" as const), content },
    },
  }));
}

/** Sends the change's emails; the count sent. A send failure never undoes the booking change. */
async function sendCallEmails(
  kind: CallEmailKind,
  slug: string,
  booking: CallBookingRow,
  previous: CallBookingRow | null,
  party: CallParty,
  deps: CallDeps,
  table: CommandServiceTable,
  now: Date,
): Promise<number> {
  if (!(deps.enabled ?? commandServiceOn()) || !deps.email) return 0;
  const contact = namedContactOr(await table.contactOf(slug).catch(() => null));
  let sent = 0;
  for (const message of callMessages(kind, slug, booking, previous, party, contact, now)) {
    try {
      refuseSampleTenant(slug, "transactional_email");
      await deps.email.send(message);
      sent += 1;
    } catch {
      // Counted as not sent; the booking stands and /ops shows it.
    }
  }
  return sent;
}
