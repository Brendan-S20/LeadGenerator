import { createHmac } from "node:crypto";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { normalizeEmail } from "@/lib/providers/outbound";
import { fakeOutboundEmailProvider } from "@/lib/providers/outbound/fake";
import { composeOutbound } from "@/lib/providers/outbound/compose";
import type { AppendSuppressionInput } from "@/app/_lib/suppression/schema";
import { INTAKE_MAX_BODY_BYTES, SUPPRESSION_INTAKE_ENABLED, handleSuppressionIntake, intakeAuthorized, type IntakeRouteDeps } from "./handler";

const SECRET = "s".repeat(40);
const ENV = { SUPPRESSION_INTAKE_SECRET: SECRET, CRON_SECRET: "c".repeat(32) };
const AUTH = `Bearer ${SECRET}`;

function setup(over: Partial<IntakeRouteDeps> = {}) {
  const rows: AppendSuppressionInput[] = [];
  const deps: IntakeRouteDeps = {
    enabled: true,
    env: ENV,
    append: async (i) => void rows.push(i),
    isSuppressed: async (e) => rows.some((r) => normalizeEmail(r.email) === normalizeEmail(e)),
    now: () => new Date("2026-12-20T15:00:00.000Z"),
    ...over,
  };
  return { rows, deps };
}
const post = (body: unknown, authorization: string | null = AUTH, extra: Record<string, string> = {}) => ({
  headers: new Headers({ ...(authorization ? { authorization } : {}), "content-type": "application/json", ...extra }),
  text: async () => (typeof body === "string" ? body : JSON.stringify(body)),
});

describe("the shipped flag", () => {
  it("is off in code, and the default deps carry it", () => {
    expect(SUPPRESSION_INTAKE_ENABLED).toBe(false);
  });
});

describe("POST /api/suppression/intake", () => {
  it("is the shared 404 while the flag is off, even with the right bearer, and writes nothing", async () => {
    const { rows, deps } = setup({ enabled: false });
    const res = await handleSuppressionIntake(post({ events: [{ kind: "hard_bounce", email: "a@example.com" }] }), deps);
    expect(res.status).toBe(404);
    expect(rows).toEqual([]);
  });

  it("is the same 404 for a missing, wrong, short or CRON_SECRET bearer, before the body is read", async () => {
    let read = 0;
    const { rows, deps } = setup();
    const req = (authorization: string | null) => ({ ...post({}, authorization), text: async () => { read++; return "{}"; } });
    expect((await handleSuppressionIntake(req(null), deps)).status).toBe(404);
    expect((await handleSuppressionIntake(req("Bearer nope"), deps)).status).toBe(404);
    expect((await handleSuppressionIntake(req(`Bearer ${ENV.CRON_SECRET}`), deps)).status).toBe(404);
    expect((await handleSuppressionIntake(req(AUTH), { ...deps, env: {} })).status).toBe(404);
    expect((await handleSuppressionIntake(req("Bearer short"), { ...deps, env: { SUPPRESSION_INTAKE_SECRET: "short" } })).status).toBe(404);
    expect(read).toBe(0);
    expect(rows).toEqual([]);
    expect(intakeAuthorized(AUTH, ENV)).toBe(true);
  });

  it("records a batch and answers counts only, never an address", async () => {
    const { rows, deps } = setup();
    const res = await handleSuppressionIntake(post({ events: [{ kind: "hard_bounce", email: "gone@example.com" }, { kind: "complaint", email: "angry@example.com" }, { kind: "soft_bounce", email: "x@example.com" }] }), deps);
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(JSON.parse(text)).toEqual({ recorded: 2, already: 0, rejected: 1, failed: 0 });
    expect(text).not.toContain("@");
    expect(rows.map((r) => r.reason)).toEqual(["hard_bounce", "complaint"]);
  });

  it("answers 400 for a body that is not the shape, 413 for one over the cap, and writes nothing", async () => {
    const { rows, deps } = setup();
    for (const body of ["not json", {}, { events: [] }, { events: "x" }, { events: [{}], extra: 1 }, { events: Array.from({ length: 101 }, () => ({})) }]) {
      expect((await handleSuppressionIntake(post(body), deps)).status).toBe(400);
    }
    expect((await handleSuppressionIntake(post({}, AUTH, { "content-length": String(INTAKE_MAX_BODY_BYTES + 1) }), deps)).status).toBe(413);
    expect((await handleSuppressionIntake(post("x".repeat(INTAKE_MAX_BODY_BYTES + 1)), deps)).status).toBe(413);
    expect(rows).toEqual([]);
  });

  it("answers 500 with counts when a write fails, so the sender retries", async () => {
    const { deps } = setup({ append: async () => { throw new Error("down"); } });
    const res = await handleSuppressionIntake(post({ events: [{ kind: "complaint", email: "a@example.com" }] }), deps);
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ recorded: 0, already: 0, rejected: 0, failed: 1 });
  });
});

describe("end to end through the shared send path", () => {
  let dir: string;
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "customerready-intake-outbox-")); });
  afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

  it.each(["hard_bounce", "complaint"] as const)("a recorded %s stops the next send to that address, however it is cased, and not to anyone else", async (kind) => {
    const { deps } = setup();
    const outbound = fakeOutboundEmailProvider({ gate: { isSuppressed: (e) => deps.isSuppressed(e) }, outbox: { dir } });
    const sender = { fromName: "CustomerReady", fromAddress: "hello@try-customerready.test", replyTo: "brendan@try-customerready.test" };
    const compose = (to: string) =>
      composeOutbound(
        { template: "preview_invite", to, data: { previewUrl: "https://woodward.customerready.app/?t=abc123", sender } },
        { unsubscribeToken: (e: string) => createHmac("sha256", "test-only-intake-secret").update(e).digest("base64url"), unsubscribeOrigin: "https://app.customerready.test", env: { OUTBOUND_POSTAL_ADDRESS: "The North, PO Box 4417, Grand Rapids, MI 49501" } },
      );
    const send = async (to: string) => outbound.send({ message: await compose(to), recipientSource: "owner_provided", prospect: { sample: false } });

    expect(await send("dead@example.com")).toMatchObject({ sent: true });
    const res = await handleSuppressionIntake(post({ events: [{ kind, email: "Dead@Example.com" }] }), deps);
    expect(res.status).toBe(200);
    expect(await send("dead@example.com")).toEqual({ sent: false, reason: "suppressed" });
    expect(await send("DEAD@example.com")).toEqual({ sent: false, reason: "suppressed" });
    expect(await send("alive@example.com")).toMatchObject({ sent: true });
    expect(readdirSync(dir)).toHaveLength(2);
  });
});
