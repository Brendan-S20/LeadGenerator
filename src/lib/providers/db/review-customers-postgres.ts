import { z } from "zod";
import { DbError } from "./errors";
import type { PgHelpers } from "./photos-postgres";
import {
  isReviewCustomerId,
  isReviewSendOutcome,
  isReviewSendStep,
  REVIEW_CUSTOMER_SOURCES,
  REVIEW_CUSTOMERS_MAX,
  REVIEW_CUSTOMERS_TABLE,
  REVIEW_REMINDER_AFTER_MS,
  REVIEW_SEND_OUTCOMES,
  validInstant,
  validReviewCustomer,
} from "./review-customers";
import type { ReviewCustomerRow, ReviewCustomersTable, ReviewSendDue } from "./types";

const Timestamp = z.string().refine((s) => !Number.isNaN(new Date(s).getTime()), "timestamp");
const iso = (s: string | null) => (s === null ? null : new Date(s).toISOString());

const COLS =
  "id, name, email, source, owner_statement, stated_by, added_at, request_at, request_outcome, reminder_at, reminder_outcome, reminder_canceled_at, tenants!inner(slug)";

const Outcome = z.enum(REVIEW_SEND_OUTCOMES).nullable();

const CustomerRaw = z.object({
  id: z.string(),
  name: z.string(),
  email: z.string(),
  source: z.enum(REVIEW_CUSTOMER_SOURCES),
  owner_statement: z.string(),
  stated_by: z.string(),
  added_at: Timestamp,
  request_at: Timestamp.nullable(),
  request_outcome: Outcome,
  reminder_at: Timestamp.nullable(),
  reminder_outcome: Outcome,
  reminder_canceled_at: Timestamp.nullable(),
  tenants: z.object({ slug: z.string() }),
});

const DueRaw = z.object({ id: z.string(), name: z.string(), email: z.string(), tenants: z.object({ slug: z.string() }) });
const IdRow = z.object({ id: z.string() });
const PlaceRow = z.object({ place_id: z.string().nullable() });

function toRow(raw: z.infer<typeof CustomerRaw>): ReviewCustomerRow {
  return {
    id: raw.id,
    slug: raw.tenants.slug,
    name: raw.name,
    email: raw.email,
    source: raw.source,
    statement: raw.owner_statement,
    statedBy: raw.stated_by,
    addedAt: new Date(raw.added_at).toISOString(),
    requestAt: iso(raw.request_at),
    requestOutcome: raw.request_outcome,
    reminderAt: iso(raw.reminder_at),
    reminderOutcome: raw.reminder_outcome,
    reminderCanceledAt: iso(raw.reminder_canceled_at),
  };
}

/**
 * `Db.reviewCustomers` over 0042. Every tenant call is keyed by the tenant's
 * id, resolved from the slug. The database holds the rules again (one row
 * per address per tenant, the cap, each send column written once, the
 * 7 day reminder gap, no removal after a claim), so a race between two cron
 * runs or two saves cannot break them. A claim is a conditional update: the
 * one caller whose update matched a row sends; every other caller gets false.
 */
