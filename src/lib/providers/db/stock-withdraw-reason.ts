/**
 * The withdraw reason code at the adapter boundary (0020, docs/03 INV-29 P3
 * ruling SR1). Shared by both adapters so the fake and postgres refuse the
 * same values: absent writes null (0020 is not required by the database yet,
 * deliberately, for deploy order); present must be exactly one of the three
 * codes, else `invalid_request` before anything is written. The error never
 * quotes the value: a free-text "reason" could name a claimant.
 */

import { z } from "zod";
import { DbError } from "./errors";
import type { StockWithdrawal, StockWithdrawReason } from "./types";

const WithdrawReason = z.enum(["broke_photo_rules", "rights_request", "source_removed"]);

export function withdrawReasonColumn(op: string, withdrawal: StockWithdrawal): { withdraw_reason?: StockWithdrawReason } {
  const raw = (withdrawal as { reason?: unknown }).reason;
  if (raw === undefined) return {};
  const parsed = WithdrawReason.safeParse(raw);
  if (!parsed.success) {
    throw new DbError("invalid_request", op, {}, "reason is not one of broke_photo_rules, rights_request, source_removed.");
  }
  return { withdraw_reason: parsed.data };
}
