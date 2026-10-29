import { describe, expect, it } from "vitest";
import { BusinessFacts } from "@/lib/schemas/site";
import { CAPTION_REASONS, checkGalleryCaption, isCaptionReason } from "./gallery-caption";

const FACTS = BusinessFacts.parse({
  tenantId: "00000000-0000-4000-8000-0000000000aa",
  legalName: "Test Roofing LLC",
  displayName: "Test Roofing",
  phone: "(517) 555-0100",
  city: "Okemos",
  services: [{ name: "Roof replacement" }],
  financing: "84 monthly payments of $16.46 per $1,000 borrowed, 0% down, 9.99% APR",
});

const DASH = String.fromCharCode(0x2014);
const NOW = new Date("2026-10-29T12:00:00.000Z");
const refused = (caption: string) => {
  const out = checkGalleryCaption(caption, FACTS, "trades_replacement", NOW);
  return out.ok ? [] : out.reasons;
};

describe("checkGalleryCaption (issue #66)", () => {
  it("passes a plain caption in the owner's words: what the job was and where", () => {
    for (const caption of ["Tear-off and new roof in Okemos", "Storm damage, two slopes replaced, East Lansing", "Cedar shake to architectural shingle, 2025"]) {
      expect(checkGalleryCaption(caption, FACTS, "trades_replacement", NOW), caption).toEqual({ ok: true });
    }
  });

  it("refuses the long dash", () => {
    expect(refused(`New roof ${DASH} Okemos`)).toContain("dash");
  });

  it("refuses unfalsifiable and pack-banned wording", () => {
    expect(refused("The best roof in Okemos")).toContain("phrase");
    expect(refused("Quality workmanship on a new roof")).toContain("phrase");
    for (const caption of ["The best roof", "Flawless new roof", "Top-notch job", "Our #1 job this year"]) expect(refused(caption), caption).toContain("phrase");
  });

  it("refuses a rating or review count", () => {
    expect(refused("5 star job in Okemos")).toContain("rating");
  });

  it("refuses a price or percentage under one job's photos", () => {
    for (const caption of ["New roof for $9,800", "Saved them 20% on a new roof", "A 12k roof in Okemos"]) expect(refused(caption), caption).toContain("price");
  });

  it("refuses financing even with financing on record", () => {
    expect(refused("New roof, financing available")).toContain("financing");
  });

  it("refuses contact details: a phone, a web address, an email", () => {
    for (const caption of ["Call 517-555-0199 for yours", "See more at testroofing.com", "Email pete@example.com"]) expect(refused(caption), caption).toContain("contact");
  });

  it("refuses an offer or capability the record does not carry", () => {
    expect(refused("Free inspection, then a new roof")).toContain("record");
    expect(refused("Lifetime warranty on this new roof")).toContain("record");
  });

  it("every reason has one plain sentence, with no long dash, and the guard knows them all", () => {
    for (const [code, line] of Object.entries(CAPTION_REASONS)) {
      expect(isCaptionReason(code)).toBe(true);
      expect(line).not.toContain(DASH);
    }
    expect(isCaptionReason("nope")).toBe(false);
  });
});
