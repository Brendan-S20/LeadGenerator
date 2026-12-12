import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { TrackingNumberRow } from "@/lib/providers/db/call-tracking";
import type { SmsAccountRow } from "@/lib/providers/db/sms";
import { OpsSmsSection } from "@/app/control/ops/prospects/[slug]/sms-section";
import { inboundReadiness, opsSmsView, opsSmsViewIfLive } from "./ops";
import { MAIN_SID, SUB_SID, smsWorld } from "./testing";

/** Issue #12 / #68: /ops shows, per live number, whether a signed inbound text would be accepted. Read only. */

const OTHER_SUB = `AC${"c".repeat(32)}`;

function number(providerAccount: string, e164 = "+16165550100"): TrackingNumberRow {
  return { e164, providerAccount, source: "site" } as TrackingNumberRow;
}
function account(): SmsAccountRow {
  return { slug: "kent-plumbing", subaccountSid: SUB_SID, closedAt: null } as SmsAccountRow;
}

describe("inboundReadiness", () => {
  it("names each case", () => {
    const open = { ...account(), closedAt: null };
    expect(inboundReadiness(open, [number(SUB_SID)], MAIN_SID)[0]!.status).toBe("ready");
    expect(inboundReadiness(open, [number(MAIN_SID)], MAIN_SID)[0]!.status).toBe("main_account");
    expect(inboundReadiness(null, [number(SUB_SID)], MAIN_SID)[0]!.status).toBe("no_account");
    expect(inboundReadiness({ ...open, subaccountSid: null }, [number(SUB_SID)], MAIN_SID)[0]!.status).toBe("no_account");
    expect(inboundReadiness({ ...open, closedAt: "2026-11-03T00:00:00Z" }, [number(SUB_SID)], MAIN_SID)[0]!.status).toBe("closed");
    expect(inboundReadiness(open, [number(OTHER_SUB)], MAIN_SID)[0]!.status).toBe("other_account");
    expect(inboundReadiness(open, [number(MAIN_SID)], undefined)[0]!.status).toBe("other_account");
    expect(inboundReadiness(open, [], MAIN_SID)).toEqual([]);
  });
});

describe("opsSmsView inbound", () => {
  it("reads the tenant's live numbers against its subaccount", async () => {
    const w = await smsWorld();
    const view = await opsSmsView("kent-plumbing", w.sms, { calls: w.calls, mainAccountSid: MAIN_SID });
    expect(view.kind).toBe("ready");
    if (view.kind !== "ready") return;
    expect(view.inbound).toEqual([{ e164: w.number.e164, source: w.number.source, providerAccount: SUB_SID, status: "ready" }]);
  });

  it("is empty without the numbers, and when they cannot be read", async () => {
    const w = await smsWorld();
    const none = await opsSmsView("kent-plumbing", w.sms);
    expect(none.kind === "ready" && none.inbound).toEqual([]);
    const broken = { activeNumbers: async () => Promise.reject(new Error("db down")) } as never;
    const failed = await opsSmsView("kent-plumbing", w.sms, { calls: broken, mainAccountSid: MAIN_SID });
    expect(failed.kind === "ready" && failed.inbound).toEqual([]);
  });

  it("reads nothing while texting is off", async () => {
    let touched = 0;
    const view = await opsSmsViewIfLive("kent-plumbing", false, () => {
      touched++;
      throw new Error("not read");
    }, {
      calls: () => {
        touched++;
        throw new Error("not read");
      },
      mainAccountSid: MAIN_SID,
    });
    expect(view).toBeNull();
    expect(touched).toBe(0);
  });

  it("renders one line per number with its status", async () => {
    const w = await smsWorld();
    const view = await opsSmsView("kent-plumbing", w.sms, { calls: w.calls, mainAccountSid: MAIN_SID });
    const html = renderToStaticMarkup(OpsSmsSection({ view, timeZone: "America/Detroit", live: false }));
    expect(html).toContain("Inbound texts by number");
    expect(html).toContain("Ready: signed with the tenant&#x27;s subaccount token");
    expect(html).not.toContain("auth-token");
  });

  it("shows the first 12 hex of the prompt version on a keypress consent, and nothing extra on one without", () => {
    const version = "3f9a0c1b2d4e" + "a".repeat(52);
    const row = (id: string, event: string, source: string, promptVersion: string | null) =>
      ({ id, slug: "kent-plumbing", phone: "+16165550100", event, source, evidence: "x", promptVersion, at: "2026-12-01T15:00:00.000Z" }) as never;
    const view = {
      kind: "ready",
      account: null,
      steps: [],
      threads: [],
      alerts: [],
      ledger: [],
      spikeFlag: false,
      inbound: [],
      consent: [row("c1", "opt_in", "call_keypress", version), row("c2", "opt_out", "keyword_stop", null)],
    } as never;
    const html = renderToStaticMarkup(OpsSmsSection({ view, timeZone: "America/Detroit", live: false }));
    expect(html).toContain("opt_in (call_keypress, 3f9a0c1b2d4e)");
    expect(html).not.toContain("3f9a0c1b2d4ea");
    expect(html).toContain("opt_out (keyword_stop)");
    expect(html).not.toContain("keyword_stop,");
  });
});
