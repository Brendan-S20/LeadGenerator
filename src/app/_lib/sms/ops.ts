import type { CallTrackingStore, TrackingNumberRow } from "@/lib/providers/db/call-tracking";
import type { ConsentEventRow, SmsAccountEventRow, SmsAccountRow, SmsStore, UsageAlertRow, UsageLedgerRow } from "@/lib/providers/db/sms";
import { threadsOf, type SmsThread } from "./owner";
import { senderReadiness, type SenderReadiness } from "./readiness";
import type { SmsTenant } from "./send";

/**
 * Issue #12: a tenant's texting in /ops tenant detail, read only: the
 * subaccount and registration status (with a rejection's reason and whose
 * fault it was), the lifecycle steps, the threads, the consent events, the
 * usage alerts (a spike flags the tenant) and the metering ledger. Every read
 * is keyed by the slug. No control: an operator cannot send, register or
 * change anything here (INV-28 clause 5).
 */

export const OPS_THREADS = 50;

/**
 * Issue #12 / #68: whether a signed inbound text or keypress to each of the
 * tenant's live numbers would be accepted, from what the stores already hold
 * (#365's subaccount token lookup asks Twilio only for the subaccount the
 * tenant's open texting account names, and a delivery is routed only to a
 * number that lives in the account that signed it). Read only; asks
 * nothing of Twilio.
 *
 * - `ready`: the number lives in the tenant's open subaccount.
 * - `main_account`: the number lives in our main account; signed with the main token.
 * - `no_account`: the tenant has no texting account or no subaccount yet: refused.
 * - `closed`: the texting account is closed: refused.
 * - `other_account`: the number lives in another subaccount than the tenant's: refused.
 */
export type InboundStatus = "ready" | "main_account" | "no_account" | "closed" | "other_account";

export interface InboundReadiness {
  readonly e164: string;
  readonly source: TrackingNumberRow["source"];
  readonly providerAccount: string;
  readonly status: InboundStatus;
}

export function inboundReadiness(
  account: SmsAccountRow | null,
  numbers: readonly TrackingNumberRow[],
  mainAccountSid: string | null | undefined,
): InboundReadiness[] {
  return numbers.map((n) => {
    const base = { e164: n.e164, source: n.source, providerAccount: n.providerAccount };
    if (mainAccountSid && n.providerAccount === mainAccountSid) return { ...base, status: "main_account" as const };
    if (!account || !account.subaccountSid) return { ...base, status: "no_account" as const };
    if (account.closedAt !== null) return { ...base, status: "closed" as const };
    return { ...base, status: n.providerAccount === account.subaccountSid ? ("ready" as const) : ("other_account" as const) };
  });
}

export type OpsSmsView =
  | { readonly kind: "error" }
  | {
      readonly kind: "ready";
      readonly account: SmsAccountRow | null;
      readonly steps: readonly SmsAccountEventRow[];
      readonly threads: readonly SmsThread[];
      readonly consent: readonly ConsentEventRow[];
      readonly alerts: readonly UsageAlertRow[];
      readonly ledger: readonly UsageLedgerRow[];
      /** True when any spike alert exists for the tenant. */
      readonly spikeFlag: boolean;
      /** One row per live tracking number; empty when the numbers cannot be read or none is given. */
      readonly inbound: readonly InboundReadiness[];
      /** The 12-A check; absent when no plan or call store is given. */
      readonly sender?: SenderReadiness;
    };

export async function opsSmsView(
  slug: string,
  store: SmsStore,
  numbers?: { readonly calls: CallTrackingStore; readonly mainAccountSid: string | null | undefined },
  subscription?: SmsTenant["subscription"],
): Promise<OpsSmsView> {
  try {
    const [account, steps, messages, consent, alerts, ledger] = await Promise.all([
      store.account(slug),
      store.steps(slug),
      store.messages(slug),
      store.consentEvents(slug),
      store.alerts(slug),
      store.ledger(slug),
    ]);
    const live = numbers ? await numbers.calls.activeNumbers(slug).catch(() => []) : [];
    const optedOut = new Set<string>();
    const latest = new Map<string, ConsentEventRow>();
    for (const e of consent) if (e.event !== "opt_in_pending" && (!latest.has(e.phone) || e.at >= latest.get(e.phone)!.at)) latest.set(e.phone, e);
    for (const [p, e] of latest) if (e.event === "opt_out") optedOut.add(p);
    // This view is only built with texting on (`opsSmsViewIfLive`).
    const sender = numbers && subscription ? await senderReadiness({ slug, subscription }, { sms: store, calls: numbers.calls, live: true }) : undefined;
    return {
      ...(sender ? { sender } : {}),
      kind: "ready",
      account,
      steps,
      threads: threadsOf(messages, optedOut).slice(0, OPS_THREADS),
      consent,
      alerts,
      ledger,
      spikeFlag: alerts.some((a) => a.kind === "spike"),
      inbound: inboundReadiness(account, live, numbers?.mainAccountSid),
    };
  } catch {
    return { kind: "error" };
  }
}

/**
 * The /ops read behind the flag, the way #154's /ops call tracking reads
 * nothing while dark: with texting off, null, and the store is not touched.
 */
export async function opsSmsViewIfLive(
  slug: string,
  live: boolean,
  store: () => SmsStore,
  numbers?: { readonly calls: () => CallTrackingStore; readonly mainAccountSid: string | null | undefined },
  subscription?: () => Promise<SmsTenant["subscription"]>,
): Promise<OpsSmsView | null> {
  if (!live) return null;
  const plan = await subscription?.().catch(() => undefined);
  return opsSmsView(slug, store(), numbers ? { calls: numbers.calls(), mainAccountSid: numbers.mainAccountSid } : undefined, plan);
}

/** Issue #12: the /ops "Usage spikes" list covers the last 30 days and at most 100 rows. */
export const OPS_SPIKE_DAYS = 30;
export const OPS_SPIKE_ROWS = 100;

export type OpsSpikesView = { readonly kind: "error" } | { readonly kind: "ready"; readonly spikes: readonly UsageAlertRow[] };

/**
 * Every tenant's spike alerts, read only (the cross-tenant list the per-tenant
 * flag above feeds). `live` is CALL_TRACKING_LIVE: call minutes are checked for
 * spikes whether or not texting is on, and a text spike needs both flags. With
 * it off, null, and the store is not touched. No send path, no change.
 */
export async function opsSpikesIfLive(live: boolean, store: () => SmsStore, now: Date = new Date()): Promise<OpsSpikesView | null> {
  if (!live) return null;
  try {
    const since = new Date(now.getTime() - OPS_SPIKE_DAYS * 86_400_000);
    return { kind: "ready", spikes: await store().spikeAlertsSince(since, OPS_SPIKE_ROWS) };
  } catch {
    return { kind: "error" };
  }
}
