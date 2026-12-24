import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { GBP_ENABLED } from "@/app/_lib/gbp/flag";
import { disconnectManager, pollManagerInvitations, removalDueBy, retryManagerRemovals } from "@/app/_lib/gbp/manager";
import { memoryGbpStore, type GbpStore } from "@/app/_lib/gbp/store";
import { connectedManager, namesOf, REF, SLUG, growthPlan } from "@/app/_lib/gbp/testing";
import { renderMail, sendProblemOf, type EmailMessage } from "@/lib/providers/email";
import {
  businessDaysAfter,
  defaultGbpManagerRouteDeps,
  GBP_REMOVAL_ALERT_BUSINESS_DAYS,
  gbpManagerStatusOf,
  handleGbpManagerCron,
  removalCauseOf,
  runGbpManager,
  type GbpManagerRouteDeps,
} from "./handler";

/**
 * `GET /api/cron/gbp-manager` (issue #64, compliance finding 3 on PR #199):
 * the daily poller, removal retry and 5-business-day ops alert. Google is the
 * fakes from `gbp/testing.ts` throughout; the live adapters are replaced by
 * a counter that fails the test if anything builds them. No real alert is
 * sent: the sender is an in-memory recorder.
 */

const live = vi.hoisted(() => ({ built: 0 }));
vi.mock("@/app/_lib/gbp/wiring", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/app/_lib/gbp/wiring")>();
  return {
    ...original,
    liveManagerAdapters: () => {
      live.built += 1;
      throw new Error("no test reaches Google");
    },
  };
});

const INBOX = "ops@thenorth.example";
const ENV = { CRON_SECRET: "c".repeat(32), OPS_ALERT_TO: INBOX };
const AUTH = `Bearer ${ENV.CRON_SECRET}`;
/** Monday. Five business days later is Monday 2026-11-23; INV-5's seven is Wednesday 2026-11-25. */
const REQUESTED = new Date("2026-11-16T15:00:00.000Z");

function recorder() {
  const sent: EmailMessage[] = [];
  let fail = false;
  return {
    sent,
    failNext: () => (fail = true),
    sender: () => ({
      async send(m: EmailMessage) {
        if (fail) {
          fail = false;
          throw new Error("upstream");
        }
        sent.push(m);
      },
    }),
  };
}

function deps(patch: Partial<GbpManagerRouteDeps> & { at?: Date } = {}): GbpManagerRouteDeps & { stores: number; lines: string[] } {
  const make = patch.store ?? (() => null);
  const lines: string[] = [];
  const at = patch.at ?? new Date("2026-11-17T07:40:00.000Z");
  const d = {
    ...defaultGbpManagerRouteDeps(),
    env: ENV,
    backend: () => "postgres" as const,
    now: () => at,
    sender: () => null,
    log: (l: string) => lines.push(l),
    ...patch,
    lines,
    stores: 0,
    store: () => {
      d.stores += 1;
      return make();
    },
  };
  return d;
}

/** A tenant whose owner disconnected at `REQUESTED` while Google refused our removal, plus deps that drive the fake Google. */
async function pendingRemoval() {
  const { store, google } = await connectedManager({ now: new Date("2026-11-09T15:00:00Z") });
  google.manager.failNext("removeManager", "unavailable");
  await disconnectManager(SLUG, { store, adapters: google.adapters, now: () => REQUESTED });
  expect(await store.latestInvite(SLUG)).toMatchObject({ state: "accepted", removeRequestedAt: REQUESTED, lastFailure: "remove_failed" });
  const fakeGoogle: Pick<GbpManagerRouteDeps, "poll" | "retry"> = {
    poll: (s, now) => pollManagerInvitations({ enabled: true, store: s, now, adapters: google.adapters, businessNameOf: namesOf(), planOf: growthPlan }),
    retry: (s, now) => retryManagerRemovals({ store: s, now, adapters: google.adapters }),
  };
  return { store, google, fakeGoogle };
}

beforeEach(() => {
  live.built = 0;
});

describe("gbp manager cron: auth and backend", () => {
  it("refuses without the bearer secret, or with CRON_SECRET unset, before building a store", async () => {
    const d = deps({ store: () => memoryGbpStore() });
    expect((await handleGbpManagerCron(null, d)).status).toBe(404);
    expect((await handleGbpManagerCron("Bearer wrong", d)).status).toBe(404);
    const unset = deps({ env: {}, store: () => memoryGbpStore() });
    expect((await handleGbpManagerCron(AUTH, unset)).status).toBe(404);
    expect(d.stores + unset.stores).toBe(0);
  });

  it("files mode is a 200 that does nothing", async () => {
    const d = deps({ backend: () => "files", store: () => memoryGbpStore() });
    const res = await handleGbpManagerCron(AUTH, d);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "files_backend" });
    expect(d.stores).toBe(0);
  });

  it("postgres mode with no store fails closed with a 500, for withCronAlert", async () => {
    const res = await handleGbpManagerCron(AUTH, deps());
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ status: "no_store" });
  });
});

