import { describe, expect, it } from "vitest";
import { STOCK_WITHDRAW_REASONS } from "@/app/_lib/media/stock-takedown";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { STOCK_WITHDRAW_REASON_LABELS, takedownBanner } from "./banners";
import { WithdrawReasonFields } from "./confirm/reason-fields";

describe("the withdraw reason labels (INV-29 P3 SR1)", () => {
  it("label exactly the three codes, in order, with no free-text entry", () => {
    expect(STOCK_WITHDRAW_REASON_LABELS.map(([code]) => code)).toEqual([...STOCK_WITHDRAW_REASONS]);
    for (const [, label] of STOCK_WITHDRAW_REASON_LABELS) expect(label.trim().length).toBeGreaterThan(0);
  });
});

describe("the /ops/stock takedown line", () => {
  it("done and attention read from the redirect's counts", () => {
    expect(takedownBanner({ takedown: "done", sites: "2", open: "0" })).toBe(
      "Withdrawn. It no longer loads anywhere, and all 2 sites that used it are settled: rebuilt without it, or nothing was live.",
    );
    expect(takedownBanner({ takedown: "attention", sites: "1", open: "1" })).toBe(
      "Withdrawn. It no longer loads anywhere. 1 item needs attention across 1 site: a site not rebuilt yet, or a customer email not sent. See Needs attention on the Overview.",
    );
  });

  it("anything malformed shows nothing", () => {
    for (const q of [{}, { takedown: "done" }, { takedown: "done", sites: "x", open: "0" }, { takedown: "maybe", sites: "1", open: "0" }, { takedown: "done", sites: "1", open: "<b>" }]) {
      expect(takedownBanner(q), JSON.stringify(q)).toBeNull();
    }
  });
});

describe("the confirm page's reason group", () => {
  it("M2: the rights line carries the ruling's counsel sentence, and the group has three required radios and no text field", () => {
    const html = renderToStaticMarkup(createElement(WithdrawReasonFields, { need: false })).replace(/\s+/g, " ");
    expect(html).toContain(
      "For a rights request, do not write the claim down anywhere here. Send the letter or message to Brendan. If it names a customer or asks for money, it goes to counsel before anyone replies.",
    );
    expect(html.match(/type="radio"/g)).toHaveLength(3);
    expect(html.match(/required=""/g)).toHaveLength(3);
    expect(html).not.toMatch(/<textarea|type="text"/);
  });
});
