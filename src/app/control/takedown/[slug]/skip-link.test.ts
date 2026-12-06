import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import TakedownPage from "./page";

/*
 * Issue #458: /takedown/<slug> was the one public control page without the
 * "Skip to content" link #422 gave the others. The header's first child must be
 * the link, and it must point at the page's <main>.
 */
async function render(sent: string | undefined): Promise<string> {
  const page = await TakedownPage({ params: Promise.resolve({ slug: "example-roofing" }), searchParams: Promise.resolve({ sent }) });
  return renderToStaticMarkup(page);
}

describe("takedown skip link (#458)", () => {
  it.each([undefined, "1", "photo", "text"])("sent=%s: the header opens with a skip link to <main id=\"main\">", async (sent) => {
    const html = await render(sent);
    expect(html).toMatch(/<header class="np-header"[^>]*><a href="#main" class="np-skip">Skip to content<\/a>/);
    expect(html).toContain('<main class="st" id="main">');
    expect(html.match(/id="main"/g)).toHaveLength(1);
  });
});