export function postgresReviewCustomers(h: PgHelpers): ReviewCustomersTable {
  const { client, run, rows, one, tenantIdFor } = h;

  async function tenantIdOrNull(op: string, slug: string): Promise<string | null> {
    try {
      return await tenantIdFor(op, slug);
    } catch (error) {
      if (error instanceof DbError && error.kind === "not_found") return null;
      throw error;
    }
  }

  const listFor = (op: string, tenantId: string) =>
    rows(
      op,
      CustomerRaw,
      client
        .from(REVIEW_CUSTOMERS_TABLE)
        .select(COLS)
        .eq("tenant_id", tenantId)
        .order("added_at", { ascending: true })
        .order("id", { ascending: true }),
    );

  return {
    list: (slug) =>
      run("reviewCustomers.list", async () => {
        const op = "reviewCustomers.list";
        const tenantId = await tenantIdOrNull(op, slug);
        if (tenantId === null) return [];
        return (await listFor(op, tenantId)).map(toRow);
      }),

    add: (slug, inputs) =>
      run("reviewCustomers.add", async () => {
        const op = "reviewCustomers.add";
        const valid = inputs.map((input) => validReviewCustomer(op, input));
        const tenantId = await tenantIdFor(op, slug);
        const current = await listFor(op, tenantId);
        const have = new Set(current.map((r) => r.email));
        const fresh = valid.filter((v) => {
          if (have.has(v.email)) return false;
          have.add(v.email);
          return true;
        });
        if (current.length + fresh.length > REVIEW_CUSTOMERS_MAX) throw new DbError("conflict", op, {}, "The list is at its cap.");
        if (fresh.length === 0) return { added: [], duplicates: valid.length };
        // One insert, so a refusal (a racing add of the same address, the cap) writes none of them.
        const written = await rows(
          op,
          CustomerRaw,
          client
            .from(REVIEW_CUSTOMERS_TABLE)
            .insert(
              fresh.map((v) => ({
                tenant_id: tenantId,
                name: v.name,
                email: v.email,
                source: v.source,
                owner_statement: v.statement,
                stated_by: v.statedBy,
                added_at: v.at.toISOString(),
              })),
            )
            .select(COLS),
        );
        if (written.length !== fresh.length) throw new DbError("malformed_response", op, {}, "Insert returned the wrong number of rows.");
        return { added: written.map(toRow), duplicates: valid.length - fresh.length };
      }),

    remove: (slug, id) =>
      run("reviewCustomers.remove", async () => {
        const op = "reviewCustomers.remove";
        if (!isReviewCustomerId(id)) return false;
        const tenantId = await tenantIdOrNull(op, slug);
        if (tenantId === null) return false;
        const gone = await rows(
          op,
          IdRow,
          client.from(REVIEW_CUSTOMERS_TABLE).delete().eq("tenant_id", tenantId).eq("id", id).is("request_at", null).select("id"),
        );
        return gone.length === 1;
      }),

    placeIdOf: (slug) =>
      run("reviewCustomers.placeIdOf", async () => {
        const op = "reviewCustomers.placeIdOf";
        const row = await one(op, PlaceRow, client.from("tenants").select("place_id").eq("slug", slug).maybeSingle());
        const placeId = row?.place_id?.trim() ?? "";
        return placeId === "" ? null : placeId;
      }),

    listForOpsDue: (window, limit) =>
      run("reviewCustomers.listForOpsDue", async () => {
        const op = "reviewCustomers.listForOpsDue";
        const now = validInstant(op, window.now);
        const addedSince = validInstant(op, window.addedSince);
        const sentSince = validInstant(op, window.sentSince);
        if (!Number.isInteger(limit) || limit < 1) throw new DbError("invalid_request", op, {}, "limit must be a positive integer.");
        const cols = "id, name, email, tenants!inner(slug)";
        const requests = await rows(
          op,
          DueRaw,
          client
            .from(REVIEW_CUSTOMERS_TABLE)
            .select(cols)
            .is("request_at", null)
            .gte("added_at", addedSince.toISOString())
            .order("added_at", { ascending: true })
            .order("id", { ascending: true })
            .limit(limit),
        );
        const reminders = await rows(
          op,
          DueRaw,
          client
            .from(REVIEW_CUSTOMERS_TABLE)
            .select(cols)
            .eq("request_outcome", "sent")
            .is("reminder_at", null)
            .is("reminder_canceled_at", null)
            .gte("request_at", sentSince.toISOString())
            .lte("request_at", new Date(now.getTime() - REVIEW_REMINDER_AFTER_MS).toISOString())
            .order("request_at", { ascending: true })
            .order("id", { ascending: true })
            .limit(limit),
        );
        const due: ReviewSendDue[] = [
          ...requests.map((r) => ({ id: r.id, slug: r.tenants.slug, step: "request" as const, name: r.name, email: r.email })),
          ...reminders.map((r) => ({ id: r.id, slug: r.tenants.slug, step: "reminder" as const, name: r.name, email: r.email })),
        ];
        return due.slice(0, limit);
      }),

    claim: (slug, id, step, at) =>
      run("reviewCustomers.claim", async () => {
        const op = "reviewCustomers.claim";
        const when = validInstant(op, at);
        if (!isReviewSendStep(step)) throw new DbError("invalid_request", op, {}, "step is not a known step.");
        if (!isReviewCustomerId(id)) return false;
        const tenantId = await tenantIdOrNull(op, slug);
        if (tenantId === null) return false;
        const base = client.from(REVIEW_CUSTOMERS_TABLE);
        const query =
          step === "request"
            ? base.update({ request_at: when.toISOString() }).eq("tenant_id", tenantId).eq("id", id).is("request_at", null)
            : base
                .update({ reminder_at: when.toISOString() })
                .eq("tenant_id", tenantId)
                .eq("id", id)
                .is("reminder_at", null)
                .is("reminder_canceled_at", null)
                .eq("request_outcome", "sent")
                .lte("request_at", new Date(when.getTime() - REVIEW_REMINDER_AFTER_MS).toISOString());
        return (await rows(op, IdRow, query.select("id"))).length === 1;
      }),

    cancelReminder: (slug, id, at) =>
      run("reviewCustomers.cancelReminder", async () => {
        const op = "reviewCustomers.cancelReminder";
        const when = validInstant(op, at);
        if (!isReviewCustomerId(id)) return false;
        const tenantId = await tenantIdOrNull(op, slug);
        if (tenantId === null) return false;
        const written = await rows(
          op,
          IdRow,
          client
            .from(REVIEW_CUSTOMERS_TABLE)
            .update({ reminder_canceled_at: when.toISOString() })
            .eq("tenant_id", tenantId)
            .eq("id", id)
            .not("request_at", "is", null)
            .is("reminder_at", null)
            .is("reminder_canceled_at", null)
            .select("id"),
        );
        return written.length === 1;
      }),

    record: (slug, id, step, outcome) =>
      run("reviewCustomers.record", async () => {
        const op = "reviewCustomers.record";
        if (!isReviewSendStep(step) || !isReviewSendOutcome(outcome)) throw new DbError("invalid_request", op, {}, "step or outcome is not known.");
        if (!isReviewCustomerId(id)) return false;
        const tenantId = await tenantIdOrNull(op, slug);
        if (tenantId === null) return false;
        const [at, column] = step === "request" ? (["request_at", "request_outcome"] as const) : (["reminder_at", "reminder_outcome"] as const);
        const written = await rows(
          op,
          IdRow,
          client
            .from(REVIEW_CUSTOMERS_TABLE)
            .update({ [column]: outcome })
            .eq("tenant_id", tenantId)
            .eq("id", id)
            .not(at, "is", null)
            .is(column, null)
            .select("id"),
        );
        return written.length === 1;
      }),
  };
}
