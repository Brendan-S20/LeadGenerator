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
  const panel: ProfilePanelDeps = { enabled: true, noticeReady, store, gbp: () => gbp, attempts, planOf, inputsOf: async () => inputs(), notify: async () => {} };
  const controls: OwnerControlsDeps = { enabled: true, packOf: tradesPack, store, items: () => items, planOf, attempts };
  return { store, gbp, connection, items, attempts, drift, panel, controls, item: items.all()[0]! };
}

const open = (attempts: ProfileWriteAttemptStore, locationId: string, connectionId: string) =>
  attempts.open({ attemptId: "11111111-1111-4111-8111-111111111111", tenantSlug: SLUG, locationId, connectionId, grantId: "g", changes: [{ field: "hours", label: "Hours", after: "x" }], attemptedAt: NOW.toISOString() });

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

const checking = async (s: Awaited<ReturnType<typeof setup>>) => {
  const panel = await ownerProfileSyncView(SLUG, s.panel);
  const controls = (await ownerControlsView(SLUG, s.controls))!;
  return { panel: panel.kind === "preview" ? panel.checking === true : panel.kind, questions: controls.questions.map((q) => q.checking === true) };
};

describe("a profile change we could not confirm", () => {
  it("uses the approved words", () => {
    expect(PROFILE_CHANGE_UNCONFIRMED_LINE).toBe("We couldn't confirm that change reached your Google Business Profile. We won't send it again while we check. We check once a day. If your profile shows the change, we'll email you. If we find it isn't there, you can approve it again here later.");
  });

  it("is normal with no open record", async () => {
    expect(await checking(await setup())).toEqual({ panel: false, questions: [false] });
  });

  it("is marked on first load, and again after a refresh, while the record is open", async () => {
    const s = await setup();
    await open(s.attempts, s.connection.ref.locationId, s.connection.id);
    for (let load = 0; load < 2; load++) expect(await checking(s)).toEqual({ panel: true, questions: [true] });
  });

  it("returns to the normal screen once the record is settled", async () => {
    const s = await setup();
    await open(s.attempts, s.connection.ref.locationId, s.connection.id);
    await s.attempts.close(SLUG, "11111111-1111-4111-8111-111111111111");
    expect(await checking(s)).toEqual({ panel: false, questions: [false] });
  });

  it("leaves another location's record out of it", async () => {
    const s = await setup();
    await open(s.attempts, "another-location", s.connection.id);
    expect(await checking(s)).toEqual({ panel: false, questions: [false] });
  });

  it.each(["no_table", "a failed read"])("does not claim we are checking with %s", async (how) => {
    const s = await setup();
    s.attempts.check = async () => {
      if (how === "no_table") return "no_table";
      throw new Error("read failed");
    };
    expect(await checking(s)).toEqual({ panel: false, questions: [false] });
  });

  it("after answering a change question: the question comes back marked, with no 'try again later'", async () => {
    const s = await setup();
    dropTheWrite(s.gbp);
    const first = await decideDriftForOwner(SLUG, s.item.id, "approve", () => s.drift);
    expect(first).toEqual({ status: "refused", reason: "unsettled_write" });
    expect(await checking(s)).toEqual({ panel: true, questions: [true] });
    // Pressing again (an old page) is refused by the server, as before, and leads to the same screen.
    for (const decision of ["approve", "dismiss"]) {
      const again = await decideDriftForOwner(SLUG, s.item.id, decision, () => s.drift);
      expect(again).toEqual({ status: "refused", reason: "unsettled_write" });
      expect(answerPath("refused", "unsettled_write")).toBe("/account?tab=site#gbp-changes");
    }
    expect(s.gbp.writes).toEqual([]);
  });

  it("after the panel's approve button: the panel comes back marked and nothing is sent again", async () => {
    const s = await setup();
    const v = await ownerProfileSyncView(SLUG, s.panel);
    if (v.kind !== "preview") throw new Error("no preview");
    dropTheWrite(s.gbp);
    await expect(approveOwnerProfileSync(SLUG, v.planId, v.connectionId, s.panel)).rejects.toThrow("no answer");
    expect(await checking(s)).toEqual({ panel: true, questions: [true] });
    expect(await approveOwnerProfileSync(SLUG, v.planId, v.connectionId, s.panel)).toBe("refused");
  });

  it("keeps an error that left no open record as it was", async () => {
    const s = await setup();
    vi.spyOn(s.gbp, "updateInfo").mockImplementationOnce(async () => {
      throw new GbpError("invalid_request", "refused by Google");
    });
    await expect(decideDriftForOwner(SLUG, s.item.id, "approve", () => s.drift)).rejects.toThrow("refused by Google");
    expect(await checking(s)).toEqual({ panel: false, questions: [false] });
  });

  it("keeps the current text for every other refusal", () => {
    const failed = "/account?tab=site&gbp_q=failed#gbp-changes";
    for (const reason of ["no_connection", "not_command", "no_inputs", "no_consent", "revoked", "no_notice", "no_key", "no_record"] as const) {
      expect(answerPath("refused", reason)).toBe(failed);
    }
    expect(answerPath("unavailable")).toBe(failed);
  });

  it("is not reached by an answer that lands anyway: Google shows the change, so there is nothing to approve", async () => {
    const s = await setup();
    loseTheAnswer(s.gbp);
    await decideDriftForOwner(SLUG, s.item.id, "approve", () => s.drift);
    expect((await ownerProfileSyncView(SLUG, s.panel)).kind).toBe("matches");
    expect((await ownerControlsView(SLUG, s.controls))!.questions.map((q) => q.checking === true)).toEqual([true]);
  });
});
