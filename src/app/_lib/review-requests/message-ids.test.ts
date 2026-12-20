import { describe, expect, it } from "vitest";
import { memoryReviewMessageIds, normalizeMessageId } from "./message-ids";

describe("normalizeMessageId", () => {
  it("strips brackets, trims and lowercases, and refuses the unusable", () => {
    expect(normalizeMessageId(" <AbC@Mail.Example.com> ")).toBe("abc@mail.example.com");
    expect(normalizeMessageId("test_out_m000")).toBe("test_out_m000");
    for (const bad of ["unknown", "", "<>", "a b@x", "<a>b@x>", "x".repeat(256)]) expect(normalizeMessageId(bad)).toBeNull();
  });
});

describe("memoryReviewMessageIds", () => {
  it("resolves a Message-ID with or without brackets, keeps the first record, and knows nothing else", async () => {
    const m = memoryReviewMessageIds();
    expect(await m.record("alpha", "c1", "request", "<id1@x.test>", " Ann@Example.com ")).toBe(true);
    expect(await m.record("alpha", "c1", "reminder", "id1@x.test", "other@example.com")).toBe(false);
    expect(await m.recipientOf("id1@x.test")).toBe("ann@example.com");
    expect(await m.recipientOf("<ID1@x.test>")).toBe("ann@example.com");
    expect(await m.recipientOf("nope@x.test")).toBeNull();
    expect(await m.record("alpha", "c1", "request", "unknown", "ann@example.com")).toBe(false);
  });

  it("purges by age", async () => {
    let at = new Date("2026-01-01T00:00:00Z");
    const m = memoryReviewMessageIds(() => at);
    await m.record("a", "c", "request", "old@x.test", "a@example.com");
    at = new Date("2026-06-01T00:00:00Z");
    await m.record("a", "c", "reminder", "new@x.test", "a@example.com");
    expect(await m.purgeBefore(new Date("2026-03-01T00:00:00Z"))).toBe(1);
    expect(await m.recipientOf("old@x.test")).toBeNull();
    expect(await m.recipientOf("new@x.test")).toBe("a@example.com");
  });
});
