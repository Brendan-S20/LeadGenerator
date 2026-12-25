import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { EmailMessage } from "@/lib/providers/email";
import { renderMail } from "@/lib/providers/email/smtp";
import { sendProblemOf } from "@/lib/providers/email/validate";
import { alertProductionError, defaultErrorAlertDeps, ERROR_ALERT_SCOPED_CEILING, withCronAlert, type ErrorAlertDeps, type ErrorAlertInput } from "./error-alert";

/**
 * Issue #57: one ops alert per failure kind per hour, on a Vercel deployment
 * only, carrying the route, the time in Eastern and no customer data beyond
 * the tenant slug.
 */

const AT = new Date("2026-10-23T18:30:00.000Z");
const ENV = { VERCEL_ENV: "preview", OPS_ALERT_TO: "ops@example.com" };

function harness(env: Record<string, string | undefined> = ENV) {
  const sent: EmailMessage[] = [];
  const taken = new Set<string>();
  const logs: string[] = [];
  const deps: ErrorAlertDeps = {
    env,
    now: () => AT,
    // The real slot is insert-if-absent per kind per hour; this is the same rule in memory.
    slot: async (failure, now) => {
      const key = `${failure}:${Math.floor(now.getTime() / 3_600_000)}`;
      if (taken.has(key)) return { ok: false, reason: "rate_limited" };
      taken.add(key);
      return { ok: true };
    },
    sender: () => ({ send: async (m) => void sent.push(m) }),
    log: (line) => void logs.push(line),
  };
  return { deps, sent, logs };
}

describe("alertProductionError", () => {
  it("sends one alert per failure kind per hour, whatever the loop does", async () => {
    const { deps, sent } = harness();
    for (let i = 0; i < 50; i += 1) await alertProductionError({ failure: "stripe_webhook", route: "/api/billing/stripe", error: new TypeError("x") }, deps);
    expect(sent).toHaveLength(1);
    expect((await alertProductionError({ failure: "generation", route: "/sites/generate", slug: "alpha-roofing", error: "qa_failed" }, deps)).status).toBe("sent");
    expect(sent).toHaveLength(2);
  });

  it("carries the route, the time and the slug only, never an error message", async () => {
    const { deps, sent } = harness();
    await alertProductionError({ failure: "magic_link_email", route: "/email/customer", slug: "alpha-roofing", error: new Error("smtp said owner@alpha.test is over quota") }, deps);
    const message = sent[0]!;
    expect(message).toMatchObject({ to: "ops@example.com", template: "ops_alert" });
    expect(message.data).toEqual({ kind: "production_error", failure: "magic_link_email", route: "/email/customer", slug: "alpha-roofing", errorClass: "Error", at: AT });
    expect(sendProblemOf(message, ENV)).toBeNull();
    const { subject, text } = renderMail(message);
    expect(subject).toBe("CustomerReady ops alert: a sign-in email did not send");
    expect(text).toContain("Route: /email/customer");
    expect(text).toContain("Tenant: alpha-roofing");
    expect(text).toMatch(/When: Oct 23, 2026, 2:30:00\s?PM EDT/);
    expect(`${subject}${text}`).not.toContain("owner@alpha.test");
  });

  it("drops a slug that is not a tenant slug rather than sending it", async () => {
    const { deps, sent } = harness();
    await alertProductionError({ failure: "publish", route: "/publish", slug: "Owner Name <x@y>", error: "boom" }, deps);
    expect((sent[0]!.data as { slug: unknown }).slug).toBeNull();
  });

  it("sends nothing off a Vercel deployment, without a recipient or without a sender, and never throws", async () => {
    for (const env of [{ OPS_ALERT_TO: "ops@example.com" }, { VERCEL_ENV: "development", OPS_ALERT_TO: "ops@example.com" }]) {
      const { deps, sent } = harness(env);
      expect((await alertProductionError({ failure: "cron", route: "/api/cron/purge" }, deps)).status).toBe("not_deployed");
      expect(sent).toEqual([]);
    }
    const noTo = harness({ VERCEL_ENV: "production" });
    expect((await alertProductionError({ failure: "cron", route: "/api/cron/purge" }, noTo.deps)).status).toBe("no_recipient");
    const noSender = harness();
    expect((await alertProductionError({ failure: "cron", route: "/api/cron/purge" }, { ...noSender.deps, sender: () => null })).status).toBe("no_sender");
    const failing = harness();
    const outcome = await alertProductionError({ failure: "cron", route: "/api/cron/purge" }, { ...failing.deps, sender: () => ({ send: async () => Promise.reject(new Error("smtp down")) }) });
    expect(outcome).toEqual({ status: "send_failed", error: "Error" });
  });

  it("an alert that cannot send does not spend the hour", async () => {
    const { deps, sent } = harness();
    await alertProductionError({ failure: "unpublish", route: "/publish/unpublish" }, { ...deps, sender: () => null });
    await alertProductionError({ failure: "unpublish", route: "/publish/unpublish" }, deps);
    expect(sent).toHaveLength(1);
  });
});

