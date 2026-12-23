import { PRACTICE_AREAS } from "@/lib/schemas/site";
import { describe, expect, it } from "vitest";
import {
  FACT_CONFIRM_COPY_STATUS,
  FACT_LABELS,
  FACTS_ACCEPTS_TEXTS_LINE,
  FACTS_ATTEST_LABEL,
  FACTS_CONFIRM_BUTTON,
  FACTS_DRAFT_HEADING,
  FACTS_DRAFT_INTRO,
  FACTS_ERROR_LINES,
  FACTS_HELD_LINE,
  FACTS_PLANS_WAIT_LINE,
  FACTS_REBUILD_DRAFT_HEADING,
  FACTS_REBUILD_DRAFT_INTRO,
  FACTS_REPORT_BUTTON,
  FACTS_REPORT_FIELDS_LEGEND,
  FACTS_REPORT_NOTE_HELP,
  FACTS_REPORT_NOTE_LABEL,
  FACTS_REPORT_SUMMARY,
  FACTS_REPORTED_LINE,
  FACTS_STEP_HEADING,
  FACTS_STEP_INTRO,
  FACTS_UNAVAILABLE_LINE,
  factsConfirmedLine,
  FREE_OFFER_LABELS,
  PRACTICE_AREA_LABELS,
} from "./fact-confirm-copy";

/**
 * The confirm step's copy, pinned character for character against docs/03
 * "Ruling 2026-09-30 (sprint kk22): KK6 confirm-step copy". Every literal
 * below is copied from that ruling. Where the ruling approves a group "as
 * drafted" (the other six error lines, the fact labels but `warranty`, the
 * free offer labels), the literal is the draft it read at 2c59df2, unchanged.
 * A failure here means the text moved away
 * from what the compliance office approved: change the copy back, or bring the
 * new text to the office and change this pin in the same commit as its ruling.
 * Never edit a literal here to make the test pass.
 */

describe("the confirm step copy (docs/03, ruling kk22)", () => {
  it("is marked approved", () => {
    expect(FACT_CONFIRM_COPY_STATUS).toBe("approved");
  });

  it("pins every single-string constant", () => {
    expect(FACTS_STEP_HEADING).toBe("Check the facts your site is built from");
    expect(FACTS_STEP_INTRO).toBe(
      "Your site is built from these facts about your business. Check each one before you pick a plan. If one is wrong, tell us below.",
    );
    expect(FACTS_ATTEST_LABEL).toBe("I checked every fact above. Each one is true for my business today.");
    expect(FACTS_CONFIRM_BUTTON).toBe("Confirm These Facts");
    expect(FACTS_REPORT_SUMMARY).toBe("Something here is wrong");
    expect(FACTS_REPORT_FIELDS_LEGEND).toBe("Which facts are wrong?");
    expect(FACTS_REPORT_NOTE_LABEL).toBe("What should it say?");
    expect(FACTS_REPORT_NOTE_HELP).toBe("Your note comes to us. It is not shown on your site.");
    expect(FACTS_REPORT_BUTTON).toBe("Send This to Us");
    expect(FACTS_HELD_LINE).toBe(
      "You told us a fact is wrong. Plans stay closed while your report is open. When it is closed, this page asks you to check the facts again.",
    );
    expect(FACTS_UNAVAILABLE_LINE).toBe("We can't show you your business facts right now. Plans stay closed until we can. Check back later.");
    expect(FACTS_PLANS_WAIT_LINE).toBe("Plans open when you confirm the facts on My site.");
    expect(FACTS_REPORTED_LINE).toBe("Thanks. We got your report.");
    expect(FACTS_ACCEPTS_TEXTS_LINE).toBe("Yes. Your phone number takes texts, and a person answers them.");
  });

  it("pins the confirmed line around its date", () => {
    expect(factsConfirmedLine("{date}")).toBe("You confirmed these facts on {date}.");
    expect(factsConfirmedLine("September 30, 2026")).toBe("You confirmed these facts on September 30, 2026.");
  });

  it("pins every error line, and no code is added or dropped", () => {
    expect(FACTS_ERROR_LINES).toEqual({
      facts_unconfirmed: "Confirm your business facts before you pick a plan.",
      facts_held: "You told us a fact is wrong. Plans stay closed while your report is open.",
      facts_unavailable: "We can't show you your business facts right now. Plans stay closed until we can. Check back later.",
      facts_changed: "Your business facts changed after you opened this page. Check them again.",
      facts_not_attested: "Tick the box if every fact is true. If one is wrong, tell us.",
      facts_report_empty: "Pick the fact that is wrong, or write what it should say.",
      facts_report_invalid: "We couldn't save your report. Try again.",
    });
  });

  it("pins every fact label, and no key is added or dropped", () => {
    expect(FACT_LABELS).toEqual({
      displayName: "Business name",
      legalName: "Legal name",
      phone: "Phone",
      email: "Email",
      street: "Street address",
      city: "Town or city",
      region: "State",
      postalCode: "ZIP code",
      serviceArea: "Areas you serve",
      hours: "Hours",
      services: "Services",
      description: "What you do",
      yearFounded: "Year started",
      licenses: "Licenses",
      insuranceLiability: "Liability insurance",
      certifications: "Certifications",
      warranty: "Warranty or guarantee",
      financing: "Financing",
      responsePromise: "How fast you respond",
      freeOffers: "Free offers",
      acceptsTexts: "Text messages",
      diagnosticFee: "Diagnostic fee",
      jobsCompleted: "Jobs completed",
      priceRanges: "Prices",
      priceDrivers: "What changes the price",
      differentiators: "What sets you apart",
      methodology: "How you work",
      people: "People",
      brands: "Brands",
      insuranceAccepted: "Insurance plans you take",
      specialties: "Specialties",
      gallery: "Past jobs",
      practiceArea: "Type of business",
      townEvidence: "Town page entries",
    });
  });

  it("pins every practice area value label (kk27 item 1), and no area is added or dropped", () => {
    expect(PRACTICE_AREA_LABELS).toEqual({
      law: "Law",
      accounting: "Accounting",
      bookkeeping: "Bookkeeping",
      insurance: "Insurance",
      financial_advice: "Financial advice",
      consulting: "Consulting",
    });
    expect(Object.keys(PRACTICE_AREA_LABELS).sort()).toEqual([...PRACTICE_AREAS].sort());
  });

  it("pins every free offer label, and no kind is added or dropped", () => {
    expect(FREE_OFFER_LABELS).toEqual({
      estimate: "Free estimate",
      consultation: "Free consultation",
      inspection: "Free inspection",
      diagnostic: "Free diagnostic",
      second_opinion: "Free second opinion",
      service_call: "Free service call",
    });
  });

  it("pins the draft strings: the changed-facts pair word for word, and the new unchanged-rebuild pair", () => {
    expect(FACTS_DRAFT_HEADING).toBe("Check your updated facts");
    expect(FACTS_DRAFT_INTRO).toBe(
      "We updated your business facts. Your live site has not changed. It shows the facts you confirmed before until you confirm these. When you confirm, the new version of your site goes live.",
    );
    expect(FACTS_REBUILD_DRAFT_HEADING).toBe("Check your business facts");
    expect(FACTS_REBUILD_DRAFT_INTRO).toBe(
      "Your site was rebuilt with the facts you have on record. Your live site has not changed. When you confirm, the new version of your site goes live.",
    );
    expect(FACTS_REBUILD_DRAFT_INTRO).not.toContain("updated");
  });
});
