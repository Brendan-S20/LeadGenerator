import type { TierId } from "@/lib/providers/billing";
import { ALLOWANCES, type Allowance } from "./billing-names";
import { peakNumbers, type BillingPeriod } from "./usage";

/**
 * Issue #62: which plan was held when, inside one billing period (decision of
 * Dec 13, 2026). Each part of the period counts the plan held then, time
 * prorated as ADR-0044 prorates an extra location. Never the higher plan for
 * the whole period. Pure; nothing live calls this.
 */

/** One row of `subscription_plan_changes` (0077): from `at`, the plan was `tier`. */
export interface PlanChange {
  readonly at: string;
  readonly tier: TierId;
}

export interface PlanSegment {
  readonly tier: TierId;
  readonly from: Date;
  readonly to: Date;
}

/**
 * The period cut at each plan change. Null when the record does not say what
 * plan was held at the period's start (or at the subscription's start, when
 * that is later): the caller records nothing rather than guess a plan.
 */
export function planSegments(changes: readonly PlanChange[], period: BillingPeriod, startedAt: Date): PlanSegment[] | null {
  const sorted = [...changes].map((c) => ({ at: Date.parse(c.at), tier: c.tier })).sort((a, b) => a.at - b.at);
  if (sorted.some((c) => Number.isNaN(c.at))) return null;
  const opening = Math.max(period.startAt.getTime(), startedAt.getTime());
  let tier = sorted.filter((c) => c.at <= opening).at(-1)?.tier;
  if (tier === undefined) return null;
  const out: PlanSegment[] = [];
  let from = period.startAt;
  for (const c of sorted) {
    if (c.at <= opening || c.at >= period.endAt.getTime() || c.tier === tier) continue;
    const at = new Date(c.at);
    out.push({ tier, from, to: at });
    tier = c.tier;
    from = at;
  }
  out.push({ tier, from, to: period.endAt });
  return out;
}

/** Texts and call minutes the plans add to the period's pool, each by its share of the period, rounded down. */
export function proratedAllowance(segments: readonly PlanSegment[], period: BillingPeriod): Pick<Allowance, "texts" | "callMinutes"> {
  const span = period.endAt.getTime() - period.startAt.getTime();
  let texts = 0;
  let callMinutes = 0;
  for (const s of segments) {
    const share = (s.to.getTime() - s.from.getTime()) / span;
    texts += share * ALLOWANCES[s.tier].texts;
    callMinutes += share * ALLOWANCES[s.tier].callMinutes;
  }
  return { texts: Math.floor(texts + 1e-9), callMinutes: Math.floor(callMinutes + 1e-9) };
}

/**
 * The most numbers held at once over what the plan included at that moment.
 * Numbers are whole and never prorated (#652). `until` stops the count early
 * (a cancel).
 */
export function numbersOverPlan(segments: readonly PlanSegment[], numbers: Parameters<typeof peakNumbers>[1], until: Date): number {
  let over = 0;
  for (const s of segments) {
    const endAt = s.to < until ? s.to : until;
    if (endAt <= s.from) continue;
    over = Math.max(over, peakNumbers({ key: "", startAt: s.from, endAt }, numbers) - ALLOWANCES[s.tier].numbers);
  }
  return over;
}