describe("scoped alerts (the unmatched refund), on the real throttle", () => {
  async function onDisk(run: (send: (scope: string, reason: string, at?: Date) => Promise<string>, sent: EmailMessage[]) => Promise<void>) {
    const dir = await mkdtemp(join(tmpdir(), "throttle-"));
    vi.stubEnv("NORTHLIGHT_THROTTLE_DIR", dir);
    try {
      const { deps, sent } = harness();
      await run(async (scope, reason, at = AT) => (await alertProductionError(
        { failure: "shop_refund_unmatched", route: "/api/shop/stripe-connect", slug: scope, scope, eventId: `evt_${scope.replace("-", "_")}`, error: reason },
        { ...deps, now: () => at, slot: defaultErrorAlertDeps().slot },
      )).status, sent);
    } finally {
      vi.unstubAllEnvs();
      await rm(dir, { recursive: true, force: true });
    }
  }

  it("one shop or reason does not silence another, and a repeat waits for the next hour", () =>
    onDisk(async (send) => {
      expect(await send("alpha-roofing", "not_our_checkout")).toBe("sent");
      expect(await send("alpha-roofing", "not_our_checkout")).toBe("throttled");
      expect(await send("alpha-roofing", "retries_ended")).toBe("sent");
      expect(await send("beta-bakery", "not_our_checkout")).toBe("sent");
      expect(await send("alpha-roofing", "not_our_checkout", new Date(AT.getTime() + 3_600_000))).toBe("sent");
    }));

  it("stops at the ceiling for one reason however many shops there are", () =>
    onDisk(async (send, sent) => {
      for (let i = 0; i < ERROR_ALERT_SCOPED_CEILING + 5; i += 1) await send(`shop-${i}`, "not_our_checkout");
      expect(sent).toHaveLength(ERROR_ALERT_SCOPED_CEILING);
      expect(await send("alpha-roofing", "retries_ended")).toBe("sent");
    }));

  it("names the Stripe event to resend, and passes the send gate", () =>
    onDisk(async (send, sent) => {
      await send("alpha-roofing", "retries_ended");
      expect(renderMail(sent[0]!).text).toContain("Stripe event: evt_alpha_roofing");
      expect(sendProblemOf(sent[0]!, ENV)).toBeNull();
    }));
});

describe("withCronAlert", () => {
  const record = () => {
    const calls: ErrorAlertInput[] = [];
    return { calls, alert: async (input: ErrorAlertInput) => void calls.push(input) };
  };

  it("passes a 200 through with no alert, and the cron secret's 404 refusal too", async () => {
    const { calls, alert } = record();
    expect((await withCronAlert("/api/cron/purge", async () => new Response("ok"), alert)).status).toBe(200);
    expect((await withCronAlert("/api/cron/purge", async () => new Response(null, { status: 404 }), alert)).status).toBe(404);
    expect(calls).toEqual([]);
  });

  it("alerts on any other status, answering unchanged, and on a throw, thrown again", async () => {
    const { calls, alert } = record();
    expect((await withCronAlert("/api/cron/leads-purge", async () => new Response(null, { status: 503 }), alert)).status).toBe(503);
    await expect(withCronAlert("/api/cron/purge", async () => Promise.reject(new RangeError("x")), alert)).rejects.toThrow(RangeError);
    expect(calls).toEqual([
      { failure: "cron", route: "/api/cron/leads-purge", error: "http_503" },
      { failure: "cron", route: "/api/cron/purge", error: expect.any(RangeError) },
    ]);
  });
});

describe("every cron route is wrapped", () => {
  it("each route.ts under src/app/api/cron answers through withCronAlert with its own path", async () => {
    const { readdirSync, readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const dir = join(process.cwd(), "src/app/api/cron");
    const names = readdirSync(dir).filter((n) => !n.includes("."));
    expect(names.length).toBeGreaterThanOrEqual(5);
    for (const name of names) expect(readFileSync(join(dir, name, "route.ts"), "utf8"), name).toContain(`withCronAlert("/api/cron/${name}"`);
  });
});
