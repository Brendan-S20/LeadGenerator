import { describe, expect, it } from "vitest";
import { normalizeEmail } from "@/lib/providers/outbound";
import { INTAKE_MAX_EVENTS, recordDeliveryFailures, type IntakeDeps } from "./intake";
import type { AppendSuppressionInput } from "./schema";
import { SuppressionEvent } from "./schema";

const NOW = new Date("2026-12-20T15:00:00.000Z");

/** An in-memory stand-in for the suppression store. No vendor, no network, no disk. */
function fakes(over: Partial<IntakeDeps> = {}) {
  const rows: AppendSuppressionInput[] = [];
  const deps: IntakeDeps = {
    append: async (input) => void rows.push(input),
    isSuppressed: async (email) => rows.some((r) => normalizeEmail(r.email) === normalizeEmail(email)),
    now: () => NOW,
    ...over,
  };
  return { rows, deps };
}

describe("bounce and complaint intake", () => {
  it("records a hard bounce and a complaint with those reasons and a label-shaped source", async () => {
    const { rows, deps } = fakes();
    const r = await recordDeliveryFailures(
      [
        { kind: "hard_bounce", email: "  Gone@Example.com ", occurredAt: "2026-12-20T14:00:00.000Z", provider: "ses" },
        { kind: "complaint", email: "angry@example.com" },
      ],
      deps,
    );
    expect(r).toEqual({ recorded: 2, already: 0, rejected: 0, failed: 0 });
    expect(rows.map((x) => [x.email, x.reason, x.source])).toEqual([
      ["gone@example.com", "hard_bounce", "hard_bounce:ses"],
      ["angry@example.com", "complaint", "complaint_intake"],
    ]);
    expect(rows[0]!.occurredAt?.toISOString()).toBe("2026-12-20T14:00:00.000Z");
    // Every record it would write is a valid suppression event for the real table's CHECKs.
    for (const x of rows) {
      expect(SuppressionEvent.safeParse({ v: 1, id: "2f9d5a38-6b7a-4c1e-9d3a-6f0f6a7c2b11", email: x.email, reason: x.reason, source: x.source, occurredAt: NOW.toISOString() }).success).toBe(true);
    }
  });

  it("rejects what is not a hard bounce or complaint, or not an address, and writes nothing for it", async () => {
    const { rows, deps } = fakes();
    const r = await recordDeliveryFailures(
      [
        { kind: "soft_bounce", email: "a@example.com" },
        { kind: "unsubscribe", email: "b@example.com" },
        { kind: "hard_bounce", email: "no-at-sign" },
        { kind: "hard_bounce", email: "has space@example.com" },
        { kind: "hard_bounce", email: "c@example.com", provider: "Bad Label!" },
        { kind: "hard_bounce", email: "d@example.com", note: "extra field" },
        { kind: "hard_bounce", email: "e@example.com", occurredAt: "not a date" },
        { kind: "hard_bounce", email: "f@example.com", occurredAt: "2026-12-21T15:00:00.000Z" },
        null,
        "hard_bounce",
      ],
      deps,
    );
    expect(r).toEqual({ recorded: 0, already: 0, rejected: 10, failed: 0 });
    expect(rows).toEqual([]);
  });

  it("does not write an address twice: already suppressed, or repeated in the batch, counts as already", async () => {
    const { rows, deps } = fakes();
    await deps.append({ email: "a@example.com", reason: "unsubscribe", source: "one_click" });
    const r = await recordDeliveryFailures(
      [
        { kind: "complaint", email: "A@example.com" },
        { kind: "hard_bounce", email: "b@example.com" },
        { kind: "hard_bounce", email: "B@example.com" },
      ],
      deps,
    );
    expect(r).toEqual({ recorded: 1, already: 2, rejected: 0, failed: 0 });
    expect(rows.map((x) => x.email)).toEqual(["a@example.com", "b@example.com"]);
  });

  it("writes first: if the duplicate check throws, the bounce is still recorded", async () => {
    const { rows, deps } = fakes({ isSuppressed: async () => { throw new Error("read path down"); } });
    expect(await recordDeliveryFailures([{ kind: "hard_bounce", email: "a@example.com" }], deps)).toMatchObject({ recorded: 1, failed: 0 });
    expect(rows).toHaveLength(1);
  });

  it("a failed write is counted, not thrown, and does not stop the rest of the batch", async () => {
    let n = 0;
    const { rows, deps } = fakes({ append: async (i) => { if (n++ === 0) throw new Error("db down"); rows.push(i); } });
    const r = await recordDeliveryFailures([{ kind: "complaint", email: "a@example.com" }, { kind: "complaint", email: "b@example.com" }], deps);
    expect(r).toEqual({ recorded: 1, already: 0, rejected: 0, failed: 1 });
    expect(rows.map((x) => x.email)).toEqual(["b@example.com"]);
  });

  it("the batch cap is part of the contract", () => {
    expect(INTAKE_MAX_EVENTS).toBe(100);
  });
});
