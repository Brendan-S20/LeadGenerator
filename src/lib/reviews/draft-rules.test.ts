import { describe, expect, it } from "vitest";
import { checkDraft, REPLY_MAX_CHARS, reviewerFirstName, reviewerSurnames, type DraftRule } from "./draft-rules";

const CTX = { reviewerDisplayName: "Dana Kowalski" };

function rules(text: string, ctx = CTX): DraftRule[] {
  return checkDraft(text, ctx).map((v) => v.rule);
}

describe("reviewer names", () => {
  it("allows the first name, treats later full tokens as surnames", () => {
    expect(reviewerFirstName("Dana Kowalski")).toBe("Dana");
    expect(reviewerSurnames("Dana Kowalski")).toEqual(["Kowalski"]);
    expect(reviewerSurnames("Dana K.")).toEqual([]);
    expect(reviewerFirstName(null)).toBeNull();
    expect(reviewerFirstName("A")).toBeNull();
  });
});

describe("checkDraft", () => {
  it("passes plain, specific thanks that uses the first name", () => {
    for (const text of [
      "Thanks, Dana. We're glad the new water heater is working well.",
      "Dana, thank you for taking the time to write this. We read every review, and we have passed your note on to the crew.",
      "We're sorry the visit fell short, Dana. Please call the office so we can hear more about what happened.",
    ]) {
      expect(rules(text), text).toEqual([]);
    }
  });

  it("blocks empty and overlong replies", () => {
    expect(rules("  ")).toEqual(["empty"]);
    expect(rules("Thanks. ".repeat(REPLY_MAX_CHARS / 4))).toContain("too_long");
  });

  it("blocks promises", () => {
    for (const text of [
      "We'll refund your deposit this week.",
      "We will come back out and fix it.",
      "We guarantee you will be happy next time.",
      "We promise this will not happen again.",
      "The repair will be redone at no cost.",
      "We\u2019ll refund you this week.",
      "You will get a refund.",
      "Next visit is free.",
      "That one is on us, sorry.",
    ]) {
      expect(rules(text), text).toContain("promise");
    }
  });

  it("blocks discounts and anything of value", () => {
    for (const text of [
      "Here is a discount for your next visit.",
      "Use promo code THANKS on your next job.",
      "Take 15% off next time.",
      "We'd like to send you a $50 gift card.",
      "Your next inspection is on the house.",
      "We'll give you a free service call.",
    ]) {
      expect(rules(text), text).toContain("discount");
    }
  });

  it("blocks admissions of fault", () => {
    for (const text of [
      "That was our fault.",
      "We made a mistake on the install.",
      "We damaged your fence and we are sorry.",
      "It was our error.",
    ]) {
      expect(rules(text), text).toContain("admission_of_fault");
    }
  });

  it("blocks personal details beyond the first name", () => {
    expect(rules("Dana, email us at dana.k@example.com.")).toContain("personal_contact");
    expect(rules("Dana, we have your number as 517-555-0142.")).toContain("personal_contact");
    expect(rules("Glad the job at 412 Maple Street went well.")).toContain("personal_contact");
    expect(rules("Thanks for invoice #4471.")).toContain("personal_contact");
    expect(rules("Thank you, Dana Kowalski.")).toContain("reviewer_surname");
    expect(rules("Thank you, Ms. Kowalski.")).toContain("reviewer_surname");
  });

  it("allows the first name when Google shows only an initial", () => {
    expect(rules("Thank you, Dana.", { reviewerDisplayName: "Dana K." })).toEqual([]);
  });

  it("never asks the reviewer to change their review (INV-4)", () => {
    expect(rules("Would you consider updating your review?")).toContain("asks_for_review_change");
    expect(rules("We hope to earn five stars next time.")).toContain("asks_for_review_change");
    expect(rules("Could you update your post once it is fixed?")).toContain("asks_for_review_change");
    expect(rules("Please consider removing your feedback.")).toContain("asks_for_review_change");
  });

  it("blocks em and en dashes and AI tells", () => {
    expect(rules(`Thanks, Dana${String.fromCharCode(0x2014)}we appreciate it.`)).toContain("dash");
    expect(rules(`Open 8${String.fromCharCode(0x2013)}5 weekdays.`)).toContain("dash");
    expect(rules("Thanks for helping us elevate our service.")).toContain("ai_tell");
    expect(rules("Our team strives for a seamless visit.")).toContain("ai_tell");
  });
});
