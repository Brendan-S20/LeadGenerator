import { z } from "zod";
import { DbError } from "@/lib/providers/db/errors";
import type { PgHelpers } from "@/lib/providers/db/photos-postgres";
import { isReviewCustomerId, isReviewSendStep } from "@/lib/providers/db/review-customers";
import type { ReviewSendStep } from "@/lib/providers/db/types";

/**
 * Issue #65: which address each review email went to, keyed by its Message-ID,
 * so a bounce or complaint report (suppression/delivery-report.ts) can name the
 * address to suppress. Written after a send the SMTP server accepted; best
 * effort, never part of the send's outcome. Table: 0087 (not applied).
 */

export const REVIEW_MESSAGES_TABLE = "review_request_messages";

/** Angle brackets off, trimmed, lowercased. Null for nothing usable ("unknown", spaces, odd length). */
export function normalizeMessageId(raw: string): string | null {
  const id = raw.trim().replace(/^<+|>+$/g, "").trim().toLowerCase();
  if (id === "unknown" || id.length < 3 || id.length > 255 || /[\s<>]/.test(id)) return null;
  return id;
}

export interface ReviewMessageIds {
  /** Records one accepted send. False if the id was unusable or already recorded; throws on a store failure. */
  record(slug: string, customerId: string, step: ReviewSendStep, messageId: string, recipient: string): Promise<boolean>;
  /** The address a Message-ID went to (brackets optional), or null. This is `sentTo` for `readDeliveryReport`. */
  recipientOf(messageId: string): Promise<string | null>;
}

export function memoryReviewMessageIds(): ReviewMessageIds {
  const byId = new Map<string, string>();
  return {
    async record(_slug, _customerId, _step, messageId, recipient) {
      const id = normalizeMessageId(messageId);
      if (id === null || byId.has(id)) return false;
      byId.set(id, recipient.trim().toLowerCase());
      return true;
    },
    async recipientOf(messageId) {
      const id = normalizeMessageId(messageId);
      return id === null ? null : (byId.get(id) ?? null);
    },
  };
}

const Recipient = z.object({ recipient: z.string() });

export function postgresReviewMessageIds(h: PgHelpers): ReviewMessageIds {
  const { client, run, exec, one, tenantIdFor } = h;
  return {
    record: (slug, customerId, step, messageId, recipient) =>
      run("reviewMessages.record", async () => {
        const op = "reviewMessages.record";
        const id = normalizeMessageId(messageId);
        if (id === null) return false;
        if (!isReviewSendStep(step)) throw new DbError("invalid_request", op, {}, "step is not a known step.");
        if (!isReviewCustomerId(customerId)) throw new DbError("invalid_request", op, {}, "customer id is not valid.");
        const tenantId = await tenantIdFor(op, slug);
        const result = await exec(
          op,
          client
            .from(REVIEW_MESSAGES_TABLE)
            .upsert(
              { tenant_id: tenantId, customer_id: customerId, step, message_id: id, recipient: recipient.trim().toLowerCase() },
              { onConflict: "message_id", ignoreDuplicates: true },
            )
            .select("id"),
        );
        return Array.isArray(result.data) && result.data.length > 0;
      }),

    recipientOf: (messageId) =>
      run("reviewMessages.recipientOf", async () => {
        const id = normalizeMessageId(messageId);
        if (id === null) return null;
        const row = await one("reviewMessages.recipientOf", Recipient, client.from(REVIEW_MESSAGES_TABLE).select("recipient").eq("message_id", id).maybeSingle());
        return row?.recipient ?? null;
      }),
  };
}
