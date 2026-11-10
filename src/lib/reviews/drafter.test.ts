import { describe, expect, it, vi } from "vitest";
import type { ModelProvider } from "@/lib/providers/types";
import { checkDraft } from "./draft-rules";
import { draftReplyText, modelDrafter, REPLY_SYSTEM_PROMPT, replyUserPrompt, templateDrafter, templateReplyText, type ReplyDraftInput } from "./drafter";

/**
 * Issue #69: the first draft of a reply. The model is always a `vi.fn` fake
 * of `ModelProvider.structured`; no test calls a model.
 */

const INPUT: ReplyDraftInput = {
  reviewerDisplayName: "Dana Kowalski",
  comment: "Fixed our water heater the same day. Our address is 12 Elm Street.",
  businessName: "Woodward Plumbing",
  services: ["Water heaters", "Drain cleaning"],
};

function fakeModel(reply: unknown): ModelProvider & { structured: ReturnType<typeof vi.fn> } {
  const structured = vi.fn(async ({ parse }: { parse: (raw: unknown) => unknown }) => ({ value: parse(reply), costUsd: 0, ms: 1 }));
  return { structured } as unknown as ModelProvider & { structured: ReturnType<typeof vi.fn> };
}

describe("template drafts", () => {
  it("pass every draft rule and use the first name only", async () => {
    const out = await draftReplyText(INPUT);
    expect(out.source).toBe("template");
    expect(out.violations).toEqual([]);
    expect(out.text).toContain("Dana");
    expect(out.text).not.toContain("Kowalski");
    expect(out.text).not.toContain("Elm");
    expect(checkDraft(out.text, { reviewerDisplayName: INPUT.reviewerDisplayName })).toEqual([]);
  });

  it("use no name for Google's anonymous reviewer or an initial", () => {
    expect(templateReplyText({ reviewerDisplayName: null, businessName: "Woodward Plumbing" })).toMatch(/^Thank you for your review\. /);
    expect(templateReplyText({ reviewerDisplayName: "D.", businessName: "Woodward Plumbing" })).toMatch(/^Thank you for your review\. /);
  });

  it("drop the signature when the business name itself trips a rule", async () => {
    const out = await draftReplyText({ ...INPUT, businessName: "Discount Drains" });
    expect(out.text).not.toContain("Discount");
    expect(out.violations).toEqual([]);
  });

  it("carry no dash and no AI tell", () => {
    const text = templateReplyText(INPUT);
    expect(text).not.toMatch(new RegExp(`[${String.fromCharCode(0x2013, 0x2014)}]`));
    expect(checkDraft(text).filter((v) => v.rule === "ai_tell")).toEqual([]);
  });

  it("templateDrafter is the default", async () => {
    expect(templateDrafter().kind).toBe("template");
    expect((await draftReplyText(INPUT)).text).toBe(await templateDrafter().draft(INPUT));
  });
});

describe("model drafts, through the mocked ModelProvider", () => {
  it("call the write stage with the system prompt and facts, and keep a clean draft", async () => {
    const models = fakeModel({ reply: "Thank you, Dana. We're glad the water heater is running again." });
    const out = await draftReplyText(INPUT, modelDrafter(models));
    expect(out).toEqual({ text: "Thank you, Dana. We're glad the water heater is running again.", source: "model", violations: [] });
    expect(models.structured).toHaveBeenCalledTimes(1);
    const call = models.structured.mock.calls[0]![0] as { stage: string; system: string; user: string };
    expect(call.stage).toBe("write");
    expect(call.system).toBe(REPLY_SYSTEM_PROMPT);
    const user = JSON.parse(call.user) as Record<string, unknown>;
    expect(user).toEqual({
      business_name: "Woodward Plumbing",
      services: ["Water heaters", "Drain cleaning"],
      reviewer_first_name: "Dana",
      review_text: INPUT.comment,
    });
  });

  it("never sends the rating or the surname to the model (the same prompt for every rating)", () => {
    const user = replyUserPrompt(INPUT);
    expect(user).not.toMatch(/rating|stars?/i);
    expect(user).not.toContain("Kowalski");
  });

  it.each([
    ["a promise", "Sorry, Dana. We'll refund you in full."],
    ["a discount", "Thanks, Dana! Take 20% off your next visit."],
    ["fault", "Dana, that was our fault and we are sorry."],
    ["a phone number", "Call us at (313) 555-0142, Dana."],
    ["the surname", "Thank you, Dana Kowalski."],
    ["a review change", "Please update your review once we fix it."],
  ])("fall back to the template when the model writes %s", async (_what, reply) => {
    const out = await draftReplyText(INPUT, modelDrafter(fakeModel({ reply })));
    expect(out.source).toBe("template");
    expect(out.text).toBe(templateReplyText(INPUT));
    expect(out.violations).toEqual([]);
  });

  it("fall back when the model fails its schema or throws", async () => {
    expect((await draftReplyText(INPUT, modelDrafter(fakeModel({ text: "wrong key" })))).source).toBe("template");
    const throwing = { structured: vi.fn(async () => Promise.reject(new Error("rate limited"))) } as unknown as ModelProvider;
    expect((await draftReplyText(INPUT, modelDrafter(throwing))).source).toBe("template");
  });
});
