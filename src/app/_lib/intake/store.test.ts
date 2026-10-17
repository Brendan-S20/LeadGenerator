import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ThrottleRule, ThrottleVerdict } from "@/app/_lib/accounts/throttle";
import { INTAKE_HONEYPOT, parseIntakeForm } from "./schema";
import { filesIntakeReader, intakeReaderFor, loadIntakeView, type TradeIntakeReader } from "@/app/_lib/ops/intake";
import { filesIntakeStore, intakeStoreFor, type TradeIntakeWriter } from "./store";
import { intakeThrottleRules, submitIntake } from "./submit";

/**
 * The files store's round trip, through the same `submitIntake` the /start
 * action calls: a posted form lands on disk and comes back to ops with every
 * fact a trade site is built from (issue #25).
 */

let dir: string;
let store: TradeIntakeWriter;
let reader: TradeIntakeReader;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "intake-"));
  store = filesIntakeStore(() => dir);
  reader = filesIntakeReader(() => dir);
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const allow = async (): Promise<ThrottleVerdict> => ({ ok: true });

function roofingForm(extra: Record<string, string> = {}): FormData {
  const fd = new FormData();
  const values: Record<string, string> = {
    businessName: "Lakeshore Roofing",
    trade: "roofing",
    website: "",
    ownerName: "Sam Ortiz",
    email: "sam@example.com",
    phone: "616-555-0199",
    city: "Holland",
    towns: "Zeeland\nSaugatuck",
    services: "Roof replacement\nRoof repair",
    hours: "Mon to Sat 8am to 5pm",
    license: "2102000123",
    notes: "We also do gutters.",
    consent: "on",
    ...extra,
  };
  for (const [k, v] of Object.entries(values)) fd.set(k, v);
  return fd;
}

describe("files intake store", () => {
  it("stores a submission ops can build from, and lists it back field for field", async () => {
    const at = new Date("2026-10-17T14:00:00.000Z");
    const result = await submitIntake(roofingForm(), { store, throttle: allow, client: "203.0.113.9", now: at });
    expect(result).toEqual({ status: "sent" });

    const files = readdirSync(dir);
    expect(files).toHaveLength(1);
    expect(files[0]).toMatch(/^2026-10-17T14-00-00-000Z-[0-9a-f]{8}\.json$/);

    const rows = await reader.listForOps();
    expect(rows).toEqual([
      {
        id: files[0],
        error: null,
        businessName: "Lakeshore Roofing",
        trade: "roofing",
        website: null,
        ownerName: "Sam Ortiz",
        email: "sam@example.com",
        phone: "6165550199",
        acceptsTexts: false,
        city: "Holland",
        towns: ["Zeeland", "Saugatuck"],
        services: ["Roof replacement", "Roof repair"],
        hours: "Mon to Sat 8am to 5pm",
        emergency: null,
        license: "2102000123",
        notes: "We also do gutters.",
        consentEmail: true,
        submittedAt: "2026-10-17T14:00:00.000Z",
      },
    ]);
  });

  it("lists newest first", async () => {
    await store.insert({ ...validRecord(), businessName: "Older", submittedAt: "2026-10-01T10:00:00.000Z" });
    await store.insert({ ...validRecord(), businessName: "Newer", submittedAt: "2026-10-02T10:00:00.000Z" });
    expect((await reader.listForOps()).map((r) => r.businessName)).toEqual(["Newer", "Older"]);
  });

  it("lists an unreadable or wrong-shaped file as an error row, never as a guessed request", async () => {
    writeFileSync(join(dir, "broken.json"), "{not json");
    writeFileSync(join(dir, "shape.json"), JSON.stringify({ businessName: "x", trade: "dental" }));
    const rows = await reader.listForOps();
    expect(rows.map((r) => [r.id, r.error !== null])).toEqual(
      expect.arrayContaining([
        ["broken.json", true],
        ["shape.json", true],
      ]),
    );
  });

  it("returns an empty list when the directory does not exist yet", async () => {
    expect(await filesIntakeReader(() => join(dir, "missing")).listForOps()).toEqual([]);
  });

  it("is the store files mode hands out; postgres has none until it is wired", async () => {
    expect(intakeStoreFor("files")).not.toBeNull();
    expect(intakeStoreFor("postgres")).toBeNull();
    expect(intakeReaderFor("files")).not.toBeNull();
    expect(intakeReaderFor("postgres")).toBeNull();
    expect(await loadIntakeView("postgres")).toEqual({ backend: "postgres", wired: false, rows: [] });
  });
});

describe("submitIntake", () => {
  it("answers a filled honeypot as sent and stores nothing", async () => {
    const result = await submitIntake(roofingForm({ [INTAKE_HONEYPOT]: "x" }), { store, throttle: allow, client: "c" });
    expect(result).toEqual({ status: "sent" });
    expect(readdirSync(dir)).toEqual([]);
  });

  it("returns field errors and stores nothing for an invalid form", async () => {
    const result = await submitIntake(roofingForm({ license: "" }), { store, throttle: allow, client: "c" });
    expect(result.status).toBe("invalid");
    if (result.status === "invalid") expect(result.errors.license).toBeDefined();
    expect(readdirSync(dir)).toEqual([]);
  });

  it("refuses past the throttle with the typed values kept, and stores nothing", async () => {
    let seen: readonly ThrottleRule[] = [];
    const deny = async (rules: readonly ThrottleRule[]): Promise<ThrottleVerdict> => {
      seen = rules;
      return { ok: false, reason: "rate_limited" };
    };
    const result = await submitIntake(roofingForm(), { store, throttle: deny, client: "203.0.113.9" });
    expect(result.status).toBe("limited");
    if (result.status === "limited") expect(result.values.businessName).toBe("Lakeshore Roofing");
    expect(seen).toEqual(intakeThrottleRules("203.0.113.9", "sam@example.com"));
    expect(readdirSync(dir)).toEqual([]);
  });

  it("throttles on its own keys, per client and per lowercased email", () => {
    expect(intakeThrottleRules("1.2.3.4", " Sam@Example.com ").map((r) => r.key)).toEqual([
      "intake:client:1.2.3.4",
      "intake:email:sam@example.com",
    ]);
  });

  it("is unavailable without a store", async () => {
    expect(await submitIntake(roofingForm(), { store: null, throttle: allow, client: "c" })).toEqual({ status: "unavailable" });
  });

  it("writes the file as plain JSON a person can read", async () => {
    await submitIntake(roofingForm(), { store, throttle: allow, client: "c" });
    const [name] = readdirSync(dir);
    const record = JSON.parse(readFileSync(join(dir, name!), "utf8"));
    expect(record.services).toEqual(["Roof replacement", "Roof repair"]);
  });
});

function validRecord() {
  const parsed = parseIntakeForm(roofingForm());
  if (parsed.kind !== "valid") throw new Error("fixture is invalid");
  return { ...parsed.data, submittedAt: "2026-10-17T00:00:00.000Z" };
}
