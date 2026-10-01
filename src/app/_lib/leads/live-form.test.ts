import { describe, expect, it } from "vitest";
import { LEAD_FORM_INERT_OPEN, LEAD_PATH, LEAD_TOKEN_FIELD } from "./contract";
import { liveLeadPage } from "./live-form";
import { issueLeadToken } from "./token";

const TOKEN = issueLeadToken("vandenberg-roofing", "k".repeat(40), new Date("2026-10-01T12:00:00Z"));

/**
 * ADR-0028 decision 2: the stored page always carries the form inert, and the
 * serve route turns it live with one sentinel substitution, per response.
 */

const page = (forms: number) =>
  `<!doctype html><html><body><main>${`${LEAD_FORM_INERT_OPEN}<label>Name<input name="name"></label></fieldset></form>`.repeat(forms)}</main></body></html>`;

describe("liveLeadPage", () => {
  it("the inert form has no action and a disabled fieldset", () => {
    expect(LEAD_FORM_INERT_OPEN).not.toContain("action=");
    expect(LEAD_FORM_INERT_OPEN).toContain("<fieldset disabled>");
  });

  it("swaps the sentinel for a live opening that posts to /_lead with this response's token", () => {
    const out = liveLeadPage(page(1), TOKEN);
    expect(out.live).toBe(true);
    expect(out.html).not.toContain(LEAD_FORM_INERT_OPEN);
    expect(out.html).toContain(`action="${LEAD_PATH}"`);
    expect(out.html).toContain(`name="${LEAD_TOKEN_FIELD}" value="${TOKEN}"`);
    expect(out.html).not.toContain("<fieldset disabled>");
  });

  it("swaps every form on the page (contact page and home close)", () => {
    const out = liveLeadPage(page(2), TOKEN);
    expect(out.html.split(`action="${LEAD_PATH}"`).length - 1).toBe(2);
  });

  it("a page with no form is untouched and not live, so it keeps form-action 'none'", () => {
    const html = "<!doctype html><html><body><p>No form</p></body></html>";
    expect(liveLeadPage(html, TOKEN)).toEqual({ html, live: false });
  });

  it("a token that could break out of the attribute is refused, and the page stays inert", () => {
    const out = liveLeadPage(page(1), '"><script>x</script>');
    expect(out.live).toBe(false);
    expect(out.html).toContain(LEAD_FORM_INERT_OPEN);
  });
});
