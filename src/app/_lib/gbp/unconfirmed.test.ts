import { describe, expect, it, vi } from "vitest";
import { GbpError } from "@/lib/providers/gbp";
import { testFingerprint, tradesPack } from "@/app/_lib/gbp/testing";
import { answerPath } from "./answer-path";
import { memoryDriftItemStore, runDriftCheck, type DriftInputs, type DriftRunDeps } from "./drift";
import type { DriftDecideDeps } from "./drift-decide";
import { decideDriftForOwner } from "./drift-owner";
import { ownerControlsView, type OwnerControlsDeps } from "./owner-controls";
import { approveOwnerProfileSync, ownerProfileSyncView, type ProfilePanelDeps } from "./profile-panel";
import { memoryGbpStore } from "./store";
import { connectedManager, noticeReady, SLUG } from "./testing";
import { PROFILE_CHANGE_UNCONFIRMED_LINE } from "./unconfirmed-copy";
import { memoryProfileWriteAttemptStore, type ProfileWriteAttemptStore } from "./write-attempts";

/** A profile change we could not confirm: what the owner sees while the record is open. Fakes only. */

const NOW = new Date("2026-12-24T15:00:00Z");
const hours = { mon: "8:00-17:00", tue: "8:00-17:00", wed: "8:00-17:00", thu: "8:00-17:00", fri: "8:00-18:00", sat: "closed", sun: "closed" };
const inputs = (): DriftInputs => ({ facts: { phone: "313-555-0142", hours, serviceArea: [], services: [] } as unknown as DriftInputs["facts"], confirmed: new Set(["phone", "hours"]) });

async function setup() {
  const { store, gbp, connection } = await connectedManager({ store: memoryGbpStore(), now: NOW });
  const items = memoryDriftItemStore();
  const attempts = memoryProfileWriteAttemptStore();
  const planOf = async () => ({ state: "active", tier: "command" }) as const;
  const drift: DriftRunDeps & DriftDecideDeps = {
    enabled: true, noticeReady, store, gbp, items, attempts, now: () => NOW, fingerprint: testFingerprint,
    connections: async () => store.connections(SLUG), tierOf: async () => "command", inputsOf: async () => inputs(), notify: async () => {},
  };
  await runDriftCheck(drift);
  const panel: ProfilePanelDeps = { enabled: true, noticeReady, store, gbp: () => gbp, attempts, planOf, inputsOf: async () => inputs(), notify: async () => {}, now: () => NOW };
  const controls: OwnerControlsDeps = { enabled: true, packOf: tradesPack, store, items: () => items, planOf, attempts, now: () => NOW };
  return { store, gbp, connection, items, attempts, drift, panel, controls, item: items.all()[0]! };
}

const ATTEMPT = "11111111-1111-4111-8111-111111111111";
const ago = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000).toISOString();
const open = (s: Awaited<ReturnType<typeof setup>>, minutes: number, locationId = s.connection.ref.locationId) =>
  s.attempts.open({ attemptId: ATTEMPT, tenantSlug: SLUG, locationId, connectionId: s.connection.id, grantId: "g", changes: [{ field: "hours", label: "Hours", after: "x" }], attemptedAt: ago(minutes) });

/** The write leaves and the answer is lost. */
function loseTheAnswer(gbp: Awaited<ReturnType<typeof setup>>["gbp"]) {
  const update = gbp.updateInfo.bind(gbp);
  vi.spyOn(gbp, "updateInfo").mockImplementationOnce(async (input, opts) => {
    await update(input, opts);
    throw new GbpError("unavailable", "no answer");
  });
}

/** Google keeps showing the old values, so the change and the button would otherwise come back. */
function dropTheWrite(gbp: Awaited<ReturnType<typeof setup>>["gbp"]) {
  vi.spyOn(gbp, "updateInfo").mockImplementationOnce(async () => {
    throw new GbpError("unavailable", "no answer");
  });
}

/** "normal": button. "quiet": no button, no message. "message": no button, the approved words. */
const state = (v: { checking?: true; unconfirmed?: true }) => (v.unconfirmed ? (v.checking ? "message" : "message with a button") : v.checking ? "quiet" : "normal");

/** What the owner sees. `lost` is what the address says they just came back from. */
const screens = async (s: Awaited<ReturnType<typeof setup>>, lost: { panel?: boolean; item?: string } = {}) => {
  const panel = await ownerProfileSyncView(SLUG, s.panel, false, lost.panel);
  const controls = (await ownerControlsView(SLUG, s.controls, undefined, lost.item))!;
  return { panel: panel.kind === "preview" ? state(panel) : panel.kind, questions: controls.questions.map(state) };
};
const NORMAL = { panel: "normal", questions: ["normal"] };
const QUIET = { panel: "quiet", questions: ["quiet"] };
const MESSAGE = { panel: "message", questions: ["message"] };

