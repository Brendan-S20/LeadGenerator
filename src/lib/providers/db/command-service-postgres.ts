import { z } from "zod";
import { DbError } from "./errors";
import type { PgHelpers } from "./photos-postgres";
import {
  ACTOR_MAX,
  block,
  CALL_ACTORS,
  CALL_BOOKINGS_TABLE,
  CALL_SLOTS_TABLE,
  COMMAND_CONTACTS_TABLE,
  contactEmailOk,
  isCallActor,
  isCommandRowId,
  LANDING_PAGES_MAX,
  LANDING_PAGES_TABLE,
  normalizeContactEmail,
  oneLine,
  QUARTERLY_REFRESHES_TABLE,
  REFRESH_CHANGES_MAX,
  RESCHEDULE_CALL_RPC,
  SEASON_NOTE_MAX,
  validAt,
  validLanding,
  validSlot,
} from "./command-service";
import type { CallBookingRow, CallSlotRow, CommandServiceTable, LandingPageRow, RefreshRow } from "./types";

const Timestamp = z.string().refine((s) => !Number.isNaN(new Date(s).getTime()), "timestamp");
const iso = (s: string) => new Date(s).toISOString();
const isoOrNull = (s: string | null) => (s === null ? null : iso(s));
const IdRow = z.object({ id: z.string() });
const Slug = z.object({ slug: z.string() });

const ContactRaw = z.object({ contact_email: z.string(), tenants: Slug });

const SLOT_COLS = "id, starts_at, minutes, created_by, created_at";
const SlotRaw = z.object({ id: z.string(), starts_at: Timestamp, minutes: z.number().int(), created_by: z.string(), created_at: Timestamp });
const HeldRaw = z.object({ slot_id: z.string(), tenants: Slug });

const BOOKING_COLS = "id, slot_id, booked_by, booked_at, canceled_at, canceled_by, tenants!inner(slug), call_slots!inner(starts_at, minutes)";
const BookingRaw = z.object({
  id: z.string(),
  slot_id: z.string(),
  booked_by: z.string(),
  booked_at: Timestamp,
  canceled_at: Timestamp.nullable(),
  canceled_by: z.enum(CALL_ACTORS).nullable(),
  tenants: Slug,
  call_slots: z.object({ starts_at: Timestamp, minutes: z.number().int() }),
});

const REFRESH_COLS = "id, season_note, started_by, started_at, changes, closed_at, emailed_at, tenants!inner(slug)";
const RefreshRaw = z.object({
  id: z.string(),
  season_note: z.string(),
  started_by: z.string(),
  started_at: Timestamp,
  changes: z.string().nullable(),
  closed_at: Timestamp.nullable(),
  emailed_at: Timestamp.nullable(),
  tenants: Slug,
});

const LANDING_COLS = "id, path, service_name, area_name, request_note, created_by, created_at, tenants!inner(slug)";
const LandingRaw = z.object({
  id: z.string(),
  path: z.string(),
  service_name: z.string(),
  area_name: z.string(),
  request_note: z.string(),
  created_by: z.string(),
  created_at: Timestamp,
  tenants: Slug,
});

const bookingRow = (r: z.infer<typeof BookingRaw>): CallBookingRow => ({
  id: r.id,
  slug: r.tenants.slug,
  slotId: r.slot_id,
  startsAt: iso(r.call_slots.starts_at),
  minutes: r.call_slots.minutes,
  bookedBy: r.booked_by,
  bookedAt: iso(r.booked_at),
  canceledAt: isoOrNull(r.canceled_at),
  canceledBy: r.canceled_by,
});

const refreshRow = (r: z.infer<typeof RefreshRaw>): RefreshRow => ({
  id: r.id,
  slug: r.tenants.slug,
  seasonNote: r.season_note,
  startedBy: r.started_by,
  startedAt: iso(r.started_at),
  changes: r.changes,
  closedAt: isoOrNull(r.closed_at),
  emailedAt: isoOrNull(r.emailed_at),
});

