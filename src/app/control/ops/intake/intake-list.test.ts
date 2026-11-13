import { readFileSync } from "node:fs";
import { destinationById, MOVED } from "../_components/ops-nav";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { StoredIntake } from "@/app/_lib/intake/store";
import { IntakeList } from "./intake-list";

/** /ops/intake: every field of every request readable, newest first, nothing that sends. */

const NEWER: StoredIntake = {
  id: "2026-10-17T14-00-00-000Z-aaaaaaaa.json",
  error: null,
  businessName: "Lakeshore <i>Roofing</i>",
  trade: "roofing",
  website: "https://lakeshoreroofing.com/",
  ownerName: "Sam Ortiz",
  email: "sam@example.com",
  phone: "6165550199",
  acceptsTexts: true,
  city: "Holland",
  state: "MI",
  towns: ["Zeeland", "Saugatuck"],
  services: ["Roof replacement", "Roof repair"],
  hours: null,
  emergency: null,
  license: "2102000123",
  notes: "We also do gutters.",
  consentEmail: true,
  submittedAt: "2026-10-17T14:00:00.000Z",
};

const OLDER: StoredIntake = {
  ...NEWER,
  id: "2026-10-16T09-00-00-000Z-bbbbbbbb.json",
  businessName: "Ruiz Plumbing",
  trade: "plumbing",
  website: null,
  acceptsTexts: false,
  state: null,
  towns: [],
  hours: "Mon to Fri 7am to 6pm",
  emergency: "yes",
  license: null,
  notes: null,
  submittedAt: "2026-10-16T09:00:00.000Z",
};

const render = (rows: StoredIntake[]) => renderToStaticMarkup(createElement(IntakeList, { rows }));

describe("IntakeList", () => {
  it("lists rows in the order given (the store's newest first)", () => {
    const html = render([NEWER, OLDER]);
    expect(html.indexOf("Lakeshore")).toBeLessThan(html.indexOf("Ruiz Plumbing"));
  });

  it("shows every field a build needs, escaped", () => {
    const html = render([NEWER]);
    for (const text of [
      "Lakeshore &lt;i&gt;Roofing&lt;/i&gt;",
      "Roofing",
      "trades_replacement",
      "2026-10-17 14:00:00Z",
      "Sam Ortiz",
      "sam@example.com",
      "(616) 555-0199",
      "Yes, says a person answers them",
      "Holland",
      "Michigan",
      "Zeeland",
      "Saugatuck",
      "Roof replacement",
      "Roof repair",
      "2102000123",
      "https://lakeshoreroofing.com/",
      "We also do gutters.",
      "Agreed to email about this request",
      NEWER.id,
    ]) {
      expect(html, text).toContain(text);
    }
  });

  it("shows hours and the emergency answer, and marks what was not given", () => {
    const html = render([OLDER]);
    expect(html).toContain("Mon to Fri 7am to 6pm");
    expect(html).toMatch(/Emergency calls<\/dt><dd>Yes</);
    expect(html).toMatch(/License number<\/dt><dd><span class="ops-none">not given/);
    expect(html).toMatch(/Other towns<\/dt><dd><span class="ops-none">not given/);
    // A request sent before the form asked for the state.
    expect(html).toMatch(/State<\/dt><dd><span class="ops-none">not given/);
  });

  it("shows the email as plain text: no mailto, no link, no form", () => {
    const html = render([NEWER, OLDER]);
    expect(html).not.toMatch(/mailto:|<a |<form|<button/);
  });

  it("lists an unreadable file as such", () => {
    const html = render([{ ...OLDER, id: "broken.json", error: "bad shape" }]);
    expect(html).toContain("unreadable: bad shape");
    expect(html).toContain("broken.json");
  });
});

describe("/ops/requests page (was /ops/intake)", () => {
  const source = readFileSync(join(process.cwd(), "src/app/control/ops/requests/page.tsx"), "utf8");

  it("starts with the operator gate, like its siblings", () => {
    // Issue #56: the page reads ?create= for its refusal line; the gate is still the first statement.
    expect(source).toMatch(/export default async function OpsIntakePage\([\s\S]*?\) \{\n {2}await requireOperator\(\);/);
  });

  it("is the Requests destination's first page, and the old path redirects to it", () => {
    expect(destinationById("requests").pages[0]).toEqual({ href: "/ops/requests", label: "Start requests" });
    expect(MOVED["/ops/intake"]).toBe("/ops/requests");
  });
});
