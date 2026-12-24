import { describe, expect, it, vi } from "vitest";
import { leadFormFor, PACK_IDS } from "@/lib/industry/packs";
import { LEAD_BASE_FIELDS, LEAD_INTAKE_HELD_AREAS } from "@/lib/schemas/lead";
import { PRACTICE_AREAS } from "@/lib/schemas/site";
import { leadFieldsFor, parseLead } from "./fields";

/**
 * ADR-0028 decision 1: the pack decides the fields; every form has name and
 * phone (required), email and "What do you need?" (optional, 1000
 * characters), and at most one extra. Read through `leadFormFor`, the same
 * function the renderer and the gate read. medical_dental never has a form,
 * and professional_b2b has none for law, insurance, financial advice or an
 * absent practice area (LF4).
 */

describe("leadFieldsFor (through leadFormFor)", () => {
  it("is each pack's declared form, field for field", () => {
    expect(leadFieldsFor("trades_emergency")).toEqual([...LEAD_BASE_FIELDS, "town_or_zip"]);
    expect(leadFieldsFor("trades_replacement")).toEqual([...LEAD_BASE_FIELDS, "town_or_zip"]);
    expect(leadFieldsFor("showroom_retail")).toEqual([...LEAD_BASE_FIELDS]);
    expect(leadFieldsFor("auto_marine")).toEqual([...LEAD_BASE_FIELDS, "vehicle"]);
    expect(leadFieldsFor(null)).toBeNull();
    for (const pack of PACK_IDS) {
      if (pack === "professional_b2b") continue;
      expect(leadFieldsFor(pack), pack).toEqual(leadFormFor(pack)?.fields.map((f) => f.key) ?? null);
    }
  });

  it("medical_dental has no form, whatever else is true (LF4)", () => {
    expect(leadFieldsFor("medical_dental")).toBeNull();
    for (const practiceArea of PRACTICE_AREAS) expect(leadFieldsFor("medical_dental", { practiceArea }), practiceArea).toBeNull();
  });

  it("professional_b2b: no form for law, insurance, financial advice, or no area; a form for the released areas", () => {
    expect(leadFieldsFor("professional_b2b")).toBeNull();
    for (const practiceArea of LEAD_INTAKE_HELD_AREAS) expect(leadFieldsFor("professional_b2b", { practiceArea }), practiceArea).toBeNull();
    for (const practiceArea of ["accounting", "bookkeeping", "consulting"] as const) {
      expect(leadFieldsFor("professional_b2b", { practiceArea }), practiceArea).toEqual([...LEAD_BASE_FIELDS]);
    }
  });
});