const landingRow = (r: z.infer<typeof LandingRaw>): LandingPageRow => ({
  id: r.id,
  slug: r.tenants.slug,
  path: r.path,
  serviceName: r.service_name,
  areaName: r.area_name,
  requestNote: r.request_note,
  createdBy: r.created_by,
  createdAt: iso(r.created_at),
});

/** 0043's guard raises P0001 for a time that is not open; the caller sees `conflict`, as the fake. */
function asConflict(op: string, error: unknown): never {
  if (error instanceof DbError && (error.code === "P0001" || error.kind === "conflict")) {
    throw new DbError("conflict", op, { ...(error.code ? { code: error.code } : {}) }, "That time is not open.");
  }
  throw error;
}

/**
 * `Db.commandService` over 0043. Every tenant call is keyed by the tenant's
 * id, resolved from the slug. The database holds the rules again: the
 * partial unique indexes keep one live booking per time and per tenant, the
 * guard trigger refuses a booking on a withdrawn or started time and any
 * change to a booking but its one cancel, and `reschedule_call_booking`
 * cancels and books in one transaction, so a reschedule that loses a race
 * leaves the old booking in place.
 */
export function postgresCommandService(h: PgHelpers): CommandServiceTable {
  const { client, run, rows, one, tenantIdFor } = h;

  async function tenantIdOrNull(op: string, slug: string): Promise<string | null> {
    try {
      return await tenantIdFor(op, slug);
    } catch (error) {
      if (error instanceof DbError && error.kind === "not_found") return null;
      throw error;
    }
  }

  const bookingById = async (op: string, id: string): Promise<CallBookingRow> => {
    const row = await one(op, BookingRaw, client.from(CALL_BOOKINGS_TABLE).select(BOOKING_COLS).eq("id", id).maybeSingle());
    if (!row) throw new DbError("malformed_response", op, {}, "The booking did not read back.");
    return bookingRow(row);
  };

  const slotsFrom = async (op: string, from: Date): Promise<CallSlotRow[]> => {
    const since = validAt(op, from);
    const slots = await rows(
      op,
      SlotRaw,
      client
        .from(CALL_SLOTS_TABLE)
        .select(SLOT_COLS)
        .is("withdrawn_at", null)
        .gte("starts_at", since.toISOString())
        .order("starts_at", { ascending: true })
        .order("id", { ascending: true }),
    );
    if (slots.length === 0) return [];
    const held = await rows(
      op,
      HeldRaw,
      client
        .from(CALL_BOOKINGS_TABLE)
        .select("slot_id, tenants!inner(slug)")
        .is("canceled_at", null)
        .in(
          "slot_id",
          slots.map((s) => s.id),
        ),
    );
    const holder = new Map(held.map((b) => [b.slot_id, b.tenants.slug]));
    return slots.map(
      (s): CallSlotRow => ({
        id: s.id,
        startsAt: iso(s.starts_at),
        minutes: s.minutes,
        createdBy: s.created_by,
        createdAt: iso(s.created_at),
        bookedSlug: holder.get(s.id) ?? null,
      }),
    );
  };

  /** One tenant's refreshes, or every tenant's when `tenantId` is null. */
  const refreshes = async (op: string, tenantId: string | null): Promise<RefreshRow[]> => {
    const base = client.from(QUARTERLY_REFRESHES_TABLE).select(REFRESH_COLS);
    const scoped = tenantId === null ? base : base.eq("tenant_id", tenantId);
    return (await rows(op, RefreshRaw, scoped.order("started_at", { ascending: false }).order("id", { ascending: false }))).map(refreshRow);
  };
  /** One tenant's live landing pages, or every tenant's when `tenantId` is null. */
  const landings = async (op: string, tenantId: string | null): Promise<LandingPageRow[]> => {
    const base = client.from(LANDING_PAGES_TABLE).select(LANDING_COLS).is("removed_at", null);
    const scoped = tenantId === null ? base : base.eq("tenant_id", tenantId);
    return (await rows(op, LandingRaw, scoped.order("created_at", { ascending: true }).order("id", { ascending: true }))).map(landingRow);
  };

  return {
    contactOf: (slug) =>
      run("commandService.contactOf", async () => {
        const op = "commandService.contactOf";
        const tenantId = await tenantIdOrNull(op, slug);
        if (tenantId === null) return null;
        const row = await one(op, z.object({ contact_email: z.string() }), client.from(COMMAND_CONTACTS_TABLE).select("contact_email").eq("tenant_id", tenantId).maybeSingle());
        return row?.contact_email ?? null;
      }),

    setContact: (slug, input) =>
      run("commandService.setContact", async () => {
        const op = "commandService.setContact";
        const at = validAt(op, input.at);
        const by = oneLine(op, input.by, "by", ACTOR_MAX);
        const tenantId = await tenantIdFor(op, slug);
        if (input.email === null) {
          await rows(op, z.object({ tenant_id: z.string() }), client.from(COMMAND_CONTACTS_TABLE).delete().eq("tenant_id", tenantId).select("tenant_id"));
          return;
        }
        const email = normalizeContactEmail(input.email);
        if (!contactEmailOk(email)) throw new DbError("invalid_request", op, {}, "email is not an address.");
        await rows(
          op,
          z.object({ tenant_id: z.string() }),
          client
            .from(COMMAND_CONTACTS_TABLE)
            .upsert({ tenant_id: tenantId, contact_email: email, set_by: by, set_at: at.toISOString() }, { onConflict: "tenant_id" })
            .select("tenant_id"),
        );
      }),

    listForOpsContacts: () =>
      run("commandService.listForOpsContacts", async () => {
        const op = "commandService.listForOpsContacts";
        const found = await rows(op, ContactRaw, client.from(COMMAND_CONTACTS_TABLE).select("contact_email, tenants!inner(slug)"));
        return found.map((r) => ({ slug: r.tenants.slug, email: r.contact_email })).sort((a, b) => a.slug.localeCompare(b.slug));
      }),

    listOpenSlots: (from) =>
      run("commandService.listOpenSlots", async () => (await slotsFrom("commandService.listOpenSlots", from)).filter((slot) => slot.bookedSlug === null)),

    listForOpsSlots: (from) => run("commandService.listForOpsSlots", () => slotsFrom("commandService.listForOpsSlots", from)),

    addSlot: (input) =>
      run("commandService.addSlot", async () => {
        const op = "commandService.addSlot";
        const v = validSlot(op, input);
        const row = await one(
          op,
          SlotRaw,
          client
            .from(CALL_SLOTS_TABLE)
            .insert({ starts_at: v.startsAt.toISOString(), minutes: v.minutes, created_by: v.by, created_at: v.at.toISOString() })
            .select(SLOT_COLS)
            .single(),
        );
        if (!row) throw new DbError("malformed_response", op, {}, "Insert returned no row.");
        return { id: row.id, startsAt: iso(row.starts_at), minutes: row.minutes, createdBy: row.created_by, createdAt: iso(row.created_at), bookedSlug: null };
      }),

    withdrawSlot: (id, at) =>
      run("commandService.withdrawSlot", async () => {
        const op = "commandService.withdrawSlot";
        const when = validAt(op, at);
        if (!isCommandRowId(id)) return false;
        try {
          const written = await rows(
            op,
            IdRow,
            client.from(CALL_SLOTS_TABLE).update({ withdrawn_at: when.toISOString() }).eq("id", id).is("withdrawn_at", null).select("id"),
          );
          return written.length === 1;
        } catch (error) {
          // The guard refuses withdrawing a booked time.
          if (error instanceof DbError && error.code === "P0001") return false;
          throw error;
        }
      }),

    bookingOf: (slug) =>
      run("commandService.bookingOf", async () => {
        const op = "commandService.bookingOf";
        const tenantId = await tenantIdOrNull(op, slug);
        if (tenantId === null) return null;
        const row = await one(op, BookingRaw, client.from(CALL_BOOKINGS_TABLE).select(BOOKING_COLS).eq("tenant_id", tenantId).is("canceled_at", null).maybeSingle());
        return row ? bookingRow(row) : null;
      }),

    listForOpsBookings: (from) =>
      run("commandService.listForOpsBookings", async () => {
        const op = "commandService.listForOpsBookings";
        const since = validAt(op, from);
        const found = await rows(
          op,
          BookingRaw,
          client.from(CALL_BOOKINGS_TABLE).select(BOOKING_COLS).gte("call_slots.starts_at", since.toISOString()).order("booked_at", { ascending: true }),
        );
        return found.map(bookingRow).sort((a, b) => a.startsAt.localeCompare(b.startsAt) || a.bookedAt.localeCompare(b.bookedAt));
      }),

    book: (slug, slotId, by, at) =>
      run("commandService.book", async () => {
        const op = "commandService.book";
        const when = validAt(op, at);
        const who = oneLine(op, by, "by", ACTOR_MAX);
        if (!isCommandRowId(slotId)) throw new DbError("conflict", op, {}, "That time is not open.");
        const tenantId = await tenantIdFor(op, slug);
        let id: string;
        try {
          const row = await one(
            op,
            IdRow,
            client.from(CALL_BOOKINGS_TABLE).insert({ tenant_id: tenantId, slot_id: slotId, booked_by: who, booked_at: when.toISOString() }).select("id").single(),
          );
          if (!row) throw new DbError("malformed_response", op, {}, "Insert returned no row.");
          id = row.id;
        } catch (error) {
          asConflict(op, error);
        }
        return bookingById(op, id);
      }),

    cancelBooking: (slug, id, by, at) =>
      run("commandService.cancelBooking", async () => {
        const op = "commandService.cancelBooking";
        const when = validAt(op, at);
        if (!isCallActor(by)) throw new DbError("invalid_request", op, {}, "by is not a known actor.");
        if (!isCommandRowId(id)) return false;
        const tenantId = await tenantIdOrNull(op, slug);
        if (tenantId === null) return false;
        const written = await rows(
          op,
          IdRow,
          client
            .from(CALL_BOOKINGS_TABLE)
            .update({ canceled_at: when.toISOString(), canceled_by: by })
            .eq("tenant_id", tenantId)
            .eq("id", id)
            .is("canceled_at", null)
            .select("id"),
        );
        return written.length === 1;
      }),

    reschedule: (slug, id, slotId, by, bookedBy, at) =>
      run("commandService.reschedule", async () => {
        const op = "commandService.reschedule";
        const when = validAt(op, at);
        if (!isCallActor(by)) throw new DbError("invalid_request", op, {}, "by is not a known actor.");
        const who = oneLine(op, bookedBy, "bookedBy", ACTOR_MAX);
        if (!isCommandRowId(id)) throw new DbError("not_found", op, {}, "No booking to move.");
        if (!isCommandRowId(slotId)) throw new DbError("conflict", op, {}, "That time is not open.");
        const tenantId = await tenantIdFor(op, slug);
        let newId: string;
        try {
          const { data } = await h.exec(
            op,
            client.rpc(RESCHEDULE_CALL_RPC, { p_tenant: tenantId, p_booking: id, p_slot: slotId, p_by: by, p_booked_by: who, p_at: when.toISOString() }),
          );
          const parsed = z.string().safeParse(data);
          if (!parsed.success) throw new DbError("malformed_response", op, {}, "The reschedule returned no id.");
          newId = parsed.data;
        } catch (error) {
          if (error instanceof DbError && error.code === "P0002") throw new DbError("not_found", op, {}, "No booking to move.");
          asConflict(op, error);
        }
        return bookingById(op, newId);
      }),

    listRefreshes: (slug) =>
      run("commandService.listRefreshes", async () => {
        const op = "commandService.listRefreshes";
        const tenantId = await tenantIdOrNull(op, slug);
        if (tenantId === null) return [];
        return refreshes(op, tenantId);
      }),

    listForOpsRefreshes: () =>
      run("commandService.listForOpsRefreshes", () => refreshes("commandService.listForOpsRefreshes", null)),

    startRefresh: (slug, input) =>
      run("commandService.startRefresh", async () => {
        const op = "commandService.startRefresh";
        const seasonNote = block(op, input.seasonNote, "seasonNote", SEASON_NOTE_MAX);
        const by = oneLine(op, input.by, "by", ACTOR_MAX);
        const at = validAt(op, input.at);
        const tenantId = await tenantIdFor(op, slug);
        const row = await one(
          op,
          RefreshRaw,
          client
            .from(QUARTERLY_REFRESHES_TABLE)
            .insert({ tenant_id: tenantId, season_note: seasonNote, started_by: by, started_at: at.toISOString() })
            .select(REFRESH_COLS)
            .single(),
        );
        if (!row) throw new DbError("malformed_response", op, {}, "Insert returned no row.");
        return refreshRow(row);
      }),

    closeRefresh: (slug, id, input) =>
      run("commandService.closeRefresh", async () => {
        const op = "commandService.closeRefresh";
        const changes = block(op, input.changes, "changes", REFRESH_CHANGES_MAX);
        const at = validAt(op, input.at);
        if (!isCommandRowId(id)) return false;
        const tenantId = await tenantIdOrNull(op, slug);
        if (tenantId === null) return false;
        const written = await rows(
          op,
          IdRow,
          client
            .from(QUARTERLY_REFRESHES_TABLE)
            .update({ changes, closed_at: at.toISOString() })
            .eq("tenant_id", tenantId)
            .eq("id", id)
            .is("closed_at", null)
            .select("id"),
        );
        return written.length === 1;
      }),

    markRefreshEmailed: (slug, id, at) =>
      run("commandService.markRefreshEmailed", async () => {
        const op = "commandService.markRefreshEmailed";
        const when = validAt(op, at);
        if (!isCommandRowId(id)) return false;
        const tenantId = await tenantIdOrNull(op, slug);
        if (tenantId === null) return false;
        const written = await rows(
          op,
          IdRow,
          client
            .from(QUARTERLY_REFRESHES_TABLE)
            .update({ emailed_at: when.toISOString() })
            .eq("tenant_id", tenantId)
            .eq("id", id)
            .not("closed_at", "is", null)
            .is("emailed_at", null)
            .select("id"),
        );
        return written.length === 1;
      }),

    listLandingPages: (slug) =>
      run("commandService.listLandingPages", async () => {
        const op = "commandService.listLandingPages";
        const tenantId = await tenantIdOrNull(op, slug);
        if (tenantId === null) return [];
        return landings(op, tenantId);
      }),

    listForOpsLandingPages: () =>
      run("commandService.listForOpsLandingPages", () => landings("commandService.listForOpsLandingPages", null)),

    addLandingPage: (slug, input) =>
      run("commandService.addLandingPage", async () => {
        const op = "commandService.addLandingPage";
        const v = validLanding(op, input);
        const tenantId = await tenantIdFor(op, slug);
        const live = await rows(op, IdRow, client.from(LANDING_PAGES_TABLE).select("id").eq("tenant_id", tenantId).is("removed_at", null));
        if (live.length >= LANDING_PAGES_MAX) throw new DbError("conflict", op, {}, "The tenant is at the landing page cap.");
        try {
          const row = await one(
            op,
            LandingRaw,
            client
              .from(LANDING_PAGES_TABLE)
              .insert({
                tenant_id: tenantId,
                path: v.path,
                service_name: v.serviceName,
                area_name: v.areaName,
                request_note: v.requestNote,
                created_by: v.by,
                created_at: v.at.toISOString(),
              })
              .select(LANDING_COLS)
              .single(),
          );
          if (!row) throw new DbError("malformed_response", op, {}, "Insert returned no row.");
          return landingRow(row);
        } catch (error) {
          if (error instanceof DbError && error.code === "P0001") throw new DbError("conflict", op, {}, "The tenant is at the landing page cap.");
          throw error;
        }
      }),

    retireLandingPage: (slug, id, at) =>
      run("commandService.retireLandingPage", async () => {
        const op = "commandService.retireLandingPage";
        const when = validAt(op, at);
        if (!isCommandRowId(id)) return false;
        const tenantId = await tenantIdOrNull(op, slug);
        if (tenantId === null) return false;
        const written = await rows(
          op,
          IdRow,
          client.from(LANDING_PAGES_TABLE).update({ removed_at: when.toISOString() }).eq("tenant_id", tenantId).eq("id", id).is("removed_at", null).select("id"),
        );
        return written.length === 1;
      }),
  };
}
