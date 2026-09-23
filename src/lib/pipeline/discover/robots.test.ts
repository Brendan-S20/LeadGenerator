import { describe, expect, it } from "vitest";
import { parseRobots } from "./robots";

/** RFC 9309 semantics, the ones a crawler most often gets wrong. */

describe("robots.txt parsing, RFC 9309", () => {
  it("a bare Disallow: / under * blocks every path but robots.txt itself", () => {
    const p = parseRobots("User-agent: *\nDisallow: /\n");
    expect(p.isAllowed("/")).toBe(false);
    expect(p.isAllowed("/about")).toBe(false);
    expect(p.isAllowed("/robots.txt")).toBe(true);
  });

  it("an empty Disallow allows everything", () => {
    const p = parseRobots("User-agent: *\nDisallow:\n");
    expect(p.isAllowed("/anything")).toBe(true);
  });

  it("a group naming Northlight replaces the * group rather than adding to it", () => {
    const text = "User-agent: *\nDisallow: /\n\nUser-agent: Northlight\nDisallow: /private\n";
    const p = parseRobots(text);
    expect(p.isAllowed("/about")).toBe(true);
    expect(p.isAllowed("/private/x")).toBe(false);
  });

  it("matches the product token case-insensitively, full token or short name", () => {
    expect(parseRobots("User-agent: NORTHLIGHT-DISCOVER\nDisallow: /\n").isAllowed("/")).toBe(false);
    expect(parseRobots("user-agent: northlight\ndisallow: /\n").isAllowed("/")).toBe(false);
    // Another crawler's group does not bind us.
    expect(parseRobots("User-agent: Googlebot\nDisallow: /\n").isAllowed("/")).toBe(true);
  });

  it("merges every group that names us", () => {
    const text = "User-agent: Northlight\nDisallow: /a\n\nUser-agent: Northlight-Discover\nDisallow: /b\n";
    const p = parseRobots(text);
    expect(p.isAllowed("/a")).toBe(false);
    expect(p.isAllowed("/b")).toBe(false);
    expect(p.isAllowed("/c")).toBe(true);
  });

  it("consecutive user-agent lines share one group", () => {
    const p = parseRobots("User-agent: Googlebot\nUser-agent: Northlight\nDisallow: /x\n");
    expect(p.isAllowed("/x")).toBe(false);
  });

  it("the longest match wins, and allow wins a tie", () => {
    const p = parseRobots("User-agent: *\nDisallow: /wp-admin/\nAllow: /wp-admin/admin-ajax.php\nAllow: /tie\nDisallow: /tie\n");
    expect(p.isAllowed("/wp-admin/options.php")).toBe(false);
    expect(p.isAllowed("/wp-admin/admin-ajax.php")).toBe(true);
    expect(p.isAllowed("/tie")).toBe(true);
  });

  it("supports * wildcards and the $ end anchor", () => {
    const p = parseRobots("User-agent: *\nDisallow: /*.pdf$\nDisallow: /search*q=\n");
    expect(p.isAllowed("/files/price.pdf")).toBe(false);
    expect(p.isAllowed("/files/price.pdf?v=2")).toBe(true);
    expect(p.isAllowed("/search?q=roof")).toBe(false);
  });

  it("reads crawl-delay from the governing group only", () => {
    expect(parseRobots("User-agent: Northlight\nCrawl-delay: 7\nDisallow:\n").crawlDelaySeconds).toBe(7);
    expect(parseRobots("User-agent: Otherbot\nCrawl-delay: 30\n").crawlDelaySeconds).toBeUndefined();
  });

  it("ignores comments and unknown lines, and a file with no groups allows all", () => {
    const p = parseRobots("# nothing to see\nSitemap: https://x.test/sitemap.xml\nnonsense line\n");
    expect(p.isAllowed("/")).toBe(true);
  });

  it("collects Sitemap lines wherever they sit, without opening or closing a group", () => {
    const p = parseRobots("Sitemap: https://a.test/one.xml\nUser-agent: *\nSitemap: https://a.test/two.xml\nDisallow: /private\n");
    expect(p.sitemaps).toEqual(["https://a.test/one.xml", "https://a.test/two.xml"]);
    // The Sitemap line between the agent and its rule did not detach the rule.
    expect(p.isAllowed("/private/x")).toBe(false);
    expect(parseRobots("Sitemap: https://a.test/s.xml\n").sitemaps).toEqual(["https://a.test/s.xml"]);
  });
});
