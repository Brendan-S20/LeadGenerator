import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { DbError } from "@/lib/providers/db/errors";
import { memoryReviewMessageIds, PURGE_OP, REVIEW_MESSAGE_ID_RETENTION_DAYS } from "@/app/_lib/review-requests/message-ids";
import { defaultReviewMessagePurgeDeps, handleReviewMessagePurgeCron, type ReviewMessagePurgeDeps } from "./handler";

const ENV = { CRON_SECRET: "c".repeat(32) };
const AUTH = `Bearer ${ENV.CRON_SECRET}`;
const NOW = new Date("2026-12-20T12:00:00Z");
const daysAgo = (d: number) => new Date(NOW.getTime() - d * 86_400_000);

function deps(patch: Partial<ReviewMessagePurgeDeps> = {}): ReviewMessagePurgeDeps {
  return { env: ENV, backend: () => "postgres", messages: () => memoryReviewMessageIds(), retentionDays: 90, now: () => NOW, log: () => {}, ...patch };
}

describe("GET /api/cron/review-message-purge (issue #65)", () => {
  it("retains 90 days in the shipped deps", () => {
    expect(REVIEW_MESSAGE_ID_RETENTION_DAYS).toBe(90);
    expect(defaultReviewMessagePurgeDeps().retentionDays).toBe(90);
  });

  it("is scheduled in vercel.json exactly once, daily at 05:25 UTC, on a minute no other cron uses", () => {
    const vercel = JSON.parse(readFileSync(join(process.cwd(), "vercel.json"), "utf8")) as { crons: { path: string; schedule: string }[] };
    expect(vercel.crons.filter((c) => c.path === "/api/cron/review-message-purge")).toEqual([{ path: "/api/cron/review-message-purge", schedule: "25 5 * * *" }]);
    expect(vercel.crons.filter((c) => c.schedule === "25 5 * * *")).toHaveLength(1);
  });

  it("refuses without the bearer secret, with the shared 404, and never touches the store", async () => {
    const messages = vi.fn(() => memoryReviewMessageIds());
    for (const [auth, env] of [[null, ENV], ["Bearer wrong", ENV], [AUTH, {}]] as const) {
      const res = await handleReviewMessagePurgeCron(auth, deps({ env, messages }));
      expect(res.status).toBe(404);
    }
    expect(messages).not.toHaveBeenCalled();
  });

  it("deletes only records older than the retention and answers counts only", async () => {
    let clock = daysAgo(100);
    const store = memoryReviewMessageIds(() => clock);
    await store.record("a", "c1", "request", "<old@x.test>", "old@example.com");
    clock = daysAgo(91);
    await store.record("a", "c1", "reminder", "<edge@x.test>", "edge@example.com");
    clock = daysAgo(89);
    await store.record("a", "c2", "request", "<new@x.test>", "new@example.com");
    const res = await handleReviewMessagePurgeCron(AUTH, deps({ messages: () => store }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({ status: "ran", purged: 2, retentionDays: 90 });
    expect(JSON.stringify(body)).not.toMatch(/example\.com|x\.test/);
    expect(await store.recipientOf("old@x.test")).toBeNull();
    expect(await store.recipientOf("edge@x.test")).toBeNull();
    expect(await store.recipientOf("new@x.test")).toBe("new@example.com");
  });

  it("does nothing in files mode or without a store", async () => {
    expect(await (await handleReviewMessagePurgeCron(AUTH, deps({ backend: () => "files" }))).json()).toEqual({ status: "files_backend" });
    expect(await (await handleReviewMessagePurgeCron(AUTH, deps({ messages: () => null }))).json()).toEqual({ status: "no_store" });
  });

  it("answers 200 no_table when 0087 is missing, and 500 for any other error", async () => {
    const failing = (code: string, op = PURGE_OP) => ({ ...memoryReviewMessageIds(), purgeBefore: async () => { throw new DbError("not_found", op, { code }, "x"); } });
    for (const code of ["PGRST205", "42P01"]) {
      const res = await handleReviewMessagePurgeCron(AUTH, deps({ messages: () => failing(code) }));
      expect([res.status, await res.json()]).toEqual([200, { status: "no_table" }]);
    }
    const log = vi.fn();
    const other = await handleReviewMessagePurgeCron(AUTH, deps({ messages: () => failing("XX000"), log }));
    expect([other.status, await other.json()]).toEqual([500, { status: "failed" }]);
    const wrongOp = await handleReviewMessagePurgeCron(AUTH, deps({ messages: () => failing("42P01", "reviewCustomers.list") }));
    expect(wrongOp.status).toBe(500);
    expect(log).toHaveBeenCalledWith("[cron] review message purge failed");
  });
});
