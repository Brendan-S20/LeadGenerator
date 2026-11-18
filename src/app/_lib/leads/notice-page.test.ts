import { describe, expect, it } from "vitest";
import { FOOTER_ENTITY_LINE } from "@/app/control/_components/landing-copy";
import { CONTACT_INBOX } from "@/app/control/_components/launch-flags";
import { LEAD_BASE_FIELDS } from "@/lib/schemas/lead";
import { LEAD_COPY } from "./copy";
import type { LeadFormState } from "./eligibility";
import { noticeResponse, type NoticePageDeps } from "./notice-page";
import { inMemoryLeadStore } from "./store";

/**
 * The tenant-site privacy notice at `/_lead/privacy` (LF1, ll3b: "served
 * noindex at a fixed path on the tenant host"). It answers only while the
 * tenant's form is live, and only when it can render with no placeholder.
 */

const live: LeadFormState = { live: true, slug: "t", pack: "trades_replacement", fields: [...LEAD_BASE_FIELDS, "town_or_zip"], secret: "k".repeat(40), store: inMemoryLeadStore() };

function deps(patch: Partial<NoticePageDeps> = {}): NoticePageDeps {
  return {
    state: async () => live,
    business: async () => ({ name: "Vandenberg Roofing", phone: "(616) 555-0100" }),
    inbox: () => CONTACT_INBOX,
    effectiveDate: "2026-10-15",
    entityLines: () => [FOOTER_ENTITY_LINE],
    ...patch,
  };
}

describe("the privacy notice page", () => {
  it("serves the notice, noindex, no-store, with the tenant policy, while the form is live", async () => {
    const res = await noticeResponse("t", deps());
    expect(res.status).toBe(200);
    const html = (await res.text()).replaceAll("&#39;", "'");
    expect(html).toContain(LEAD_COPY.NOTICE_TITLE);
    expect(html).toContain("Vandenberg Roofing collects the requests");
    expect(res.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    expect(res.headers.get("cache-control")).toBe("no-store, private");
    expect(res.headers.get("content-security-policy")).toContain("form-action 'none'");
  });

  it("404s while the form is not live, on any inert reason", async () => {
    for (const reason of ["disabled", "preview", "no_store", "no_form"] as const) {
      expect((await noticeResponse("t", deps({ state: async () => ({ live: false, reason }) }))).status, reason).toBe(404);
    }
  });

  it("404s rather than serve a placeholder: no PV1 inbox, no effective date, no business on record", async () => {
    expect((await noticeResponse("t", deps({ inbox: () => null }))).status).toBe(404);
    expect((await noticeResponse("t", deps({ effectiveDate: null }))).status).toBe(404);
    expect((await noticeResponse("t", deps({ business: async () => null }))).status).toBe(404);
  });

  it("sets the notice in the published site's chrome, and serves the plain notice when the home cannot be read", async () => {
    const home = '<html><head><title>Home</title></head><body><header>H</header><main id="main"><p>hero</p></main><footer>F</footer></body></html>';
    const themed = await (await noticeResponse("t", deps({ home: async () => home }))).text();
    expect(themed).toContain('<article class="legal-doc nl-result" data-nl-lead-notice>');
    expect(themed).toContain("<footer>F</footer>");
    const plain = await noticeResponse("t", deps({ home: async () => { throw new Error("db down"); } }));
    expect(plain.status).toBe(200);
    expect(await plain.text()).toContain("<main data-nl-lead-notice>");
  });
});
