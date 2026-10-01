import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { FOOTER_ENTITY_LINE } from "@/app/control/_components/landing-copy";
import { CONTACT_INBOX } from "@/app/control/_components/launch-flags";
import { LEAD_BASE_FIELDS } from "@/lib/schemas/lead";
import { formVersionFor, LEAD_COPY, privacyNotice, type NoticeInput } from "./copy";
import { LEAD_THROTTLE_CODE_RETENTION_DAYS } from "./throttle-sweep";

/**
 * The tenant-site privacy notice (LF1; ll3b P0 to P17), a fixed template from
 * the record with no model involved, and `form_version` (ll3: the consent line
 * as rendered with the business name, plus the labels, the button and the
 * notice version).
 */

const BASE: NoticeInput = {
  business: "Vandenberg Roofing",
  phone: "(616) 555-0100",
  fields: [...LEAD_BASE_FIELDS, "town_or_zip"],
  inbox: CONTACT_INBOX,
  effectiveDate: "2026-10-15",
  entityLines: [FOOTER_ENTITY_LINE],
};

describe("privacyNotice", () => {
  it("renders every section in order, filled from the record", () => {
    const n = privacyNotice(BASE)!;
    const order = [
      LEAD_COPY.NOTICE_TITLE,
      "Vandenberg Roofing collects the requests sent through the form on this site. CustomerReady runs this site for Vandenberg Roofing.",
      FOOTER_ENTITY_LINE,
      LEAD_COPY.NOTICE_H_COLLECTS,
      LEAD_COPY.NOTICE_P3,
      LEAD_COPY.NOTICE_P4,
      LEAD_COPY.NOTICE_P5A,
      LEAD_COPY.NOTICE_P6,
      LEAD_COPY.NOTICE_P7,
      `To limit spam, the form keeps a code made from your IP address with a secret key. The code is not stored with your request. It is used only to count how many requests come from the same address in an hour, and it is deleted within ${LEAD_THROTTLE_CODE_RETENTION_DAYS} days.`,
      LEAD_COPY.NOTICE_H_WHY,
      LEAD_COPY.NOTICE_H_WHO,
      "CustomerReady emails your request to Vandenberg Roofing, and they can see it in their CustomerReady account.",
      LEAD_COPY.NOTICE_P10,
      LEAD_COPY.NOTICE_P11,
      LEAD_COPY.NOTICE_H_KEPT,
      "CustomerReady deletes your request 180 days after you send it, or 30 days after Vandenberg Roofing's plan with CustomerReady ends, whichever comes first. Vandenberg Roofing can delete it sooner.",
      LEAD_COPY.NOTICE_H_CHOICES,
      `To see your request or have it deleted, ask Vandenberg Roofing or write to CustomerReady at ${CONTACT_INBOX}.`,
      LEAD_COPY.NOTICE_H_TRACKING,
      LEAD_COPY.NOTICE_P15,
      LEAD_COPY.NOTICE_H_CHANGES,
      LEAD_COPY.NOTICE_P16,
      "This notice took effect on 2026-10-15.",
      "Vandenberg Roofing: (616) 555-0100",
      `CustomerReady: ${CONTACT_INBOX}`,
    ];
    let at = -1;
    for (const line of order) {
      const i = n.text.indexOf(line, at + 1);
      expect(i, line).toBeGreaterThan(at);
      at = i;
    }
    expect(n.text).not.toContain(LEAD_COPY.NOTICE_P5B);
    expect(n.html).toContain('<meta name="robots" content="noindex, nofollow">');
    expect(n.version).toBe(createHash("sha256").update(n.text).digest("hex"));
  });

  it("P5b only on auto_marine's vehicle field, P5a only with the town field", () => {
    const auto = privacyNotice({ ...BASE, fields: [...LEAD_BASE_FIELDS, "vehicle"] })!;
    expect(auto.text).toContain(LEAD_COPY.NOTICE_P5B);
    expect(auto.text).not.toContain(LEAD_COPY.NOTICE_P5A);
  });

  it("the business contact line renders only with a phone on record", () => {
    expect(privacyNotice({ ...BASE, phone: null })!.text).not.toContain("Vandenberg Roofing: ");
  });

  it("a missing PV1 inbox or effective date is a refusal, never a placeholder", () => {
    expect(privacyNotice({ ...BASE, inbox: null })).toBeNull();
    expect(privacyNotice({ ...BASE, effectiveDate: null })).toBeNull();
  });

  it("escapes the business name", () => {
    expect(privacyNotice({ ...BASE, business: "A & <B>" })!.html).toContain("A &amp; &lt;B&gt;");
  });
});

describe("formVersionFor (ll3)", () => {
  const base = { pack: "trades_replacement" as const, fields: BASE.fields, business: "Vandenberg Roofing", noticeVersion: "n".repeat(64) };

  it("is the sha256 of the consent line as rendered, the labels, the button and the notice version", () => {
    const expected = createHash("sha256")
      .update(
        JSON.stringify({
          v: 2,
          consent: "By sending this, you let Vandenberg Roofing call, text or email you about this request. CustomerReady runs this site for Vandenberg Roofing and uses your details for nothing else.",
          labels: ["Name", "Phone", "Email (optional)", "What do you need? (optional)", "Town or ZIP (optional)"],
          button: "Send Request",
          notice: "n".repeat(64),
        }),
      )
      .digest("hex");
    expect(formVersionFor(base)).toBe(expected);
  });

  it("changes when the business name, a field, or the notice changes", () => {
    const v = formVersionFor(base);
    expect(formVersionFor({ ...base, business: "Other Roofing" })).not.toBe(v);
    expect(formVersionFor({ ...base, fields: [...LEAD_BASE_FIELDS] })).not.toBe(v);
    expect(formVersionFor({ ...base, noticeVersion: "m".repeat(64) })).not.toBe(v);
    expect(v).toMatch(/^[0-9a-f]{64}$/);
  });
});
