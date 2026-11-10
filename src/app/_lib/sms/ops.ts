import type { ConsentEventRow, SmsAccountEventRow, SmsAccountRow, SmsStore, UsageAlertRow, UsageLedgerRow } from "@/lib/providers/db/sms";
import { threadsOf, type SmsThread } from "./owner";

/**
 * Issue #12: a tenant's texting in /ops tenant detail, read only: the
 * subaccount and registration status (with a rejection's reason and whose
 * fault it was), the lifecycle steps, the threads, the consent events, the
 * usage alerts (a spike flags the tenant) and the metering ledger. Every read
 * is keyed by the slug. No control: an operator cannot send, register or
 * change anything here (INV-28 clause 5).
 */

export const OPS_THREADS = 50;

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
    };

export async function opsSmsView(slug: string, store: SmsStore): Promise<OpsSmsView> {
  try {
    const [account, steps, messages, consent, alerts, ledger] = await Promise.all([
      store.account(slug),
      store.steps(slug),
      store.messages(slug),
      store.consentEvents(slug),
      store.alerts(slug),
      store.ledger(slug),
    ]);
    const optedOut = new Set<string>();
    const latest = new Map<string, ConsentEventRow>();
    for (const e of consent) if (!latest.has(e.phone) || e.at >= latest.get(e.phone)!.at) latest.set(e.phone, e);
    for (const [p, e] of latest) if (e.event === "opt_out") optedOut.add(p);
    return {
      kind: "ready",
      account,
      steps,
      threads: threadsOf(messages, optedOut).slice(0, OPS_THREADS),
      consent,
      alerts,
      ledger,
      spikeFlag: alerts.some((a) => a.kind === "spike"),
    };
  } catch {
    return { kind: "error" };
  }
}

/**
 * The /ops read behind the flag, the way #154's /ops call tracking reads
 * nothing while dark: with texting off, null, and the store is not touched.
 */
export async function opsSmsViewIfLive(slug: string, live: boolean, store: () => SmsStore): Promise<OpsSmsView | null> {
  if (!live) return null;
  return opsSmsView(slug, store());
}
