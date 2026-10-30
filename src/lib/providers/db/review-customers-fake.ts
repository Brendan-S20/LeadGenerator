import { randomUUID } from "node:crypto";
import { DbError } from "./errors";
import {
  isReviewCustomerId,
  isReviewSendOutcome,
  isReviewSendStep,
  REVIEW_CUSTOMERS_MAX,
  REVIEW_REMINDER_AFTER_MS,
  validInstant,
  validReviewCustomer,
} from "./review-customers";
import type { ReviewCustomerRow, ReviewCustomersTable, ReviewSendDue, ReviewSendOutcome } from "./types";

export interface FakeReviewCustomersContext {
  tenantOrThrow(op: string, slug: string): { readonly id: string };
  tenantBySlug(slug: string): { readonly id: string } | undefined;
  slugOf(tenantId: string): string;
}

interface CustomerRecord {
  readonly id: string;
  readonly tenantId: string;
  readonly name: string;
  readonly email: string;
  readonly source: ReviewCustomerRow["source"];
  readonly statement: string;
  readonly statedBy: string;
  readonly addedAt: number;
  requestAt: number | null;
  requestOutcome: ReviewSendOutcome | null;
  reminderAt: number | null;
  reminderOutcome: ReviewSendOutcome | null;
  reminderCanceledAt: number | null;
  /** Insertion order, the tie break 0042's index uses (added_at, then id). */
  readonly seq: number;
}

const iso = (ms: number | null) => (ms === null ? null : new Date(ms).toISOString());

/**
 * `Db.reviewCustomers` over one in-memory map, with 0042's rules: one row per
 * address per tenant, the cap, each send column written once, a reminder only
 * 7 days after a sent request, and no removal once a request was claimed.
 */
