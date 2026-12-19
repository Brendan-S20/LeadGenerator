import { describe, expect, it } from "vitest";
import { memorySms } from "@/lib/providers/db/sms";
import { fakeSmsRegistration, twilioSmsRegistration } from "@/lib/providers/telephony";
import { runCampaignStatusRefresh } from "./campaign-status";

const AT = new Date("2026-12-10T15:00:00Z");
const sub = (c: string) => `AC${c.repeat(32)}`;
/** Clients whose campaign is submitted and waiting on the carriers. */
async function waiting(slugs: string[]) {
  const sms = memorySms();
  const provider = fakeSmsRegistration();
  let n = 0;
  for (const slug of slugs) {
    await sms.createAccount(slug, { subaccountSid: sub("abcdef"[n++]!), at: AT });
    await sms.logStep(slug, { step: "campaign_submitted", target: `QE${String(n).repeat(32)}`, at: AT });
    await sms.setRegistration(slug, { status: "campaign_pending", at: AT });
  }
  return { sms, provider };
}

describe("daily campaign status read (#12)", () => {
  it("with texting off reads nothing and sends nothing", async () => {
    const w = await waiting(["a-plumbing"]);
    const run = await runCampaignStatusRefresh(["a-plumbing"], { sms: w.sms, provider: w.provider, live: false });
    expect(run).toEqual({ approved: [], rejected: [], pending: [], failed: [] });
    expect(w.provider.calls).toEqual([]);
    expect((await w.sms.account("a-plumbing"))?.registrationStatus).toBe("campaign_pending");
  });

  it("with the real adapter (which refuses every call) records a failure and changes nothing", async () => {
    const w = await waiting(["a-plumbing"]);
    const run = await runCampaignStatusRefresh(["a-plumbing"], { sms: w.sms, provider: twilioSmsRegistration(), live: true });
    expect(run.failed).toEqual(["a-plumbing"]);
    expect((await w.sms.account("a-plumbing"))?.registrationStatus).toBe("campaign_pending");
  });

  it("records approval, leaves a pending one, and never creates or resubmits anything", async () => {
    const w = await waiting(["a-plumbing"]);
    expect((await runCampaignStatusRefresh(["a-plumbing"], { sms: w.sms, provider: w.provider, live: true })).pending).toEqual(["a-plumbing"]);
    expect((await w.sms.account("a-plumbing"))?.registrationStatus).toBe("campaign_pending");
    w.provider.campaign = { status: "approved" };
    expect((await runCampaignStatusRefresh(["a-plumbing"], { sms: w.sms, provider: w.provider, live: true })).approved).toEqual(["a-plumbing"]);
    expect((await w.sms.account("a-plumbing"))?.registrationStatus).toBe("approved");
    expect(w.provider.calls.every((c) => c === "campaignStatus")).toBe(true);
  });

  it("records a rejection with its reason, and a rerun does not ask again", async () => {
    const w = await waiting(["a-plumbing"]);
    w.provider.campaign = { status: "rejected", reason: "Opt-in wording unclear" };
    expect((await runCampaignStatusRefresh(["a-plumbing"], { sms: w.sms, provider: w.provider, live: true })).rejected).toEqual(["a-plumbing"]);
    expect(await w.sms.account("a-plumbing")).toMatchObject({ registrationStatus: "rejected", rejectionReason: "Opt-in wording unclear" });
    w.provider.calls.length = 0;
    await runCampaignStatusRefresh(["a-plumbing"], { sms: w.sms, provider: w.provider, live: true });
    expect(w.provider.calls).toEqual([]);
  });

  it("one client failing does not stop the next", async () => {
    const w = await waiting(["a-plumbing", "b-plumbing"]);
    w.provider.campaign = { status: "approved" };
    const realStatus = w.provider.campaignStatus.bind(w.provider);
    let first = true;
    w.provider.campaignStatus = async (args) => {
      if (first) {
        first = false;
        throw new Error("carrier down");
      }
      return realStatus(args);
    };
    const run = await runCampaignStatusRefresh(["a-plumbing", "b-plumbing"], { sms: w.sms, provider: w.provider, live: true });
    expect(run.failed).toEqual(["a-plumbing"]);
    expect(run.approved).toEqual(["b-plumbing"]);
  });

  it("skips a client that is not waiting on a campaign without asking the carrier", async () => {
    const sms = memorySms();
    const provider = fakeSmsRegistration();
    await sms.createAccount("new-plumbing", { subaccountSid: sub("c"), at: AT });
    const run = await runCampaignStatusRefresh(["new-plumbing", "no-account"], { sms, provider, live: true });
    expect(run).toEqual({ approved: [], rejected: [], pending: [], failed: [] });
    expect(provider.calls).toEqual([]);
  });
});
