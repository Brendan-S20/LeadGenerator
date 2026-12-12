import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ThrottleRule, ThrottleVerdict } from "@/app/_lib/accounts/throttle";
import { setStoreDbForTests } from "@/app/_lib/data-backend";
import { fakeDb, type FakeDb } from "@/lib/providers/db";
import { INTAKE_HONEYPOT, parseIntakeForm } from "./schema";
import { filesIntakeReader, intakeReaderFor, loadIntakeView, type TradeIntakeReader } from "@/app/_lib/ops/intake";
import { filesIntakeStore, intakeStoreFor, type TradeIntakeWriter } from "./store";
import { intakeThrottleRules, submitIntake } from "./submit";

/**
 * Both stores' round trips, through the same `submitIntake` the /start action
 * calls: a posted form lands on disk (files) or in `Db.tradeIntake` (postgres,
 * here the fake db) and comes back to ops with every fact a trade site is
 * built from (issue #25).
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
    state: "MI",
    towns: "Zeeland\nSaugatuck",
    services: "Roof replacement\nRoof repair",
    hours: "Mon to Sat 8am to 5pm",
    license: "2102000123",
    street: "412 Lake St",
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
        state: "MI",
        towns: ["Zeeland", "Saugatuck"],
        services: ["Roof replacement", "Roof repair"],
        hours: "Mon to Sat 8am to 5pm",
        emergency: null,
        license: "2102000123",
      street: "412 Lake St",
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

});

describe("postgres intake store, on the fake db", () => {
  let db: FakeDb;
  beforeEach(() => {
    db = fakeDb();
    setStoreDbForTests(db);
  });
  afterEach(() => setStoreDbForTests(null));

  it("stores a submission that /ops/intake lists back with every field", async () => {
    const at = new Date("2026-10-17T14:00:00.000Z");
    const pgStore = intakeStoreFor("postgres");
    const result = await submitIntake(roofingForm({ website: "lakeshoreroofing.com", acceptsTexts: "on" }), {
      store: pgStore,
      throttle: allow,
      client: "203.0.113.9",
      now: at,
    });
    expect(result).toEqual({ status: "sent" });
    expect(db.counts().tradeIntake).toBe(1);
    expect(readdirSync(dir)).toEqual([]);

    const view = await loadIntakeView("postgres");
    expect(view.backend).toBe("postgres");
    expect(view.rows).toHaveLength(1);
    const [row] = view.rows;
    expect(row?.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(row).toEqual({
      id: row?.id,
      error: null,
      businessName: "Lakeshore Roofing",
      trade: "roofing",
      website: "https://lakeshoreroofing.com/",
      ownerName: "Sam Ortiz",
      email: "sam@example.com",
      phone: "6165550199",
      acceptsTexts: true,
      city: "Holland",
      state: "MI",
      towns: ["Zeeland", "Saugatuck"],
      services: ["Roof replacement", "Roof repair"],
      hours: "Mon to Sat 8am to 5pm",
      emergency: null,
      license: "2102000123",
      street: "412 Lake St",
      notes: "We also do gutters.",
      consentEmail: true,
      submittedAt: "2026-10-17T14:00:00.000Z",
    });
  });

  it("lists newest first through the reader", async () => {
    const pgStore = intakeStoreFor("postgres");
    await pgStore.insert({ ...validRecord(), businessName: "Older", submittedAt: "2026-10-01T10:00:00.000Z" });
    await pgStore.insert({ ...validRecord(), businessName: "Newer", submittedAt: "2026-10-02T10:00:00.000Z" });
    expect((await intakeReaderFor("postgres").listForOps()).map((r) => r.businessName)).toEqual(["Newer", "Older"]);
  });

  it("lists a row whose trade the form no longer offers as unreadable, never as a guessed request", async () => {
    await db.tradeIntake.insert({ ...validRecord(), trade: "dental" });
    const [row] = await intakeReaderFor("postgres").listForOps();
    expect(row?.error).not.toBeNull();
    expect(row?.businessName).toBe("");
  });
});

describe("submitIntake: the internal-traffic mark (0069)", () => {
  it("flags the stored request as a test only when asked, and never for a normal one", async () => {
    await submitIntake(roofingForm(), { store, throttle: allow, client: "a", isTest: true });
    await submitIntake(roofingForm({ businessName: "Real Roofing" }), { store, throttle: allow, client: "b" });
    const rows = await reader.listForOps();
    expect(rows.map((r) => [r.businessName, r.isTest ?? false]).sort()).toEqual([
      ["Lakeshore Roofing", true],
      ["Real Roofing", false],
    ]);
  });
});

describe("submitIntake", () => {
  // Issue #616: a store error answers a form state, with what was typed.
  it("answers unavailable with the typed values when the throttle throws, and stores nothing", async () => {
    let inserted = 0;
    const result = await submitIntake(roofingForm(), {
      store: { insert: async () => ({ id: String(++inserted) }) },
      throttle: async () => {
        throw new Error("db down");
      },
      client: "c",
    });
    expect(result.status).toBe("unavailable");
    if (result.status === "unavailable") expect(result.values?.businessName).toBe("Lakeshore Roofing");
    expect(inserted).toBe(0);
  });

  it("answers unavailable with the typed values when the insert throws, and tells no one", async () => {
    let notified = 0;
    const result = await submitIntake(roofingForm(), {
      store: {
        insert: async () => {
          throw new Error("db down");
        },
      },
      throttle: allow,
      client: "c",
      notify: async () => ++notified,
    });
    expect(result.status).toBe("unavailable");
    if (result.status === "unavailable") expect(result.values?.businessName).toBe("Lakeshore Roofing");
    expect(notified).toBe(0);
  });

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
