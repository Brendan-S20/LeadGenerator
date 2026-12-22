import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { IntakeState } from "@/app/_lib/intake/submit";
import { StartFormView } from "./start-form-view";

/**
 * Issue #839: once the visitor edits a field, its old error text, aria-invalid
 * and summary line go. The other fields keep theirs. The emergency group takes
 * aria-invalid like any other field.
 */
const links = { terms: true, privacy: true };
const invalid: IntakeState = {
  status: "invalid",
  errors: { businessName: "Enter your business name.", email: "Enter an email address.", emergency: "Choose yes or no." } as never,
  values: {} as never,
};
const render = (state: IntakeState, changed?: ReadonlySet<string>) =>
  renderToString(createElement(StartFormView, { state, action: "/start", links, changed }));
const tag = (html: string, id: string) => html.match(new RegExp(`<(?:input|select|textarea)[^>]*id="${id}"[^>]*>`))?.[0] ?? "";

describe("/start clears an error once its field is edited", () => {
  it("shows every error when nothing was edited", () => {
    const html = render(invalid);
    expect(html).toContain("Enter your business name.");
    expect(tag(html, "st-businessName")).toContain('aria-invalid="true"');
    expect(html).toContain("Please fix 3 things below");
  });

  it("drops only the edited field's text, aria-invalid, describedby and summary line", () => {
    const html = render(invalid, new Set(["businessName"]));
    expect(html).not.toContain("Enter your business name.");
    expect(html).not.toContain('id="st-businessName-error"');
    const input = tag(html, "st-businessName");
    expect(input).not.toContain("aria-invalid");
    expect(input).not.toContain("st-businessName-error");
    expect(html).not.toContain('href="#st-businessName"');
    expect(html).toContain("Enter an email address.");
    expect(tag(html, "st-email")).toContain('aria-invalid="true"');
    expect(html).toContain("Please fix 2 things below");
  });

  it("removes the summary when every error was edited away", () => {
    const html = render(invalid, new Set(["businessName", "email", "emergency"]));
    expect(html).not.toContain('id="st-summary"');
    expect(html).not.toContain("aria-invalid");
  });

  it("drops the Other description's error when the type of business changes, and keeps the rest", () => {
    const state: IntakeState = {
      status: "invalid",
      errors: { tradeDescription: "Tell us what your business does.", phone: "Enter a 10 digit phone number." },
      values: { trade: "other" },
    };
    expect(render(state)).toContain('href="#st-tradeDescription"');
    const html = render(state, new Set(["trade"]));
    expect(html).not.toContain("Tell us what your business does.");
    expect(html).not.toContain('href="#st-tradeDescription"');
    expect(tag(html, "st-tradeDescription")).not.toContain("aria-invalid");
    expect(html).toContain('href="#st-phone"');
    // Any other edit leaves it.
    expect(render(state, new Set(["phone"]))).toContain('href="#st-tradeDescription"');
  });

  it("marks the emergency radio group invalid, and clears it when edited", () => {
    const group = (html: string) => html.match(/<fieldset[^>]*st-radios[^>]*>/)?.[0] ?? "";
    expect(group(render(invalid))).toContain('aria-invalid="true"');
    expect(group(render(invalid))).toContain('role="radiogroup"');
    expect(group(render(invalid, new Set(["emergency"])))).not.toContain("aria-invalid");
    expect(group(render({ status: "idle" }))).not.toContain("aria-invalid");
  });
});
