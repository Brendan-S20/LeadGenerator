import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { fakeDb } from "@/lib/providers/db";
import type { EmailMessage } from "@/lib/providers/email";
import { sendProblemOf } from "@/lib/providers/email/validate";
import { runIntakePurge, type IntakePurgeOutcome, type IntakePurgeReason } from "@/app/_lib/intake/retention";
import { handleIntakePurgeCron, type IntakePurgeRouteDeps } from "./handler";

/**
 * `GET /api/cron/intake-purge` (issue #39): the daily request retention purge
 * behind CRON_SECRET. Status words and counts only. A refused run (no DELETE
 * grant) or a failed one sends the `intake_purge_unfinished` ops alert built
 * here, and answers 500 so the cron log marks it. Files mode is a 200 that
 * deletes nothing.
 */

const ENV = { CRON_SECRET: "c".repeat(32), OPS_ALERT_TO: "ops@thenorth.example" };
const AUTH = `Bearer ${ENV.CRON_SECRET}`;
const NOW = new Date("2026-10-18T04:45:00.000Z");

type Purge = (alert: (reason: IntakePurgeReason, checkedAt: Date) => Promise<boolean>) => Promise<IntakePurgeOutcome>;

function deps(purge: Purge, patch: Partial<IntakePurgeRouteDeps> = {}) {
  const sent: EmailMessage[] = [];
  const d: IntakePurgeRouteDeps = {
    env: ENV,
    purge,
    sender: (env) => ({
      async send(m) {
        const problem = sendProblemOf(m, env);
        if (problem) throw Object.assign(new Error(problem.message), { name: "EmailError", kind: problem.kind });
        sent.push(m);
      },
    }),
    ...patch,
  };
  return { d, sent };
}

/** The real purge over a fake db with the grant missing on `revoked`. */
const overFake =
  (revoked: ReadonlyArray<"interest" | "tradeIntake">): Purge =>
  (alert) =>
    runIntakePurge({ backend: "postgres", db: () => fakeDb({ now: () => NOW, deleteRevoked: revoked }), now: () => NOW, alert });

describe("intake purge cron", () => {
  it("refuses without the bearer secret, or with CRON_SECRET unset, before running anything", async () => {
    let ran = 0;
    const counting: Purge = async () => {
      ran += 1;
      return { status: "files_backend" };
    };
    expect((await handleIntakePurgeCron(null, deps(counting).d)).status).toBe(404);
    expect((await handleIntakePurgeCron("Bearer wrong", deps(counting).d)).status).toBe(404);
    expect((await handleIntakePurgeCron(AUTH, deps(counting, { env: {} }).d)).status).toBe(404);
    expect(ran).toBe(0);
  });

  it("a clean run is 200 with counts only, and sends nothing", async () => {
    const { d, sent } = deps(overFake([]));
    const res = await handleIntakePurgeCron(AUTH, d);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "purged", interest: { deleted: 0, kept: 0 }, intake: { deleted: 0, kept: 0 } });
    expect(sent).toEqual([]);
  });

  it("files mode is a 200 no-op", async () => {
    const { d, sent } = deps((alert) => runIntakePurge({ backend: "files", db: () => fakeDb(), now: () => NOW, alert }));
    const res = await handleIntakePurgeCron(AUTH, d);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "files_backend" });
    expect(sent).toEqual([]);
  });

  it("no DELETE grant: refuses, sends the intake_purge_unfinished alert to OPS_ALERT_TO, and is a 500, not a crash", async () => {
    const { d, sent } = deps(overFake(["tradeIntake"]));
    const res = await handleIntakePurgeCron(AUTH, d);
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ status: "no_delete_grant", alerted: true });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ to: "ops@thenorth.example", template: "ops_alert", data: { kind: "intake_purge_unfinished", reason: "no_delete_grant" } });
  });

  it("a failed run alerts with reason failed and is a 500 with the class only", async () => {
    const failing: Purge = async (alert) => ({ status: "failed", error: "DbError.upstream", alerted: await alert("failed", NOW) });
    const { d, sent } = deps(failing);
    const res = await handleIntakePurgeCron(AUTH, d);
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ status: "failed", error: "DbError.upstream", alerted: true });
    expect(sent[0]).toMatchObject({ data: { kind: "intake_purge_unfinished", reason: "failed" } });
  });

  it("with OPS_ALERT_TO unset or no sender, nothing sends, and the run is still a 500", async () => {
    const noInbox = deps(overFake(["interest"]), { env: { CRON_SECRET: ENV.CRON_SECRET } });
    const r1 = await handleIntakePurgeCron(AUTH, noInbox.d);
    expect(r1.status).toBe(500);
    expect(await r1.json()).toEqual({ status: "no_delete_grant", alerted: false });
    expect(noInbox.sent).toEqual([]);
    const noSender = deps(overFake(["interest"]), { sender: () => null });
    expect(await (await handleIntakePurgeCron(AUTH, noSender.d)).json()).toEqual({ status: "no_delete_grant", alerted: false });
  });

  it("a thrown run is a 500 with no detail", async () => {
    const thrown = await handleIntakePurgeCron(AUTH, deps(async () => Promise.reject(new Error("boom"))).d);
    expect(thrown.status).toBe(500);
    expect(await thrown.json()).toEqual({ status: "failed" });
  });

  it("retention.ts names no alert; the cron handler is the one caller (O3)", () => {
    const purge = readFileSync(join(process.cwd(), "src/app/_lib/intake/retention.ts"), "utf8");
    expect(purge).not.toMatch(/buildIntakePurgeAlert|ops_alert|OPS_ALERT_TO/);
    const handler = readFileSync(join(process.cwd(), "src/app/api/cron/intake-purge/handler.ts"), "utf8");
    expect(handler).toContain("buildIntakePurgeAlert(");
  });

  it("vercel.json schedules it once a day", () => {
    const vercel = JSON.parse(readFileSync(join(process.cwd(), "vercel.json"), "utf8")) as { crons: { path: string; schedule: string }[] };
    const entries = vercel.crons.filter((c) => c.path === "/api/cron/intake-purge");
    expect(entries).toHaveLength(1);
    expect(entries[0]!.schedule).toMatch(/^\d{1,2} \d{1,2} \* \* \*$/);
  });
});