export function fakeReviewCustomers(ctx: FakeReviewCustomersContext): {
  reviewCustomers: ReviewCustomersTable;
  count(): number;
  setPlaceId(slug: string, placeId: string | null): void;
} {
  const rows = new Map<string, CustomerRecord>();
  const placeIds = new Map<string, string>();
  let seq = 0;

  const toRow = (r: CustomerRecord): ReviewCustomerRow => ({
    id: r.id,
    slug: ctx.slugOf(r.tenantId),
    name: r.name,
    email: r.email,
    source: r.source,
    statement: r.statement,
    statedBy: r.statedBy,
    addedAt: new Date(r.addedAt).toISOString(),
    requestAt: iso(r.requestAt),
    requestOutcome: r.requestOutcome,
    reminderAt: iso(r.reminderAt),
    reminderOutcome: r.reminderOutcome,
    reminderCanceledAt: iso(r.reminderCanceledAt),
  });

  const ofTenant = (tenantId: string): CustomerRecord[] =>
    [...rows.values()].filter((r) => r.tenantId === tenantId).sort((a, b) => a.addedAt - b.addedAt || a.seq - b.seq);

  const mine = (slug: string, id: string): CustomerRecord | undefined => {
    const tenant = ctx.tenantBySlug(slug);
    const r = isReviewCustomerId(id) ? rows.get(id) : undefined;
    return tenant && r && r.tenantId === tenant.id ? r : undefined;
  };

  return {
    count: () => rows.size,
    setPlaceId(slug, placeId) {
      if (placeId === null) placeIds.delete(slug);
      else placeIds.set(slug, placeId);
    },
    reviewCustomers: {
      async list(slug) {
        const tenant = ctx.tenantBySlug(slug);
        return tenant ? ofTenant(tenant.id).map(toRow) : [];
      },

      async add(slug, inputs) {
        const op = "reviewCustomers.add";
        const valid = inputs.map((input) => validReviewCustomer(op, input));
        const tenant = ctx.tenantOrThrow(op, slug);
        const current = ofTenant(tenant.id);
        const have = new Set(current.map((r) => r.email));
        const fresh = valid.filter((v) => {
          if (have.has(v.email)) return false;
          have.add(v.email);
          return true;
        });
        if (current.length + fresh.length > REVIEW_CUSTOMERS_MAX) throw new DbError("conflict", op, {}, "The list is at its cap.");
        const added = fresh.map((v) => {
          const record: CustomerRecord = {
            id: randomUUID(),
            tenantId: tenant.id,
            name: v.name,
            email: v.email,
            source: v.source,
            statement: v.statement,
            statedBy: v.statedBy,
            addedAt: v.at.getTime(),
            requestAt: null,
            requestOutcome: null,
            reminderAt: null,
            reminderOutcome: null,
            reminderCanceledAt: null,
            seq: seq++,
          };
          rows.set(record.id, record);
          return toRow(record);
        });
        return { added, duplicates: valid.length - fresh.length };
      },

      async remove(slug, id) {
        const r = mine(slug, id);
        if (!r || r.requestAt !== null) return false;
        return rows.delete(r.id);
      },

      async placeIdOf(slug) {
        const placeId = placeIds.get(slug)?.trim() ?? "";
        return ctx.tenantBySlug(slug) && placeId !== "" ? placeId : null;
      },

      async listForOpsDue(window, limit) {
        const op = "reviewCustomers.listForOpsDue";
        const now = validInstant(op, window.now).getTime();
        const addedSince = validInstant(op, window.addedSince).getTime();
        const sentSince = validInstant(op, window.sentSince).getTime();
        if (!Number.isInteger(limit) || limit < 1) throw new DbError("invalid_request", op, {}, "limit must be a positive integer.");
        const all = [...rows.values()].sort((a, b) => a.addedAt - b.addedAt || a.seq - b.seq);
        const due: ReviewSendDue[] = [];
        for (const r of all) {
          if (r.requestAt === null && r.addedAt >= addedSince) due.push({ id: r.id, slug: ctx.slugOf(r.tenantId), step: "request", name: r.name, email: r.email });
        }
        for (const r of all) {
          if (
            r.requestOutcome === "sent" &&
            r.reminderAt === null &&
            r.reminderCanceledAt === null &&
            r.requestAt !== null &&
            r.requestAt >= sentSince &&
            r.requestAt <= now - REVIEW_REMINDER_AFTER_MS
          ) {
            due.push({ id: r.id, slug: ctx.slugOf(r.tenantId), step: "reminder", name: r.name, email: r.email });
          }
        }
        return due.slice(0, limit);
      },

      async claim(slug, id, step, at) {
        const op = "reviewCustomers.claim";
        const when = validInstant(op, at).getTime();
        if (!isReviewSendStep(step)) throw new DbError("invalid_request", op, {}, "step is not a known step.");
        const r = mine(slug, id);
        if (!r) return false;
        if (step === "request") {
          if (r.requestAt !== null) return false;
          r.requestAt = when;
          return true;
        }
        if (r.reminderAt !== null || r.reminderCanceledAt !== null || r.requestOutcome !== "sent" || r.requestAt === null || when < r.requestAt + REVIEW_REMINDER_AFTER_MS) return false;
        r.reminderAt = when;
        return true;
      },

      async cancelReminder(slug, id, at) {
        const when = validInstant("reviewCustomers.cancelReminder", at).getTime();
        const r = mine(slug, id);
        if (!r || r.requestAt === null || r.reminderAt !== null || r.reminderCanceledAt !== null) return false;
        r.reminderCanceledAt = when;
        return true;
      },

      async record(slug, id, step, outcome) {
        const op = "reviewCustomers.record";
        if (!isReviewSendStep(step) || !isReviewSendOutcome(outcome)) throw new DbError("invalid_request", op, {}, "step or outcome is not known.");
        const r = mine(slug, id);
        if (!r) return false;
        if (step === "request") {
          if (r.requestAt === null || r.requestOutcome !== null) return false;
          r.requestOutcome = outcome;
          return true;
        }
        if (r.reminderAt === null || r.reminderOutcome !== null) return false;
        r.reminderOutcome = outcome;
        return true;
      },
    },
  };
}
