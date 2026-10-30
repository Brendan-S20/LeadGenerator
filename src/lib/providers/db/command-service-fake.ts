import { randomUUID } from "node:crypto";
import { DbError } from "./errors";
import {
  ACTOR_MAX,
  block,
  contactEmailOk,
  isCallActor,
  isCommandRowId,
  LANDING_PAGES_MAX,
  normalizeContactEmail,
  oneLine,
  REFRESH_CHANGES_MAX,
  SEASON_NOTE_MAX,
  validAt,
  validLanding,
  validSlot,
} from "./command-service";
import type { CallActor, CallBookingRow, CallSlotRow, CommandServiceTable, LandingPageRow, RefreshRow } from "./types";

export interface FakeCommandServiceContext {
  tenantOrThrow(op: string, slug: string): { readonly id: string };
  tenantBySlug(slug: string): { readonly id: string } | undefined;
  slugOf(tenantId: string): string;
}

interface Slot {
  readonly id: string;
  readonly startsAt: number;
  readonly minutes: number;
  readonly createdBy: string;
  readonly createdAt: number;
  withdrawnAt: number | null;
}

interface Booking {
  readonly id: string;
  readonly tenantId: string;
  readonly slotId: string;
  readonly bookedBy: string;
  readonly bookedAt: number;
  canceledAt: number | null;
  canceledBy: CallActor | null;
  readonly seq: number;
}

interface Refresh {
  readonly id: string;
  readonly tenantId: string;
  readonly seasonNote: string;
  readonly startedBy: string;
  readonly startedAt: number;
  changes: string | null;
  closedAt: number | null;
  emailedAt: number | null;
  readonly seq: number;
}

interface Landing {
  readonly id: string;
  readonly tenantId: string;
  readonly path: string;
  readonly serviceName: string;
  readonly areaName: string;
  readonly requestNote: string;
  readonly createdBy: string;
  readonly createdAt: number;
  removedAt: number | null;
  readonly seq: number;
}

const iso = (ms: number | null) => (ms === null ? null : new Date(ms).toISOString());

/**
 * `Db.commandService` over in-memory maps, with 0043's rules: one booking per
 * time and one per tenant while not canceled, a booked time cannot be
 * withdrawn, a cancel is written once, one open refresh per tenant, and one
 * landing page per path per tenant under the cap.
 */
