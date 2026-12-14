import { describe, expect, it, vi } from "vitest";
import { memorySms } from "@/lib/providers/db/sms";
import {
  defaultTextConsentDeps,
  recordFormTextConsent,
  SMS_FORM_CONSENT_PLACEHOLDER,
  textConsentWords,
  withTextConsentBox,
  type TextConsentDeps,
} from "./text-consent";

const SLUG = "kent-plumbing";
const AT = new Date("2026-12-10T15:00:00Z");

function world(over: Partial<TextConsentDeps> = {}) {
  const sms = memorySms();
  const deps: TextConsentDeps = { formLive: true, wordingApproved: true, allows: async () => true, store: () => sms, ...over };
  return { sms, deps };
}

describe("quote form text consent (#68)", () => {
  it("ships off, and placeholder words can never be marked approved", () => {
    const d = defaultTextConsentDeps();
    expect(d.formLive).toBe(false);
    if (SMS_FORM_CONSENT_PLACEHOLDER.startsWith("PLACEHOLDER")) expect(d.wordingApproved).toBe(false);
  });

  it("shows no box while either flag is off, and reads no plan", async () => {
    for (const over of [{ formLive: false }, { wordingApproved: false }]) {
      const allows = vi.fn(async () => true);
      expect(await textConsentWords(SLUG, "Kent", world({ ...over, allows }).deps)).toBeNull();
      expect(allows).not.toHaveBeenCalled();
    }
    expect(await textConsentWords(SLUG, "Kent", world({ allows: async () => false }).deps)).toBeNull();
  });

  it("adds one unticked, escaped box above the button", () => {
    const out = withTextConsentBox('<form><button type="submit" class="nl-send">Send Request</button></form>', 'A & <B> may text');
    expect(out).toContain('<input type="checkbox" name="text_consent" value="yes"> A &amp; &lt;B&gt; may text</label><button');
    expect(out).not.toContain("checked");
  });

  it("records the opt in with the words shown, and never over a STOP", async () => {
    const w = world();
    const words = "may text";
    expect(await recordFormTextConsent(SLUG, { phone: "(616) 555-0177", words, at: AT }, w.deps)).toBe("recorded");
    expect(await w.sms.latestConsent(SLUG, "+16165550177")).toMatchObject({ event: "opt_in", source: "quote_form", evidence: words });
    await w.sms.appendConsent(SLUG, { phone: "+16165550177", event: "opt_out", source: "keyword_stop", evidence: "STOP", at: AT });
    expect(await recordFormTextConsent(SLUG, { phone: "616-555-0177", words, at: AT }, w.deps)).toBe("opted_out");
    expect((await w.sms.latestConsent(SLUG, "+16165550177"))?.event).toBe("opt_out");
  });
});
