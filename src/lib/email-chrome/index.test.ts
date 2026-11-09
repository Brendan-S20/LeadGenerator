import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { CONTACT_INBOX } from "@/app/control/_components/launch-flags";
import { brandedHtmlFromText, emailShell, escapeHtml, lineToHtml, textToHtml } from "./index";

const HERE = dirname(fileURLToPath(import.meta.url));

describe("email chrome: INV-8", () => {
  it("imports neither providers/email nor providers/outbound, and names no template", () => {
    const src = readFileSync(join(HERE, "index.ts"), "utf8");
    expect(src).not.toMatch(/from\s+["'][^"']*providers\//);
    expect(src).not.toMatch(/import\s*\(/);
    expect(src).not.toMatch(/\b(magic_link|receipt|ops_alert|preview_invite|review_request|review_reminder)\b"/);
  });
});

describe("email chrome: escaping", () => {
  it("escapes every HTML-significant character", () => {
    expect(escapeHtml(`<a href="x" onclick='y'>&</a>`)).toBe("&lt;a href=&quot;x&quot; onclick=&#39;y&#39;&gt;&amp;&lt;/a&gt;");
  });

  it("caller text cannot inject a tag, an attribute or a script link", () => {
    const hostile = [
      `<script>alert(1)</script>`,
      `<img src=x onerror=alert(1)>`,
      `javascript:alert(1)`,
      `https://evil.example/"><script>alert(1)</script>`,
      `https://ok.example/?a=1&b=<b>`,
      `"><svg onload=alert(1)>`,
    ].join("\n");
    const html = brandedHtmlFromText({ subject: `</title><script>x</script>`, text: hostile });
    expect(html).not.toMatch(/<script/i);
    expect(html).not.toMatch(/<img src=x/i);
    expect(html).not.toMatch(/<svg/i);
    expect(html).not.toMatch(/href="javascript:/i);
    expect(html).toContain("&lt;/title&gt;&lt;script&gt;x&lt;/script&gt;");
    // A link stops at the quote, and its href is escaped.
    expect(html).toContain('href="https://evil.example/"');
    expect(html).toContain('href="https://ok.example/?a=1&amp;b="');
    // Every tag in the output is one the shell itself writes.
    const tags = new Set([...html.matchAll(/<([a-z]+)[\s>]/gi)].map((m) => m[1]!.toLowerCase()));
    expect([...tags].sort()).toEqual(["a", "body", "br", "head", "html", "img", "meta", "p", "table", "td", "title", "tr"]);
  });

  it("links only http(s) runs and leaves trailing sentence punctuation outside the link", () => {
    expect(lineToHtml("See https://a.example/x.")).toBe(
      'See <a href="https://a.example/x" style="color:#12684C;text-decoration:underline;word-break:break-all">https://a.example/x</a>.',
    );
    expect(lineToHtml("ftp://a.example mailto:x@y.example")).toBe("ftp://a.example mailto:x@y.example");
  });
});

describe("email chrome: words in, the same words out", () => {
  it("keeps every word of the text, in order, as paragraphs and line breaks", () => {
    const text = "Hi,\n\nLine one\nLine two\n\nhttps://a.example/p?t=1&u=2\n\nBye.";
    const html = textToHtml(text);
    const visible = html.replace(/<br>\n/g, "\n").replace(/<\/p>\n<p[^>]*>/g, "\n\n").replace(/<[^>]+>/g, "").replace(/&amp;/g, "&");
    expect(visible).toBe(text.replace("https://a.example/p?t=1&u=2", "https://a.example/p?t=1&u=2"));
  });

  it("has the ink header, the accent rule, the lockup with alt text, and the support footer", () => {
    const html = emailShell({ title: "T", bodyHtml: "<p>b</p>" });
    expect(html).toContain("background:#122019");
    expect(html).toContain("border-bottom:4px solid #12684C");
    expect(html).toContain('src="https://customerready.app/brand/customerready-lockup-reverse.png"');
    expect(html).toContain('alt="CustomerReady"');
    expect(html).toContain(`href="mailto:${CONTACT_INBOX}"`);
    expect(html).not.toMatch(/\u2014/);
  });

  it("the support line is the KK10-C1 constant, and there is no fallback when it is null", () => {
    expect(emailShell({ title: "T", bodyHtml: "", supportAddress: null })).not.toContain("mailto:");
    expect(readFileSync(join(HERE, "index.ts"), "utf8")).not.toContain(CONTACT_INBOX);
  });

  it("refuses an asset origin that is not https", () => {
    expect(() => emailShell({ title: "T", bodyHtml: "", assetOrigin: "http://x.example" })).toThrow();
    expect(() => emailShell({ title: "T", bodyHtml: "", assetOrigin: 'https://x.example"><script>' })).toThrow();
  });
});
