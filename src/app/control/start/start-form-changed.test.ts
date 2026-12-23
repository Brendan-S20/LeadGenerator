import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { IntakeState } from "@/app/_lib/intake/submit";
import { StartFormView, type PickedNow } from "./start-form-view";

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
const render = (state: IntakeState, changed?: ReadonlySet<string>, picked?: PickedNow) =>
  renderToString(createElement(StartFormView, { state, action: "/start", links, changed, picked }));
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
    // A listed trade and then Other again: still blank, still required.
    const back = render(state, new Set(["trade"]), { trade: "other" });
    expect(back).toContain('href="#st-tradeDescription"');
    expect(tag(back, "st-tradeDescription")).toContain('aria-invalid="true"');
    // Unless something was typed in it since.
    expect(render(state, new Set(["trade", "tradeDescription"]), { trade: "other" })).not.toContain('href="#st-tradeDescription"');
  });

  describe("a blank field the new type of business or state does not ask for", () => {
    const refused = (values: Record<string, string>, errors: Record<string, string>) => ({ status: "invalid", values, errors }) as IntakeState;
    const listed = (state: IntakeState, picked: PickedNow) => {
      const html = render(state, new Set(Object.keys(picked)), picked);
      return [...html.matchAll(/<li><a href="#st-(\w+)"/g)].map((m) => m[1]);
    };
    const roofer = refused({ trade: "roofing", state: "MI" }, { phone: "p", license: "l", street: "s" });
    const plumber = refused({ trade: "plumbing", state: "OH" }, { phone: "p", hours: "h", emergency: "e" });

    it.each([
      ["roofing, Michigan to Ohio", roofer, { state: "OH" }, ["phone"]],
      ["Michigan, roofing to plumbing", roofer, { trade: "plumbing" }, ["phone"]],
      ["Michigan, roofing to Other", roofer, { trade: "other" }, ["phone"]],
      ["Michigan, roofing to siding: still required", roofer, { trade: "siding" }, ["phone", "license", "street"]],
      ["Michigan, picked again: still required", roofer, { state: "MI" }, ["phone", "license", "street"]],
      ["plumbing to Other", plumber, { trade: "other" }, ["phone"]],
      ["plumbing to roofing", plumber, { trade: "roofing" }, ["phone"]],
      ["plumbing to HVAC: still required", plumber, { trade: "hvac" }, ["phone", "hours", "emergency"]],
      ["plumbing, a new state: still required", plumber, { state: "MI" }, ["phone", "hours", "emergency"]],
    ])("%s", (_, state, picked, left) => {
      expect(listed(state, picked)).toEqual(left);
    });

    it("keeps an error on something typed, which is refused whatever is picked", () => {
      const typed = refused({ trade: "roofing", state: "MI", license: "9".repeat(61), street: "PO Box 1", hours: "x".repeat(201) }, { hours: "h", license: "l", street: "s" });
      expect(listed(typed, { trade: "other", state: "OH" })).toEqual(["hours", "license", "street"]);
    });
  });

  it("marks the emergency radio group invalid, and clears it when edited", () => {
    const group = (html: string) => html.match(/<fieldset[^>]*st-radios[^>]*>/)?.[0] ?? "";
    expect(group(render(invalid))).toContain('aria-invalid="true"');
    expect(group(render(invalid))).toContain('role="radiogroup"');
    expect(group(render(invalid, new Set(["emergency"])))).not.toContain("aria-invalid");
    expect(group(render({ status: "idle" }))).not.toContain("aria-invalid");
  });
});
