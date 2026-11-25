import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { IntakeState } from "@/app/_lib/intake/submit";
import { attributionFromForm, INTERNAL_FIELD } from "@/app/_lib/analytics/funnel";
import { StartForm } from "./start-form";
import { START_MARKS_SCRIPT } from "./start-marks";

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

  it("attribution is added by the browser only, so the form's own markup carries none", () => {
    expect(html).not.toContain("_cr_campaign");
    expect(html).not.toContain("_cr_internal");
  });
});

/** Runs the inline script against a stand-in page and returns what it adds to the form's post. */
function marksFor(page: { search?: string; referrer?: string; session?: string; internal?: string; storageThrows?: boolean; form?: string }): FormData {
  const local = new Map<string, string>(page.internal ? [["cr_internal", page.internal]] : []);
  const storage = (read: (key: string) => string | null) => ({
    getItem: (key: string) => {
      if (page.storageThrows) throw new Error("denied");
      return read(key);
    },
    setItem: (key: string, value: string) => {
      if (page.storageThrows) throw new Error("denied");
      local.set(key, value);
    },
    removeItem: (key: string) => void local.delete(key),
  });
  let listener: (event: unknown) => void = () => undefined;
  const document = {
    referrer: page.referrer ?? "",
    addEventListener: (name: string, run: typeof listener) => {
      if (name === "formdata") listener = run;
    },
  };
  new Function("document", "location", "localStorage", "sessionStorage", START_MARKS_SCRIPT)(
    document,
    { search: page.search ?? "", hostname: "customerready.app" },
    storage((key) => local.get(key) ?? null),
    storage((key) => (key === "cr_attr" ? (page.session ?? null) : null)),
  );
  const formData = new FormData();
  listener({ target: { matches: (selector: string) => selector === (page.form ?? "form.st-form") }, formData });
  return formData;
}

describe("the /start post marks, before React loads", () => {
  it("reads the address when no landing is stored yet", () => {
    const form = marksFor({ search: "?utm_source=Google&utm_medium=cpc&utm_campaign=Fall", referrer: "https://www.google.com/" });
    expect(attributionFromForm(form)).toEqual({ campaign: "fall", source: "google/cpc" });
    expect(form.get(INTERNAL_FIELD)).toBeNull();
  });

  it("falls back to the referring host, and counts its own host and a bad referrer as direct", () => {
    expect(attributionFromForm(marksFor({ referrer: "https://www.example.com/x" }))).toEqual({ campaign: "(none)", source: "example.com" });
    expect(attributionFromForm(marksFor({ referrer: "https://www.customerready.app/" })).source).toBe("(direct)");
    expect(attributionFromForm(marksFor({ referrer: "not a url" })).source).toBe("(direct)");
  });

  it("keeps the stored first landing over the address", () => {
    const form = marksFor({ search: "?utm_source=later", session: JSON.stringify({ campaign: "first", source: "mail" }) });
    expect(attributionFromForm(form)).toEqual({ campaign: "first", source: "mail" });
  });

  it("marks an internal browser, from storage or from the address, and clears on internal=0", () => {
    expect(marksFor({ internal: "1" }).get(INTERNAL_FIELD)).toBe("1");
    expect(marksFor({ search: "?internal=1" }).get(INTERNAL_FIELD)).toBe("1");
    expect(marksFor({ internal: "1", search: "?internal=0" }).get(INTERNAL_FIELD)).toBeNull();
  });

  it("still marks the post when storage is refused, and leaves other forms alone", () => {
    const form = marksFor({ storageThrows: true, search: "?internal=1&utm_source=ad" });
    expect(attributionFromForm(form).source).toBe("ad");
    expect(form.get(INTERNAL_FIELD)).toBe("1");
    expect([...marksFor({ internal: "1", form: "form.other" }).keys()]).toEqual([]);
  });
});
