import type { SubscriptionRecord } from "@/app/_lib/billing/store";
import type { CallTrackingStore } from "@/lib/providers/db/call-tracking";
import type { SmsAccountRow, SmsMessageRow, SmsStore, UsageAlertRow } from "@/lib/providers/db/sms";
import { TEMPLATE_MAX } from "@/lib/providers/db/sms";
import { suggestedTemplate, templateProblem } from "./copy";
import { smsAllows } from "./gate";
import { sendText, type SendRefusal, type SmsDeps, type SmsTenant } from "./send";
import { billingPeriod, included, periodUsage } from "./usage";

/**
 * Issue #12: the owner's half of texting in /account. The inbox (one thread
 * per customer number), replying, the missed-call text wording, the
 * registration status and this period's usage with the 80% notices. Every
 * action checks the flag and the plan again on the server; the view renders
 * nothing while either says no.
 */

export interface SmsThread {
  readonly counterpart: string;
  /** Oldest first, for reading. */
  readonly messages: readonly SmsMessageRow[];
  readonly lastAt: string;
  readonly optedOut: boolean;
}

export type OwnerSmsView =
  | { readonly kind: "hidden" }
  | { readonly kind: "error" }
  | {
      readonly kind: "ready";
      readonly account: SmsAccountRow | null;
      readonly hasNumber: boolean;
      readonly threads: readonly SmsThread[];
      readonly suggested: string;
      readonly usage: { readonly texts: number; readonly textsIncluded: number; readonly callMinutes: number; readonly minutesIncluded: number };
      /** This period's 80% notices. */
      readonly notices: readonly UsageAlertRow[];
    };

export const THREADS_SHOWN = 50;

export function threadsOf(messages: readonly SmsMessageRow[], optedOut: ReadonlySet<string>): SmsThread[] {
  const by = new Map<string, SmsMessageRow[]>();
  for (const m of messages) {
    const list = by.get(m.counterpart) ?? [];
    list.push(m);
    by.set(m.counterpart, list);
  }
  return [...by.entries()]
    .map(([counterpart, list]) => {
      const sorted = [...list].sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
      return { counterpart, messages: sorted, lastAt: sorted[sorted.length - 1]!.at, optedOut: optedOut.has(counterpart) };
    })
    .sort((a, b) => (a.lastAt < b.lastAt ? 1 : a.lastAt > b.lastAt ? -1 : 0));
}

async function optedOutSet(store: SmsStore, slug: string): Promise<Set<string>> {
  const latest = new Map<string, { at: string; event: string }>();
  for (const e of await store.consentEvents(slug)) {
    if (e.event === "opt_in_pending") continue; // never undoes a STOP
    const cur = latest.get(e.phone);
    if (!cur || e.at >= cur.at) latest.set(e.phone, { at: e.at, event: e.event });
  }
  return new Set([...latest.entries()].filter(([, v]) => v.event === "opt_out").map(([k]) => k));
}

export async function ownerSmsView(
  tenant: SmsTenant & { readonly subscription: Pick<SubscriptionRecord, "state" | "tier" | "billingAnchorDay" | "startedAt"> },
  deps: { readonly sms: SmsStore; readonly calls: CallTrackingStore; readonly live: boolean; readonly now?: () => Date },
): Promise<OwnerSmsView> {
  if (!smsAllows(tenant.subscription, deps.live)) return { kind: "hidden" };
  try {
    const now = (deps.now ?? (() => new Date()))();
    const [account, number, messages, calls, alerts, optedOut] = await Promise.all([
      deps.sms.account(tenant.slug),
      deps.calls.activeNumber(tenant.slug, "site"),
      deps.sms.messages(tenant.slug),
      deps.calls.calls(tenant.slug),
      deps.sms.alerts(tenant.slug),
      optedOutSet(deps.sms, tenant.slug),
    ]);
    const period = billingPeriod(tenant.subscription, now);
    const used = periodUsage(period, messages, calls);
    return {
      kind: "ready",
      account,
      hasNumber: number !== null,
      threads: threadsOf(messages, optedOut).slice(0, THREADS_SHOWN),
      suggested: suggestedTemplate(tenant.businessName),
      usage: {
        texts: used.texts,
        textsIncluded: included(tenant.subscription.tier, "texts"),
        callMinutes: used.callMinutes,
        minutesIncluded: included(tenant.subscription.tier, "call_minutes"),
      },
      notices: alerts.filter((a) => a.kind === "owner_80" && a.key === period.key),
    };
  } catch {
    return { kind: "error" };
  }
}

/** The owner's reply from the inbox. Returns the `?texts=` outcome. */
export async function ownerReply(tenant: SmsTenant, input: { readonly to: string; readonly body: string }, deps: SmsDeps): Promise<"sent" | SendRefusal> {
  const out = await sendText(tenant, { to: input.to, body: input.body, kind: "reply" }, deps);
  return out.ok ? "sent" : out.reason;
}

/** Saves (approves) the missed-call text, or turns it off with null. */
export async function saveTextBackTemplate(
  tenant: SmsTenant,
  template: string | null,
  deps: { readonly sms: SmsStore; readonly live: boolean; readonly now?: () => Date },
): Promise<"template_saved" | "template_off" | "disabled" | "not_registered" | "invalid" | "template_name" | "template_promo" | "failed"> {
  if (!smsAllows(tenant.subscription, deps.live)) return "disabled";
  const t = template === null ? null : template.trim();
  if (t !== null && (t.length < 1 || t.length > TEMPLATE_MAX || /[\r\n\0]/.test(t))) return "invalid";
  // INV-7 S9: the business by name, and no offer, price or promotion.
  const problem = t === null ? null : templateProblem(t, tenant.businessName);
  if (problem) return problem;
  try {
    const account = await deps.sms.account(tenant.slug);
    if (!account || account.closedAt !== null) return "not_registered";
    await deps.sms.setTextBackTemplate(tenant.slug, { template: t, at: (deps.now ?? (() => new Date()))() });
    return t === null ? "template_off" : "template_saved";
  } catch {
    return "failed";
  }
}
