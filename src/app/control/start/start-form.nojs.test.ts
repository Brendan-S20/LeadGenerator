import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { IntakeState } from "@/app/_lib/intake/submit";
import { StartForm } from "./start-form";

/**
 * Issue #297: the form posts with JavaScript off. React draws a real POST form
 * only when `useActionState` is given the server action itself, which it knows
 * by the `$$FORM_ACTION` Next puts on it. A client wrapper loses that, and React
 * draws `action="javascript:throw new Error('React form unexpectedly submitted.')"`.
 */
function serverAction(): (prev: IntakeState, form: FormData) => Promise<IntakeState> {
  const action = async (prev: IntakeState) => prev;
  const marks = {
    $$typeof: Symbol.for("react.server.reference"),
    $$FORM_ACTION: () => ({ name: "$ACTION_ID_start", method: "POST", encType: "multipart/form-data", data: null }),
    $$IS_SIGNATURE_EQUAL: () => false,
    bind: () => Object.assign(async () => undefined, marks),
  };
  return Object.assign(action, marks) as unknown as typeof action;
}

describe("/start with JavaScript off", () => {
  const html = renderToString(createElement(StartForm, { action: serverAction(), links: { terms: true, privacy: true } }));
  const form = html.match(/<form[^>]*>/)?.[0] ?? "";

  it("the served form is a plain multipart POST, not a script that throws", () => {
    expect(html).not.toContain("javascript:");
    expect(form).toMatch(/method="POST"/);
    expect(form).toMatch(/encType="multipart\/form-data"/i);
    expect(html).toContain('name="$ACTION_ID_start"');
  });

  it("attribution is added by the browser only, so the static markup carries none", () => {
    expect(html).not.toContain("_cr_campaign");
    expect(html).not.toContain("_cr_internal");
  });
});
