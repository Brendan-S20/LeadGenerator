import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { expectGolden } from "../testing/golden";
import { CHANGE_NOTICE_COPY_STATUS, renderChangeNotice } from "./change-notice";

/**
 * Issue #64: the owner notice for profile changes, pinned by golden files.
 * Made-up business and values. Rendered only: the notice is not in the
 * transactional template union yet, so nothing sends it.
 */

const DIR = join(process.cwd(), "src/app/_lib/gbp/__fixtures__");
const changedAt = new Date("2026-11-09T15:00:00Z");
const hours = {
  field: "hours" as const,
  label: "Hours",
  before: "Mon 8:00-17:00, Tue 8:00-17:00, Wed 8:00-17:00, Thu 8:00-17:00, Fri 8:00-17:00, Sat closed, Sun closed",
  after: "Mon 8:00-17:00, Tue 8:00-17:00, Wed 8:00-17:00, Thu 8:00-17:00, Fri 8:00-18:00, Sat closed, Sun closed",
};
const phone = { field: "phone" as const, label: "Phone number", before: "(313) 555-0142", after: "(313) 555-0199" };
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
    expectGolden(join(DIR, `change-notice.${name}.txt`), `Subject: ${n.subject}\n\n${n.text}`);
    expectGolden(join(DIR, `change-notice.${name}.html`), n.html);
  });

  it("names every field with its old and new value, and has no em dash", () => {
    const n = renderChangeNotice({ ...base, changes: [hours, phone] });
    for (const c of [hours, phone]) {
      expect(n.text).toContain(`${c.label}\nBefore: ${c.before}\nAfter: ${c.after}`);
    }
    expect(n.text).toContain("2 things");
    expect(n.text).toContain("Monday, November 9");
    for (const code of [0x2013, 0x2014]) expect(n.text + n.html).not.toContain(String.fromCharCode(code));
  });

  it("escapes values in the HTML and refuses bad input", () => {
    const n = renderChangeNotice({ ...base, changes: [{ ...phone, before: "<b>x</b>" }] });
    expect(n.html).toContain("&lt;b&gt;x&lt;/b&gt;");
    expect(() => renderChangeNotice({ ...base, changes: [] })).toThrow(/at least one/);
    expect(() => renderChangeNotice({ ...base, changes: [phone], accountUrl: "http://customerready.test/account" })).toThrow(/https/);
    expect(() => renderChangeNotice({ ...base, changes: [phone], businessName: "A\nB" })).toThrow(/one plain line/);
  });
});
