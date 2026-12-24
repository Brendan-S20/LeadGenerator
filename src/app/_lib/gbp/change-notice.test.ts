import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { companyFooterText, withCompanyFooterText } from "@/lib/email-chrome";
import { expectGolden } from "../testing/golden";
import { CHANGE_NOTICE_COPY_STATUS, renderChangeNotice } from "./change-notice";

/**
 * Issue #64: the owner notice for profile changes, pinned by golden files.
 * Made-up business and values. The text files hold the message as a sender
 * delivers it, company footer included. The send gate stays false.
 */

const DIR = join(process.cwd(), "src/app/_lib/gbp/__fixtures__");
const changedAt = new Date("2026-11-09T15:00:00Z");
const hours = {
  field: "hours" as const,
  label: "Hours",
  after: "Mon 8:00-17:00, Tue 8:00-17:00, Wed 8:00-17:00, Thu 8:00-17:00, Fri 8:00-18:00, Sat closed, Sun closed",
};
const phone = { field: "phone" as const, label: "Phone number", after: "(313) 555-0199" };
const base = { businessName: "Woodward Plumbing", changedAt, accountUrl: "https://customerready.test/account", timeZone: "America/Detroit" };

describe("profile change notice (issue #64)", () => {
  it("is a draft until compliance rules on it", () => {
    expect(CHANGE_NOTICE_COPY_STATUS).toBe("draft_pending_compliance");
  });

  it.each([
    ["one-change", [hours]],
    ["two-changes", [hours, phone]],
  ] as const)("renders %s to its golden files", (name, changes) => {
    const n = renderChangeNotice({ ...base, changes });
    expectGolden(join(DIR, `change-notice.${name}.txt`), `Subject: ${n.subject}\n\n${withCompanyFooterText(n.text)}`);
    expectGolden(join(DIR, `change-notice.${name}.html`), n.html);
  });

  it("names every field with its new value only, never Google's old one (INV-6, ruling c)", () => {
    const n = renderChangeNotice({ ...base, changes: [hours, phone] });
    for (const c of [hours, phone]) {
      expect(n.text).toContain(`${c.label}\nNow: ${c.after}`);
    }
    expect(n.text + n.html).not.toMatch(/Before:|After:/);
    expect(n.text).toContain("If any of this is wrong, reply to this email and tell us what it should say. We will fix it on Google.");
    expect(n.text).toContain("You can turn them off at any time from your account:");
    expect(n.text).toContain("2 things");
    expect(n.text).toContain("Monday, November 9");
    for (const code of [0x2013, 0x2014]) expect(n.text + n.html).not.toContain(String.fromCharCode(code));
  });

  it("closes on the approved footer exactly once, and never on the older line (Brendan, 2026-12-23)", () => {
    const n = renderChangeNotice({ ...base, changes: [hours] });
    const delivered = withCompanyFooterText(n.text);
    const count = (s: string, part: string) => s.split(part).length - 1;
    for (const body of [delivered, n.html]) {
      expect(count(body, "a product of The North Consulting")).toBe(1);
      expect(count(body, "2222 West Grand River Avenue STE A, Okemos, MI 48864")).toBe(1);
      expect(body).not.toContain("CustomerReady, a product of The North.");
    }
    expect(delivered.trimEnd().endsWith(companyFooterText())).toBe(true);
  });

  it("escapes values in the HTML and refuses bad input", () => {
    const n = renderChangeNotice({ ...base, changes: [{ ...phone, after: "<b>x</b>" }] });
    expect(n.html).toContain("&lt;b&gt;x&lt;/b&gt;");
    expect(() => renderChangeNotice({ ...base, changes: [] })).toThrow(/at least one/);
    expect(() => renderChangeNotice({ ...base, changes: [phone], accountUrl: "http://customerready.test/account" })).toThrow(/https/);
    expect(() => renderChangeNotice({ ...base, changes: [phone], businessName: "A\nB" })).toThrow(/one plain line/);
  });
});