describe("gbp manager cron: the production poll and retry while GBP_ENABLED is false", () => {
  it("the flag is false in code", () => {
    expect(GBP_ENABLED).toBe(false);
  });

  it("polls as disabled, retries nothing, alerts nothing, and never builds the live Google adapters", async () => {
    const rec = recorder();
    const store = memoryGbpStore();
    const res = await handleGbpManagerCron(AUTH, deps({ store: () => store, sender: rec.sender }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      status: "ran",
      poll: { status: "disabled" },
      retry: { status: "retried", removed: 0, failed: 0 },
      alert: { status: "none_pending" },
    });
    expect(live.built).toBe(0);
    expect(rec.sent).toEqual([]);
  });

  it("with an open invitation the production poller still answers disabled and calls no one", async () => {
    const { store } = await pendingRemovalStoreWithOpenInvite();
    const out = await runGbpManager(deps({ store: () => store }));
    expect(out).toMatchObject({ status: "ran", poll: { status: "disabled" } });
    expect(live.built).toBe(0);
  });
});

describe("gbp manager cron: the gbp_removal_pending ruling (SIC, Dec 2, 2026)", () => {
  it("with GBP_ENABLED false and a pending removal, the alert goes to OPS_ALERT_TO only, no tenant mail, and the poller calls no Google", async () => {
    expect(GBP_ENABLED).toBe(false);
    const { store, google, fakeGoogle } = await pendingRemoval();
    const rec = recorder();
    const at = new Date("2026-11-23T07:40:00.000Z");
    google.manager.failNext("removeManager", "unavailable");
    const builtBefore = google.built();
    // The production poll (no `enabled`, no adapters): only the flag decides. The retry uses the fakes so the row stays pending.
    const d = deps({ store: () => store, sender: rec.sender, at, retry: fakeGoogle.retry });
    const res = await handleGbpManagerCron(AUTH, d);
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(JSON.parse(body)).toEqual({
      status: "ran",
      poll: { status: "disabled" },
      retry: { status: "retried", removed: 0, failed: 1 },
      alert: { status: "sent", count: 1 },
    });

    // The poller made no Google call: no live adapter built (so no manager token read), no HTTP.
    expect(live.built).toBe(0);
    expect(google.http).toEqual([]);
    // Only the retry (INV-5, not behind the flag) touched the fake Google, once.
    expect(google.built() - builtBefore).toBe(1);

    // One internal ops alert, to OPS_ALERT_TO only. No tenant mail built or sent.
    expect(rec.sent).toHaveLength(1);
    for (const m of rec.sent) {
      expect(m.to).toBe(INBOX);
      expect(m.template).toBe("ops_alert");
      expect(Object.keys(m).sort()).toEqual(["data", "template", "to"]);
    }
    expect(rec.sent[0]!.data).toMatchObject({ kind: "gbp_removal_pending", count: 1 });
    const { text } = renderMail(rec.sent[0]!);
    expect(text).not.toContain(REF.locationId);
    expect(text).not.toMatch(/accounts\/\d|locations\/\d|invitations\//);

    // The cron body is counts and status words only: no slug, Google id or address.
    expect(body).not.toContain(SLUG);
    expect(body).not.toContain(REF.locationId);
    expect(body).not.toMatch(/@|accounts\/|locations\/|invitations\//);
  });
});

async function pendingRemovalStoreWithOpenInvite(): Promise<{ store: GbpStore }> {
  const store = memoryGbpStore();
  await store.saveInvite({ tenantSlug: SLUG, invitedBy: "owner:acct_owner", invitedAt: REQUESTED });
  return { store };
}

describe("gbp manager cron: removal retry and the 5-business-day alert (compliance finding 3)", () => {
  it("before 5 business days a failed retry is counted, not alerted, and the run is a 200", async () => {
    const { store, google, fakeGoogle } = await pendingRemoval();
    const rec = recorder();
    google.manager.failNext("removeManager", "unavailable");
    const d = deps({ store: () => store, sender: rec.sender, at: new Date("2026-11-20T07:40:00.000Z"), ...fakeGoogle });
    const out = await runGbpManager(d);
    expect(out).toMatchObject({ retry: { status: "retried", removed: 0, failed: 1 }, alert: { status: "none_pending" } });
    expect(gbpManagerStatusOf(out)).toBe(200);
    expect(rec.sent).toEqual([]);
    expect(google.http).toEqual([]);
  });

  it("at 5 business days, still unconfirmed after the retry, one ops_alert goes to OPS_ALERT_TO with identifiers and times only", async () => {
    const { store, google, fakeGoogle } = await pendingRemoval();
    const rec = recorder();
    const at = new Date("2026-11-23T07:40:00.000Z");
    google.manager.failNext("removeManager", "unavailable");
    const res = await handleGbpManagerCron(AUTH, deps({ store: () => store, sender: rec.sender, at, ...fakeGoogle }));
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(JSON.parse(body)).toMatchObject({ retry: { failed: 1 }, alert: { status: "sent", count: 1 } });
    expect(body).not.toContain(SLUG);
    expect(body).not.toContain(REF.locationId);

    expect(rec.sent).toHaveLength(1);
    const message = rec.sent[0]!;
    expect(message).toEqual({
      to: INBOX,
      template: "ops_alert",
      data: { kind: "gbp_removal_pending", checkedAt: at, thresholdBusinessDays: 5, count: 1, rows: [{ slug: SLUG, cause: "removal_requested", requestedAt: REQUESTED, dueBy: removalDueBy(REQUESTED) }] },
    });
    expect(sendProblemOf(message, ENV)).toBeNull();
    const { subject, text } = renderMail(message);
    expect(subject).toBe("CustomerReady ops alert: 1 Business Profile removal not confirmed after 5 business days");
    expect(text).toContain(`${SLUG} | removal_requested | ${REQUESTED.toISOString()} | 2026-11-25`);
    expect(text).not.toContain(REF.locationId);
  });

  it("a failed access check is listed as access_check:<reason>, and the alert never says the owner asked", async () => {
    const { store, fakeGoogle } = await pendingRemoval();
    const invite = (await store.latestInvite(SLUG))!;
    // What completeAcceptance records when verifyManagerAccess refuses and removeManager fails: no owner asked.
    await store.updateInvite(invite.id, { state: "declined", declinedAt: REQUESTED, declineReason: "no_owner" });
    const declined = (await store.latestInvite(SLUG))!;
    expect(declined).toMatchObject({ state: "declined", declineReason: "no_owner", removeRequestedAt: REQUESTED, lastFailure: "remove_failed" });
    expect(removalCauseOf(declined)).toBe("access_check:no_owner");
    expect(removalCauseOf(invite)).toBe("removal_requested");

    const rec = recorder();
    const at = new Date("2026-11-23T07:40:00.000Z");
    const res = await handleGbpManagerCron(AUTH, deps({ store: () => store, sender: rec.sender, at, ...fakeGoogle, retry: async () => ({ removed: 0, failed: 1 }) }));
    expect(JSON.parse(await res.text())).toMatchObject({ alert: { status: "sent", count: 1 } });
    const message = rec.sent[0]!;
    expect((message.data as unknown as { rows: unknown[] }).rows).toEqual([{ slug: SLUG, cause: "access_check:no_owner", requestedAt: REQUESTED, dueBy: removalDueBy(REQUESTED) }]);
    expect(sendProblemOf(message, ENV)).toBeNull();
    const { subject, text } = renderMail(message);
    expect(text).toContain(`${SLUG} | access_check:no_owner | ${REQUESTED.toISOString()} | 2026-11-25`);
    expect(`${subject}\n${text}`).not.toMatch(/owner asked/i);
    expect(`${subject}\n${text}`).not.toMatch(/when the owner asked/i);
    expect(text).not.toMatch(/revoked/i);
  });

  it("repeats each day until Google confirms, then the retry clears it and nothing is sent", async () => {
    const { store, google, fakeGoogle } = await pendingRemoval();
    const rec = recorder();
    google.manager.failNext("removeManager", "unavailable");
    await runGbpManager(deps({ store: () => store, sender: rec.sender, at: new Date("2026-11-23T07:40:00Z"), ...fakeGoogle }));
    google.manager.failNext("removeManager", "unavailable");
    await runGbpManager(deps({ store: () => store, sender: rec.sender, at: new Date("2026-11-24T07:40:00Z"), ...fakeGoogle }));
    expect(rec.sent).toHaveLength(2);
    const out = await runGbpManager(deps({ store: () => store, sender: rec.sender, at: new Date("2026-11-25T07:40:00Z"), ...fakeGoogle }));
    expect(out).toMatchObject({ retry: { removed: 1, failed: 0 }, alert: { status: "none_pending" } });
    expect(rec.sent).toHaveLength(2);
    expect(await store.latestInvite(SLUG)).toMatchObject({ state: "removed" });
  });

  it("an alert that cannot reach ops fails the run: no OPS_ALERT_TO, no sender, a failed send", async () => {
    for (const make of [
      (f: Pick<GbpManagerRouteDeps, "poll" | "retry">, store: GbpStore) => deps({ store: () => store, env: { CRON_SECRET: ENV.CRON_SECRET }, sender: recorder().sender, at: new Date("2026-11-23T07:40:00Z"), ...f }),
      (f: Pick<GbpManagerRouteDeps, "poll" | "retry">, store: GbpStore) => deps({ store: () => store, at: new Date("2026-11-23T07:40:00Z"), ...f }),
      (f: Pick<GbpManagerRouteDeps, "poll" | "retry">, store: GbpStore) => {
        const rec = recorder();
        rec.failNext();
        return deps({ store: () => store, sender: rec.sender, at: new Date("2026-11-23T07:40:00Z"), ...f });
      },
    ]) {
      const { store, google, fakeGoogle } = await pendingRemoval();
      google.manager.failNext("removeManager", "unavailable");
      const d = make(fakeGoogle, store);
      const res = await handleGbpManagerCron(AUTH, d);
      expect(res.status).toBe(500);
      expect(["no_recipient", "no_sender", "send_failed"]).toContain((await res.json()).alert.status);
      expect(d.lines.join("\n")).not.toContain(SLUG);
    }
  });

  it("a thrown poll is a 500, and the retry and the alert still run", async () => {
    const { store, google, fakeGoogle } = await pendingRemoval();
    const rec = recorder();
    google.manager.failNext("removeManager", "unavailable");
    const out = await runGbpManager(
      deps({ store: () => store, sender: rec.sender, at: new Date("2026-11-23T07:40:00Z"), ...fakeGoogle, poll: async () => Promise.reject(new TypeError("boom")) }),
    );
    expect(out).toMatchObject({ poll: { status: "failed", error: "TypeError" }, retry: { failed: 1 }, alert: { status: "sent" } });
    expect(gbpManagerStatusOf(out)).toBe(500);
  });
});

describe("gbp manager cron: dates and schedule", () => {
  it("5 business days skip the weekend, and INV-5's seven are unchanged", () => {
    expect(GBP_REMOVAL_ALERT_BUSINESS_DAYS).toBe(5);
    expect(businessDaysAfter(REQUESTED, 5).toISOString()).toBe("2026-11-23T00:00:00.000Z");
    expect(businessDaysAfter(new Date("2026-11-13T20:00:00Z"), 5).toISOString()).toBe("2026-11-20T00:00:00.000Z");
    expect(removalDueBy(REQUESTED).toISOString().slice(0, 10)).toBe("2026-11-25");
    expect(businessDaysAfter(REQUESTED, 7).getTime()).toBe(removalDueBy(REQUESTED).getTime());
  });

  it("vercel.json schedules the route once a day", () => {
    const config = JSON.parse(readFileSync(join(process.cwd(), "vercel.json"), "utf8")) as { crons: { path: string; schedule: string }[] };
    const entry = config.crons.find((c) => c.path === "/api/cron/gbp-manager");
    expect(entry?.schedule).toMatch(/^\d{1,2} \d{1,2} \* \* \*$/);
  });

  it("the route wraps the handler in withCronAlert", () => {
    const route = readFileSync(join(process.cwd(), "src/app/api/cron/gbp-manager/route.ts"), "utf8");
    expect(route).toContain('withCronAlert("/api/cron/gbp-manager"');
  });
});

describe("gbp manager cron: open profile writes (issue #64)", () => {
  const base = { store: () => memoryGbpStore() };

  it("answers 500 while a write is unclear or was dropped, and 500 when the check fails", async () => {
    for (const writes of [async () => ({ recorded: 0, dropped: 0, unclear: 1 }), async () => ({ recorded: 0, dropped: 1, unclear: 0 }), async () => Promise.reject(new Error("db"))]) {
      expect((await handleGbpManagerCron(AUTH, deps({ ...base, writes }))).status).toBe(500);
    }
  });

  it("reports a settled write with a 200", async () => {
    const res = await handleGbpManagerCron(AUTH, deps({ ...base, writes: async () => ({ recorded: 1, dropped: 0, unclear: 0 }) }));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ writes: { recorded: 1 } });
  });
});
