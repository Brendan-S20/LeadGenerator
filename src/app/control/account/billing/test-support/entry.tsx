// Browser entry for the Chromium tests: mounts the real components over scripted actions.
import { createRoot } from "react-dom/client";
import type { EmbeddedBillingActions } from "@/app/_lib/billing/embedded/contract";
import { BillingPanel } from "../billing-panel";
import { PayFlow } from "../pay-flow";

type Step = { __throw?: boolean; __pending?: boolean; __delay?: number; [k: string]: unknown };
interface Scenario {
  kind: "pay" | "billing";
  props: Record<string, unknown>;
  summaryHtml?: string;
  termsHtml?: string;
  actions: Record<string, Step[]>;
}
declare global {
  interface Window {
    __scenario: Scenario;
    __calls: Array<[string, unknown[]]>;
  }
}

const sc = window.__scenario;
window.__calls = [];

function queue(name: string) {
  return (...args: unknown[]) => {
    window.__calls.push([name, args]);
    const q = sc.actions[name] ?? [];
    const step = (q.length > 1 ? q.shift() : q[0]) ?? { __throw: true };
    if (step.__pending) return new Promise(() => undefined);
    return new Promise((resolve, reject) =>
      setTimeout(() => (step.__throw ? reject(new Error("network")) : resolve(step)), step.__delay ?? 5),
    );
  };
}

const names = ["readView", "startPayment", "cancelPlan", "undoCancel", "previewPlan", "changePlan", "startCardUpdate", "finishCardUpdate", "startPastDuePayment"] as const;
const actions = Object.fromEntries(names.map((n) => [n, queue(n)])) as unknown as EmbeddedBillingActions;
const host = document.getElementById("root") as HTMLElement;

const html = (h?: string) => <div dangerouslySetInnerHTML={{ __html: h ?? "" }} />;
createRoot(host).render(
  sc.kind === "pay" ? (
    <PayFlow
      {...(sc.props as unknown as Parameters<typeof PayFlow>[0])}
      actions={actions}
      summary={html(sc.summaryHtml)}
      terms={html(sc.termsHtml)}
      pollMs={20}
      pollMaxMs={400}
    />
  ) : (
    <BillingPanel {...(sc.props as unknown as Parameters<typeof BillingPanel>[0])} actions={actions} pollMs={20} pollMaxMs={400} />
  ),
);
