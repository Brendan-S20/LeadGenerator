import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ACCOUNT_STATE_COPY, CLAIMED_FACTS_LINES } from "@/app/_lib/accounts/copy";
import type { FactsGate } from "@/app/_lib/accounts/fact-confirm-gate";
import { emptySubscription, type SubscriptionRecord } from "@/app/_lib/billing/store";
import { accountModel } from "./model";
import { stateLine, type ClaimedFactsState } from "./status";
import { AccountView } from "./view";

/**
 * KK6-F2 (docs/03, "Ruling 2026-09-30 (sprint kk22)", the three F2 claimed-state
 * lines): the claimed state line follows the confirm step's gate. "Pick a plan
 * below when you're ready." renders only when the facts are `confirmed`, or
 * when the step is off (the flag false, where the plan buttons render as they
 * always did), and is absent in each of the other three states.
 */

const PICK = "Pick a plan below when you're ready.";

// The kinds `status.tsx` reads are exactly the gate's kinds, both ways.
type Kinds = FactsGate["kind"];
const _same: [Exclude<Kinds, ClaimedFactsState>, Exclude<ClaimedFactsState, Kinds>] extends [never, never] ? true : false = true;
void _same;

const gates: Record<Kinds, FactsGate> = {
  off: { kind: "off" },
  confirmed: { kind: "confirmed", factsVersion: "a".repeat(64), confirmedAt: "2026-09-30T12:00:00.000Z", rows: [] },
  needs_confirmation: { kind: "needs_confirmation", factsVersion: "a".repeat(64), rows: [] },
  held: { kind: "held", factsVersion: "a".repeat(64), reportedAt: "2026-09-30T12:00:00.000Z" },
  unavailable: { kind: "unavailable", reason: "store_unavailable" },
};

const claimed: SubscriptionRecord = { ...emptySubscription("vandenberg-roofing"), state: "claimed", ownerEmail: "owner@vandenberg.example" };
const NOW = new Date("2026-09-30T15:00:00.000Z");

function page(gate: FactsGate): string {
  const model = accountModel(claimed, null, NOW, undefined, gate.kind);
  const noop = async () => undefined;
  const html = renderToStaticMarkup(
    createElement(AccountView, {
      businessName: "Vandenberg Roofing",
      email: "owner@vandenberg.example",
      subscription: claimed,
      previewLink: null,
      renewal: model.renewal,
      receiptRows: model.receiptRows,
      statusView: { state: model.displayState, line: model.line, canceledSiteLine: null, exportProfile: null, exportSite: null },
      query: {},
      cancelAction: noop,
      chooseTierAction: noop,
      updateCardAction: noop,
      factsGate: gate,
    }),
  );
  return html.replace(/&#x27;/g, "'");
}

describe("KK6-F2: the claimed state line by gate state", () => {
  it("pins the three approved lines character for character, and the claimed line unchanged", () => {
    expect(CLAIMED_FACTS_LINES).toEqual({
      needs_confirmation: "Check the facts on your site below. Plans open when you confirm them.",
      held: "Plans are on hold while your report is open.",
      unavailable: "Plans are not open yet. We can't show you your business facts right now.",
    });
    expect(ACCOUNT_STATE_COPY.claimed).toBe(PICK);
  });

  it("stateLine: the pick line for confirmed and off (and no gate at all), the approved line otherwise", () => {
    const ctx = { live: null, read: null } as const;
    expect(stateLine("claimed", ctx)).toBe(PICK);
    expect(stateLine("claimed", { ...ctx, facts: "off" })).toBe(PICK);
    expect(stateLine("claimed", { ...ctx, facts: "confirmed" })).toBe(PICK);
    expect(stateLine("claimed", { ...ctx, facts: "needs_confirmation" })).toBe(CLAIMED_FACTS_LINES.needs_confirmation);
    expect(stateLine("claimed", { ...ctx, facts: "held" })).toBe(CLAIMED_FACTS_LINES.held);
    expect(stateLine("claimed", { ...ctx, facts: "unavailable" })).toBe(CLAIMED_FACTS_LINES.unavailable);
  });

  it("the gate never changes another state's line", () => {
    for (const kind of Object.keys(gates) as Kinds[]) {
      expect(stateLine("canceled", { live: null, read: null, facts: kind })).toBe(ACCOUNT_STATE_COPY.canceled);
      expect(stateLine("none", { live: null, read: null, facts: kind })).toBe("Not claimed.");
    }
  });

  it("the rendered page: the pick line renders only for confirmed and off, and is absent in the other three", () => {
    for (const kind of ["confirmed", "off"] as const) {
      const html = page(gates[kind]);
      expect(html, kind).toContain(PICK);
    }
    for (const kind of ["needs_confirmation", "held", "unavailable"] as const) {
      const html = page(gates[kind]);
      expect(html, kind).not.toContain(PICK);
      expect(html, kind).toContain(CLAIMED_FACTS_LINES[kind]);
    }
  });
});
