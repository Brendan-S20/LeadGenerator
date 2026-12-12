import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { IntakeState } from "@/app/_lib/intake/submit";
import { noticeToFocus } from "./start-form";
import { StartFormView } from "./start-form-view";
import { START_CSS } from "./start-css";

/**
 * Regression: after a refused post on /start the error notice is above the
 * fields and the visitor is at the button, thousands of pixels below it. The
 * form brings the notice into view and focuses it; these pin which element
 * that is and that it can take focus.
 */
const links = { terms: true, privacy: true };
const render = (state: IntakeState) => renderToString(createElement(StartFormView, { state, action: "/start", links }));
const values = {} as never;

describe("/start brings its notice into view after a refused post", () => {
  it("picks the notice for each refusal, and nothing for a fresh page or a sent request", () => {
    expect(noticeToFocus("invalid")).toBe("#st-summary");
    expect(noticeToFocus("limited")).toBe("#st-notice");
    expect(noticeToFocus("unavailable")).toBe("#st-notice");
    expect(noticeToFocus("idle")).toBeNull();
    expect(noticeToFocus("sent")).toBeNull();
  });

  it("every element it names exists in the markup and can take focus", () => {
    const invalid = render({ status: "invalid", errors: { email: "Enter an email address." } as never, values });
    expect(invalid).toMatch(/<div[^>]*id="st-summary"[^>]*tabindex="-1"|<div[^>]*tabindex="-1"[^>]*id="st-summary"/);
    for (const state of [{ status: "limited", values }, { status: "unavailable" }] as IntakeState[]) {
      expect(render(state)).toMatch(/<p[^>]*id="st-notice"[^>]*tabindex="-1"|<p[^>]*tabindex="-1"[^>]*id="st-notice"/);
    }
    expect(render({ status: "idle" })).not.toMatch(/id="st-(?:summary|notice)"/);
  });

  it("refills a typed field when unavailable carries values (issue #616)", () => {
    const html = render({ status: "unavailable", values: { businessName: "Lakeshore Roofing" } });
    expect(html).toContain('value="Lakeshore Roofing"');
  });

  it("the notice stops below the sticky header when it scrolls into view", () => {
    expect(START_CSS).toMatch(/\.st-summary\{scroll-margin-top:\d+px/);
  });
});
