import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { EmbeddedBillingActions, EmbeddedBillingView } from "@/app/_lib/billing/embedded/contract";
import { PayPage } from "../billing-pages";
import type { Scenario } from "./harness";

export const PLANS = {
  foundation: { name: "Foundation", priceUsd: 149 },
  growth: { name: "Growth", priceUsd: 299 },
  command: { name: "Command", priceUsd: 549 },
};

export function view(over: Partial<EmbeddedBillingView> = {}): EmbeddedBillingView {
  return {
    state: "active",
    tier: "foundation",
    test: true,
    cancelAt: null,
    undoable: over.cancelAt != null,
    nextChargeAt: "2026-12-24T12:00:00.000Z",
    card: { brand: "visa", last4: "4242", expMonth: 4, expYear: 2029 },
    amountDueCents: null,
    currency: "usd",
    planTargets: ["growth", "command"],
    ...over,
  };
}

export const ok = <T>(value: T) => ({ ok: true, value });
export const no = (reason: string) => ({ ok: false, reason });
export const mount = (secret = "cs_test_a1_secret_b2") => ok({ publishableKey: "pk_test_stub", clientSecret: secret });

const unusedActions = new Proxy({}, { get: () => async () => ok(view({ state: "none", tier: null, test: true })) }) as EmbeddedBillingActions;

/** The pay page's server half, rendered as the server renders it: the summary and the terms line as HTML. */
export async function payServerParts(): Promise<{ summaryHtml: string; termsHtml: string; element: ReactElement }> {
  const element = (await PayPage({ actions: unusedActions, tier: "growth" })) as ReactElement<{ children: ReactElement<{ summary: never; terms: never }>[] }>;
  const flow = element.props.children[1];
  if (!flow) throw new Error("PayFlow not found");
  return { summaryHtml: renderToStaticMarkup(flow.props.summary), termsHtml: renderToStaticMarkup(flow.props.terms), element };
}

export async function payScenario(actions: Scenario["actions"], over: Record<string, unknown> = {}): Promise<Scenario> {
  const parts = await payServerParts();
  return {
    kind: "pay",
    props: { tier: "growth", plan: PLANS.growth, test: true, ...over },
    summaryHtml: parts.summaryHtml,
    termsHtml: parts.termsHtml,
    actions: { readView: [ok(view({ state: "none", tier: null }))], ...actions },
  };
}

export function billingScenario(v: EmbeddedBillingView, actions: Scenario["actions"] = {}): Scenario {
  return { kind: "billing", props: { initial: v, plans: PLANS }, actions: { readView: [ok(v)], ...actions } };
}
