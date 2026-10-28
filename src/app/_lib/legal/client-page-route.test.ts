import { describe, expect, it } from "vitest";
import { FOOTER_ENTITY_LINE } from "@/app/control/_components/landing-copy";
import { INDEXABLE_HEADER } from "@/middleware";
import { LEGAL_LINKS_HTML, LEGAL_LINKS_WITH_TERMS_HTML } from "@/lib/render/html";
import { isSmsSender, SMS_SENDER_TENANTS } from "@/app/control/_components/launch-flags";
import { clientLegalResponse, withTextTermsLink, type ClientLegalDeps } from "./client-page-route";

/**
 * Issue #74 item 6: the client site's /privacy and /terms. Public on a
 * published host (the middleware admits it with no token), behind the share
 * token on a preview host (the middleware refuses before this runs), and on a
 * published host still checked against the tenant's own publish state.
 */

function deps(patch: Partial<ClientLegalDeps> = {}): ClientLegalDeps {
  return {
    business: async () => ({ name: "Vandenberg Roofing", phone: "(616) 555-0100" }),
    stillPublished: async () => true,
    formFields: async () => null,
    entityLines: () => [FOOTER_ENTITY_LINE],
    smsSender: () => true,
    ...patch,
  };
}

function headers(extra: Record<string, string> = {}): Headers {
  return new Headers({ "x-northlight-slug": "vandenberg-roofing", "x-northlight-host": "vandenberg-roofing.customerready.app", ...extra });
}

describe("the client legal pages", () => {
  it("serve both pages in the business's name, noindex, no-store, with the tenant policy", async () => {
    for (const which of ["privacy", "terms"] as const) {
      const res = await clientLegalResponse(which, headers(), deps());
      expect(res.status, which).toBe(200);
      const html = (await res.text()).replaceAll("&#39;", "'");
      expect(html, which).toContain("Vandenberg Roofing");
      expect(html, which).toContain(`data-nl-client-legal="${which}"`);
      expect(res.headers.get("x-robots-tag")).toBe("noindex, nofollow");
      expect(res.headers.get("cache-control")).toBe("no-store, private");
      expect(res.headers.get("content-security-policy")).toContain("script-src 'none'");
    }
  });

  it("on a published host, serve while the tenant is still live and 404 once it is not", async () => {
    const pub = headers({ [INDEXABLE_HEADER]: "1" });
    expect((await clientLegalResponse("terms", pub, deps())).status).toBe(200);
    expect((await clientLegalResponse("terms", pub, deps({ stillPublished: async () => false }))).status).toBe(404);
    // A preview host never asks: the share token already admitted it.
    expect((await clientLegalResponse("terms", headers(), deps({ stillPublished: async () => false }))).status).toBe(200);
  });

  it("the terms point at /privacy on the host the visitor is on, a custom domain included", async () => {
    const res = await clientLegalResponse("terms", headers({ "x-northlight-host": "vandenbergroofing.com" }), deps());
    expect(await res.text()).toContain("Privacy: https://vandenbergroofing.com/privacy.");
  });

  it("serves a tenant with no phone on record without an empty contact line", async () => {
    const res = await clientLegalResponse("terms", headers(), deps({ business: async () => ({ name: "Vandenberg Roofing", phone: null }) }));
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("Questions: CustomerReady, which runs this site for Vandenberg Roofing");
  });

  it("404s with no tenant, no record, an odd host or a failed read", async () => {
    expect((await clientLegalResponse("privacy", new Headers(), deps())).status).toBe(404);
    expect((await clientLegalResponse("privacy", headers(), deps({ business: async () => null }))).status).toBe(404);
    expect((await clientLegalResponse("privacy", headers({ "x-northlight-host": "evil.com/x" }), deps())).status).toBe(404);
    const boom = async () => {
      throw new Error("down");
    };
    expect((await clientLegalResponse("privacy", headers(), deps({ formFields: boom }))).status).toBe(404);
    expect((await clientLegalResponse("privacy", headers({ [INDEXABLE_HEADER]: "1" }), deps({ stillPublished: boom }))).status).toBe(404);
  });

  it("privacy asks whether the form is live and carries its lines when it is", async () => {
    const res = await clientLegalResponse("privacy", headers(), deps({ formFields: async () => ["name", "phone"] }));
    expect((await res.text()).replaceAll("&#39;", "'")).toContain("Your name and phone number.");
  });

  it("a tenant that is not a registered sender serves /privacy without texts and 404s /terms (compliance F1)", async () => {
    const d = deps({ smsSender: () => false });
    const privacy = await clientLegalResponse("privacy", headers(), d);
    expect(privacy.status).toBe(200);
    expect(await privacy.text()).not.toMatch(/Twilio|press 1/);
    expect((await clientLegalResponse("terms", headers(), d)).status).toBe(404);
  });

  it("no tenant is a sender in the committed code (INV-7: none before Brendan approves the 10DLC plan)", () => {
    expect(SMS_SENDER_TENANTS.size).toBe(0);
    expect(isSmsSender("vandenberg-roofing")).toBe(false);
  });

  it("the footer links /terms only on a sender's page", () => {
    const page = `<footer>${LEGAL_LINKS_HTML}</footer>`;
    expect(withTextTermsLink(page, "a", () => false)).toBe(page);
    expect(withTextTermsLink(page, "a", () => true)).toBe(`<footer>${LEGAL_LINKS_WITH_TERMS_HTML}</footer>`);
    expect(withTextTermsLink(page, "a")).toBe(page);
  });
});