export function fakeCommandService(ctx: FakeCommandServiceContext): { commandService: CommandServiceTable; count(): number } {
  const contacts = new Map<string, { email: string; by: string; at: number }>();
  const slots = new Map<string, Slot>();
  const bookings = new Map<string, Booking>();
  const refreshes = new Map<string, Refresh>();
  const landings = new Map<string, Landing>();
  let seq = 0;

  const activeBookingOfSlot = (slotId: string) => [...bookings.values()].find((b) => b.slotId === slotId && b.canceledAt === null);
  const activeBookingOfTenant = (tenantId: string) => [...bookings.values()].find((b) => b.tenantId === tenantId && b.canceledAt === null);

  const slotRow = (s: Slot): CallSlotRow => {
    const held = activeBookingOfSlot(s.id);
    return {
      id: s.id,
      startsAt: new Date(s.startsAt).toISOString(),
      minutes: s.minutes,
      createdBy: s.createdBy,
      createdAt: new Date(s.createdAt).toISOString(),
      bookedSlug: held ? ctx.slugOf(held.tenantId) : null,
    };
  };

  const bookingRow = (b: Booking): CallBookingRow => {
    const slot = slots.get(b.slotId)!;
    return {
      id: b.id,
      slug: ctx.slugOf(b.tenantId),
      slotId: b.slotId,
      startsAt: new Date(slot.startsAt).toISOString(),
      minutes: slot.minutes,
      bookedBy: b.bookedBy,
      bookedAt: new Date(b.bookedAt).toISOString(),
      canceledAt: iso(b.canceledAt),
      canceledBy: b.canceledBy,
    };
  };

  const refreshRow = (r: Refresh): RefreshRow => ({
    id: r.id,
    slug: ctx.slugOf(r.tenantId),
    seasonNote: r.seasonNote,
    startedBy: r.startedBy,
    startedAt: new Date(r.startedAt).toISOString(),
    changes: r.changes,
    closedAt: iso(r.closedAt),
    emailedAt: iso(r.emailedAt),
  });

  const landingRow = (l: Landing): LandingPageRow => ({
    id: l.id,
    slug: ctx.slugOf(l.tenantId),
    path: l.path,
    serviceName: l.serviceName,
    areaName: l.areaName,
    requestNote: l.requestNote,
    createdBy: l.createdBy,
    createdAt: new Date(l.createdAt).toISOString(),
  });

  /** The bookable check 0043's guard holds: open, not withdrawn, not started. */
  const bookable = (op: string, slotId: string, at: number): Slot => {
    const slot = isCommandRowId(slotId) ? slots.get(slotId) : undefined;
    if (!slot || slot.withdrawnAt !== null || slot.startsAt <= at || activeBookingOfSlot(slot.id)) {
      throw new DbError("conflict", op, {}, "That time is not open.");
    }
    return slot;
  };

  const insertBooking = (tenantId: string, slotId: string, bookedBy: string, at: number): Booking => {
    const b: Booking = { id: randomUUID(), tenantId, slotId, bookedBy, bookedAt: at, canceledAt: null, canceledBy: null, seq: seq++ };
    bookings.set(b.id, b);
    return b;
  };

  const refreshesOf = (keep: (r: Refresh) => boolean): RefreshRow[] =>
    [...refreshes.values()].filter(keep).sort((a, b) => b.startedAt - a.startedAt || b.seq - a.seq).map(refreshRow);

  const landingsOf = (keep: (l: Landing) => boolean): LandingPageRow[] =>
    [...landings.values()]
      .filter((l) => l.removedAt === null && keep(l))
      .sort((a, b) => a.createdAt - b.createdAt || a.seq - b.seq)
      .map(landingRow);

  const mineBooking = (slug: string, id: string): Booking | undefined => {
    const tenant = ctx.tenantBySlug(slug);
    const b = isCommandRowId(id) ? bookings.get(id) : undefined;
    return tenant && b && b.tenantId === tenant.id ? b : undefined;
  };

  return {
    count: () => contacts.size + slots.size + bookings.size + refreshes.size + landings.size,
    commandService: {
      async contactOf(slug) {
        return ctx.tenantBySlug(slug) ? (contacts.get(slug)?.email ?? null) : null;
      },

      async setContact(slug, input) {
        const op = "commandService.setContact";
        ctx.tenantOrThrow(op, slug);
        const at = validAt(op, input.at).getTime();
        const by = oneLine(op, input.by, "by", ACTOR_MAX);
        if (input.email === null) {
          contacts.delete(slug);
          return;
        }
        const email = normalizeContactEmail(input.email);
        if (!contactEmailOk(email)) throw new DbError("invalid_request", op, {}, "email is not an address.");
        contacts.set(slug, { email, by, at });
      },

      async listForOpsContacts() {
        return [...contacts.entries()].map(([slug, c]) => ({ slug, email: c.email })).sort((a, b) => a.slug.localeCompare(b.slug));
      },

      async listOpenSlots(from) {
        const since = validAt("commandService.listOpenSlots", from).getTime();
        return [...slots.values()]
          .filter((s) => s.withdrawnAt === null && s.startsAt >= since && !activeBookingOfSlot(s.id))
          .sort((a, b) => a.startsAt - b.startsAt || a.id.localeCompare(b.id))
          .map(slotRow);
      },

      async listForOpsSlots(from) {
        const since = validAt("commandService.listForOpsSlots", from).getTime();
        return [...slots.values()]
          .filter((s) => s.withdrawnAt === null && s.startsAt >= since)
          .sort((a, b) => a.startsAt - b.startsAt || a.id.localeCompare(b.id))
          .map(slotRow);
      },

      async addSlot(input) {
        const v = validSlot("commandService.addSlot", input);
        const s: Slot = { id: randomUUID(), startsAt: v.startsAt.getTime(), minutes: v.minutes, createdBy: v.by, createdAt: v.at.getTime(), withdrawnAt: null };
        slots.set(s.id, s);
        return slotRow(s);
      },

      async withdrawSlot(id, at) {
        const when = validAt("commandService.withdrawSlot", at).getTime();
        const s = isCommandRowId(id) ? slots.get(id) : undefined;
        if (!s || s.withdrawnAt !== null || activeBookingOfSlot(s.id)) return false;
        s.withdrawnAt = when;
        return true;
      },

      async bookingOf(slug) {
        const tenant = ctx.tenantBySlug(slug);
        const b = tenant ? activeBookingOfTenant(tenant.id) : undefined;
        return b ? bookingRow(b) : null;
      },

      async listForOpsBookings(from) {
        const since = validAt("commandService.listForOpsBookings", from).getTime();
        return [...bookings.values()]
          .filter((b) => slots.get(b.slotId)!.startsAt >= since)
          .sort((a, b) => slots.get(a.slotId)!.startsAt - slots.get(b.slotId)!.startsAt || a.seq - b.seq)
          .map(bookingRow);
      },

      async book(slug, slotId, by, at) {
        const op = "commandService.book";
        const when = validAt(op, at).getTime();
        const who = oneLine(op, by, "by", ACTOR_MAX);
        const tenant = ctx.tenantOrThrow(op, slug);
        if (activeBookingOfTenant(tenant.id)) throw new DbError("conflict", op, {}, "This tenant already holds a booking.");
        const slot = bookable(op, slotId, when);
        return bookingRow(insertBooking(tenant.id, slot.id, who, when));
      },

      async cancelBooking(slug, id, by, at) {
        const op = "commandService.cancelBooking";
        const when = validAt(op, at).getTime();
        if (!isCallActor(by)) throw new DbError("invalid_request", op, {}, "by is not a known actor.");
        const b = mineBooking(slug, id);
        if (!b || b.canceledAt !== null) return false;
        b.canceledAt = when;
        b.canceledBy = by;
        return true;
      },

      async reschedule(slug, id, slotId, by, bookedBy, at) {
        const op = "commandService.reschedule";
        const when = validAt(op, at).getTime();
        if (!isCallActor(by)) throw new DbError("invalid_request", op, {}, "by is not a known actor.");
        const who = oneLine(op, bookedBy, "bookedBy", ACTOR_MAX);
        const b = mineBooking(slug, id);
        if (!b || b.canceledAt !== null) throw new DbError("not_found", op, {}, "No booking to move.");
        const slot = bookable(op, slotId, when);
        b.canceledAt = when;
        b.canceledBy = by;
        return bookingRow(insertBooking(b.tenantId, slot.id, who, when));
      },

      async listRefreshes(slug) {
        const tenant = ctx.tenantBySlug(slug);
        return tenant ? refreshesOf((r) => r.tenantId === tenant.id) : [];
      },

      async listForOpsRefreshes() {
        return refreshesOf(() => true);
      },

      async startRefresh(slug, input) {
        const op = "commandService.startRefresh";
        const seasonNote = block(op, input.seasonNote, "seasonNote", SEASON_NOTE_MAX);
        const by = oneLine(op, input.by, "by", ACTOR_MAX);
        const at = validAt(op, input.at).getTime();
        const tenant = ctx.tenantOrThrow(op, slug);
        if ([...refreshes.values()].some((r) => r.tenantId === tenant.id && r.closedAt === null)) {
          throw new DbError("conflict", op, {}, "A refresh is already open.");
        }
        const r: Refresh = { id: randomUUID(), tenantId: tenant.id, seasonNote, startedBy: by, startedAt: at, changes: null, closedAt: null, emailedAt: null, seq: seq++ };
        refreshes.set(r.id, r);
        return refreshRow(r);
      },

      async closeRefresh(slug, id, input) {
        const op = "commandService.closeRefresh";
        const changes = block(op, input.changes, "changes", REFRESH_CHANGES_MAX);
        const at = validAt(op, input.at).getTime();
        const tenant = ctx.tenantBySlug(slug);
        const r = isCommandRowId(id) ? refreshes.get(id) : undefined;
        if (!tenant || !r || r.tenantId !== tenant.id || r.closedAt !== null) return false;
        r.changes = changes;
        r.closedAt = at;
        return true;
      },

      async markRefreshEmailed(slug, id, at) {
        const when = validAt("commandService.markRefreshEmailed", at).getTime();
        const tenant = ctx.tenantBySlug(slug);
        const r = isCommandRowId(id) ? refreshes.get(id) : undefined;
        if (!tenant || !r || r.tenantId !== tenant.id || r.closedAt === null || r.emailedAt !== null) return false;
        r.emailedAt = when;
        return true;
      },

      async listLandingPages(slug) {
        const tenant = ctx.tenantBySlug(slug);
        return tenant ? landingsOf((l) => l.tenantId === tenant.id) : [];
      },

      async listForOpsLandingPages() {
        return landingsOf(() => true);
      },

      async addLandingPage(slug, input) {
        const op = "commandService.addLandingPage";
        const v = validLanding(op, input);
        const tenant = ctx.tenantOrThrow(op, slug);
        const live = [...landings.values()].filter((l) => l.tenantId === tenant.id && l.removedAt === null);
        if (live.some((l) => l.path === v.path)) throw new DbError("conflict", op, {}, "That path is taken.");
        if (live.length >= LANDING_PAGES_MAX) throw new DbError("conflict", op, {}, "The tenant is at the landing page cap.");
        const l: Landing = {
          id: randomUUID(),
          tenantId: tenant.id,
          path: v.path,
          serviceName: v.serviceName,
          areaName: v.areaName,
          requestNote: v.requestNote,
          createdBy: v.by,
          createdAt: v.at.getTime(),
          removedAt: null,
          seq: seq++,
        };
        landings.set(l.id, l);
        return landingRow(l);
      },

      async retireLandingPage(slug, id, at) {
        const when = validAt("commandService.retireLandingPage", at).getTime();
        const tenant = ctx.tenantBySlug(slug);
        const l = isCommandRowId(id) ? landings.get(id) : undefined;
        if (!tenant || !l || l.tenantId !== tenant.id || l.removedAt !== null) return false;
        l.removedAt = when;
        return true;
      },
    },
  };
}
