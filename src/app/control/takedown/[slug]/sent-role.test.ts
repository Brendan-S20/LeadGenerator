import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import TakedownPage from "./page";

/*
 * Issue #456: the "Request received" block carried role="status" on a <header>,
 * which ARIA in HTML doesn't allow (axe aria-allowed-role). It must be a <div>,
 * like /start's own sent page, and no <header> may carry a role.
 */
async function render(sent: string | undefined): Promise<string> {
  const page = await TakedownPage({ params: Promise.resolve({ slug: "example-roofing" }), searchParams: Promise.resolve({ sent }) });
  return renderToStaticMarkup(page);
}

describe("takedown sent page status role (#456)", () => {
  it.each(["1", "photo", "text"])("?sent=%s puts role=status on a div, never on a header", async (sent) => {
    const html = await render(sent);
    expect(html).toContain('<div class="st-intro" role="status">');
    expect(html).not.toMatch(/<header[^>]*\brole=/);
  });

  it("the form page has no role=status block", async () => {
    const html = await render(undefined);
    expect(html).not.toContain('role="status"');
    expect(html).toContain('<header class="st-intro">');
  });
});
