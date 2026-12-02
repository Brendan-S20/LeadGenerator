import { describe, expect, it } from "vitest";
import { CALL_TRACKING_LIVE } from "@/app/_lib/call-tracking/flag";
import { memorySms } from "@/lib/providers/db/sms";
import { smsWebhookDeps } from "./route-handler";
import { subaccountTokenLookup } from "./wiring";

/** Issue #12 / #68: the production routes look up a client subaccount's token, only for a tenant's open account. */

const SUB = "AC" + "b".repeat(32);
const STRANGER = "AC" + "c".repeat(32);
const SUB_TOKEN = "fake-sub-token-0123456789ab";

function tokens() {
  const asked: string[] = [];
  return {
    asked,
    async authToken(sid: string) {
      asked.push(sid);
      return SUB_TOKEN;
    },
  };
}

describe("subaccountTokenLookup", () => {
  it("call tracking is off on main, so the production lookup asks Twilio nothing", () => {
    expect(CALL_TRACKING_LIVE).toBe(false);
  });

  it("the texting routes' deps carry the lookup", () => {
    expect(typeof smsWebhookDeps().subaccountToken).toBe("function");
  });

  it("answers the token for a tenant's open subaccount", async () => {
    const sms = memorySms();
    await sms.createAccount("kent-plumbing", { subaccountSid: SUB, at: new Date("2026-11-01T00:00:00Z") });
    const t = tokens();
    expect(await subaccountTokenLookup(() => sms, t)(SUB)).toBe(SUB_TOKEN);
    expect(t.asked).toEqual([SUB]);
  });

  it("asks nothing for a subaccount no tenant names", async () => {
    const t = tokens();
    expect(await subaccountTokenLookup(() => memorySms(), t)(STRANGER)).toBeNull();
    expect(t.asked).toHaveLength(0);
  });

  it("asks nothing for a closed account", async () => {
    const sms = memorySms();
    await sms.createAccount("kent-plumbing", { subaccountSid: SUB, at: new Date("2026-11-01T00:00:00Z") });
    await sms.closeAccount("kent-plumbing", new Date("2026-11-03T00:00:00Z"));
    const t = tokens();
    expect(await subaccountTokenLookup(() => sms, t)(SUB)).toBeNull();
    expect(t.asked).toHaveLength(0);
  });

  it("asks nothing when the store fails", async () => {
    const t = tokens();
    const broken = () => ({ accountBySubaccount: async () => Promise.reject(new Error("db down")) }) as never;
    expect(await subaccountTokenLookup(broken, t)(SUB)).toBeNull();
    expect(t.asked).toHaveLength(0);
  });
});