describe("a profile change we could not confirm", () => {
  it("uses the approved words", () => {
    expect(PROFILE_CHANGE_UNCONFIRMED_LINE).toBe("We couldn't confirm that change reached your Google Business Profile. We won't send it again while we check. We check once a day. If your profile shows the change, we'll email you. If we find it isn't there, you can approve it again here later.");
  });

  it("is normal with no open record", async () => {
    expect(await screens(await setup())).toEqual(NORMAL);
  });

  it("in flight: no button and no message", async () => {
    const s = await setup();
    await open(s, 9);
    for (let load = 0; load < 2; load++) expect(await screens(s)).toEqual(QUIET);
  });

  it("accepted by Google with only our records owed: no button and no message, however old", async () => {
    const s = await setup();
    await open(s, 60);
    await s.attempts.confirm(SLUG, ATTEMPT, ago(59));
    expect(await screens(s)).toEqual(QUIET);
    expect(await screens(s, { panel: true, item: s.item.id })).toEqual(QUIET);
  });

  it("10 minutes old and unconfirmed: the message, on first load and after a refresh", async () => {
    const s = await setup();
    await open(s, 10);
    for (let load = 0; load < 2; load++) expect(await screens(s)).toEqual(MESSAGE);
  });

  it("returns to the normal screen once the record is settled", async () => {
    const s = await setup();
    await open(s, 60);
    await s.attempts.close(SLUG, ATTEMPT);
    expect(await screens(s)).toEqual(NORMAL);
  });

  it("leaves a second location's record out of it", async () => {
    const s = await setup();
    await open(s, 60, "another-location");
    expect(await screens(s, { panel: true, item: s.item.id })).toEqual(NORMAL);
  });

  it("an edited or old address with no open record shows nothing", async () => {
    expect(await screens(await setup(), { panel: true, item: (await setup()).item.id })).toEqual(NORMAL);
    const s = await setup();
    expect(await screens(s, { panel: true, item: s.item.id })).toEqual(NORMAL);
  });

  it("does not claim we are checking when the record cannot be read", async () => {
    const s = await setup();
    await open(s, 60);
    s.attempts.read = async () => {
      throw new Error("read failed");
    };
    expect(await screens(s, { panel: true, item: s.item.id })).toEqual(NORMAL);
  });

  it("lost answer straight after answering a change question: the message, only on the return from it", async () => {
    const s = await setup();
    dropTheWrite(s.gbp);
    const first = await decideDriftForOwner(SLUG, s.item.id, "approve", () => s.drift);
    expect(first).toEqual({ status: "lost_answer" });
    expect(answerPath("lost_answer")).toBe("/account?tab=site&gbp_q=checking#gbp-changes");
    expect(await screens(s, { item: s.item.id })).toEqual({ panel: "quiet", questions: ["message"] });
    expect(await screens(s)).toEqual(QUIET);
    // A second press is refused by the server, as before, and is not a lost answer: the send may be live.
    for (const decision of ["approve", "dismiss"]) {
      expect(await decideDriftForOwner(SLUG, s.item.id, decision, () => s.drift)).toEqual({ status: "refused", reason: "unsettled_write" });
    }
    expect(answerPath("refused", "unsettled_write")).toBe("/account?tab=site#gbp-changes");
    expect(s.gbp.writes).toEqual([]);
  });

  it("a press that fails while someone else's send is live is not a lost answer", async () => {
    const s = await setup();
    await open(s, 0);
    vi.spyOn(s.gbp, "getLocation").mockRejectedValueOnce(new GbpError("unavailable", "no answer"));
    await expect(decideDriftForOwner(SLUG, s.item.id, "approve", () => s.drift)).rejects.toThrow("no answer");
  });

  it("lost answer straight after the panel's approve button: the message, and nothing is sent again", async () => {
    const s = await setup();
    const v = await ownerProfileSyncView(SLUG, s.panel);
    if (v.kind !== "preview") throw new Error("no preview");
    dropTheWrite(s.gbp);
    expect(await approveOwnerProfileSync(SLUG, v.planId, v.connectionId, s.panel)).toBe("lost_answer");
    expect(await screens(s, { panel: true })).toEqual({ panel: "message", questions: ["quiet"] });
    expect(await screens(s)).toEqual(QUIET);
    expect(await approveOwnerProfileSync(SLUG, v.planId, v.connectionId, s.panel)).toBe("refused");
  });

  it("keeps an error that left no open record as it was", async () => {
    const s = await setup();
    vi.spyOn(s.gbp, "updateInfo").mockImplementationOnce(async () => {
      throw new GbpError("invalid_request", "refused by Google");
    });
    await expect(decideDriftForOwner(SLUG, s.item.id, "approve", () => s.drift)).rejects.toThrow("refused by Google");
    expect(await screens(s)).toEqual(NORMAL);
  });

  it("keeps the current text for every other refusal", () => {
    const failed = "/account?tab=site&gbp_q=failed#gbp-changes";
    for (const reason of ["no_connection", "not_command", "no_inputs", "no_consent", "revoked", "no_notice", "no_key", "no_record"] as const) {
      expect(answerPath("refused", reason)).toBe(failed);
    }
    expect(answerPath("unavailable")).toBe(failed);
  });

  it("an answer lost after the change landed: the panel already matches", async () => {
    const s = await setup();
    loseTheAnswer(s.gbp);
    await decideDriftForOwner(SLUG, s.item.id, "approve", () => s.drift);
    expect(await screens(s, { item: s.item.id })).toEqual({ panel: "matches", questions: ["message"] });
  });
});