describe("parseLead", () => {
  const fields = ["name", "phone", "email", "message", "town_or_zip"] as const;
  const form = (o: Record<string, string>) => new URLSearchParams(o);

  it("accepts the required two and trims", () => {
    const r = parseLead(form({ name: "  Ana Ruiz ", phone: " (616) 555-0142 " }), fields);
    expect(r).toEqual({ ok: true, lead: { name: "Ana Ruiz", phone: "(616) 555-0142", email: null, message: null, extra: {} } });
  });

  it("keeps the optional fields and the pack's extra, and ignores anything the pack does not name", () => {
    const r = parseLead(
      form({ name: "Ana", phone: "616 555 0142", email: "ana@example.com", message: "Roof leak", town_or_zip: "49503", vehicle: "x", rating: "5" }),
      fields,
    );
    expect(r).toEqual({ ok: true, lead: { name: "Ana", phone: "616 555 0142", email: "ana@example.com", message: "Roof leak", extra: { town_or_zip: "49503" } } });
  });

  it("refuses a missing name or phone, a phone with too few digits, a bad email, and an overlong message", () => {
    expect(parseLead(form({ phone: "6165550142" }), fields).ok).toBe(false);
    expect(parseLead(form({ name: "Ana" }), fields).ok).toBe(false);
    expect(parseLead(form({ name: "Ana", phone: "555" }), fields).ok).toBe(false);
    expect(parseLead(form({ name: "Ana", phone: "call me maybe" }), fields).ok).toBe(false);
    expect(parseLead(form({ name: "Ana", phone: "6165550142", email: "not-an-email" }), fields).ok).toBe(false);
    expect(parseLead(form({ name: "Ana", phone: "6165550142", message: "x".repeat(1001) }), fields).ok).toBe(false);
    expect(parseLead(form({ name: "Ana", phone: "6165550142", message: "x".repeat(1000) }), fields).ok).toBe(true);
  });

  it("#908: a refusal names the first failing field and a fixed reason, and carries no value", () => {
    expect(parseLead(form({ phone: "555" }), fields)).toEqual({ ok: false, field: "name", reason: "name_missing" });
    expect(parseLead(form({ name: "n".repeat(101), phone: "6165550142" }), fields)).toEqual({ ok: false, field: "name", reason: "name_long" });
    expect(parseLead(form({ name: "Ana", phone: "555", email: "x" }), fields)).toEqual({ ok: false, field: "phone", reason: "phone" });
  });

  it("#908: a line break counts as 1, as the box counts it, and is stored as LF", () => {
    const send = (message: string) => parseLead(form({ name: "Ana", phone: "6165550142", message }), fields);
    // 1,000 characters as the browser counts them, posted with CRLF.
    const typed = `${`${"m".repeat(99)}\n`.repeat(9)}${"m".repeat(100)}`;
    expect(typed).toHaveLength(1000);
    for (const posted of [typed.replaceAll("\n", "\r\n"), typed.replaceAll("\n", "\r"), typed]) {
      expect(send(posted)).toMatchObject({ ok: true, lead: { message: typed } });
    }
    expect(send(`${typed}m`.replaceAll("\n", "\r\n"))).toEqual({ ok: false, field: "message", reason: "message_long" });
    expect(send(`a${"\r\n".repeat(998)}b`)).toMatchObject({ ok: true });
    expect(send(`a${"\r\n".repeat(999)}b`)).toMatchObject({ ok: false, reason: "message_long" });
  });

  it("accepts phone numbers as people write them, up to 32 characters", () => {
    for (const phone of ["6165550142", "(616) 555-0142", "+1 616.555.0142", "616-555-0142 ext. 123456", "616 555 0142 x 9", "+44 (0) 20 7946 0958 ext 123456", "1".repeat(32)]) {
      expect(parseLead(form({ name: "Ana", phone }), fields).ok, phone).toBe(true);
    }
    expect(parseLead(form({ name: "Ana", phone: "1".repeat(33) }), fields).ok).toBe(false);
  });

  it.each([
    ["marks an iPhone puts around a copied contact number", "\u202D(616) 555-0142\u202C", "(616) 555-0142"],
    ["marks around a number with spaces", "\u202A +1 616 555 0142 \u202C", "+1 616 555 0142"],
    ["isolate marks from a chat app", "\u2068616-555-0142\u2069", "616-555-0142"],
    ["a zero width space", "616-555-0142\u200B", "616-555-0142"],
    ["non-breaking hyphens", "616\u2011555\u20110142", "616-555-0142"],
    ["en dashes", "616\u2013555\u20130142", "616-555-0142"],
  ])("takes a pasted phone with %s, and stores it as it reads", (_what, phone, stored) => {
    expect(parseLead(form({ name: "Ana", phone }), fields)).toMatchObject({ ok: true, lead: { phone: stored } });
  });

  it("still refuses a pasted phone that is too short or holds words once the marks are gone", () => {
    for (const phone of ["\u202D555-014\u202C", "\u202D\u202C\u202D\u202C\u202D\u202C\u202D\u202C", "\u202Dcall me maybe\u202C", "\u2013\u2013\u2013\u2013\u2013\u2013\u2013"]) {
      expect(parseLead(form({ name: "Ana", phone }), fields), phone).toEqual({ ok: false, field: "phone", reason: "phone" });
    }
  });

  // Issue #908: the check runs before any rate limit, so no pattern may see a long value.
  it.each([
    ["phone", "1" + " ".repeat(7600) + "!"],
    ["email", "a@" + ".".repeat(7600) + "@"],
  ])("refuses a long hostile %s without running its pattern over it", (key, value) => {
    const test = vi.spyOn(RegExp.prototype, "test");
    const exec = vi.spyOn(RegExp.prototype, "exec");
    try {
      expect(parseLead(form({ name: "Ana", phone: "6165550142", [key]: value }), fields).ok).toBe(false);
      const seen = [...test.mock.calls, ...exec.mock.calls].map(([input]) => String(input).length);
      expect(Math.max(0, ...seen)).toBeLessThan(1000);
    } finally {
      test.mockRestore();
      exec.mockRestore();
    }
  });
});
