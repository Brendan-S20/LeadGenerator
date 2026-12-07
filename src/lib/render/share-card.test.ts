import { describe, expect, it } from "vitest";
import { withCanonical } from "@/app/_lib/indexing/crawl";
import { vandenbergFacts } from "@/app/_lib/publish/testing";
import { SHARE_TAGS, shareTags } from "./html";
import { shareCard, shareCardName, shareCardTrade } from "./share-card";

const page = { path: "/", title: "Title", metaDescription: "Description" };
const facts = (displayName: string, service: string) => {
  const base = vandenbergFacts();
  return { ...base, displayName, services: [{ ...base.services[0]!, name: service }] };
};

describe("share card text (issue #485)", () => {
  it("is escaped in the tags", () => {
    const card = shareCard(facts(`A&B "Best" <script>`, "Roof repair"), "trades_replacement")!;
    const tags = shareTags(page, "https://a.example", card);
    expect(tags).toContain("A&amp;B &quot;Best&quot; &lt;script&gt;");
    expect(tags).not.toContain("<script>");
  });

  it("holds the name and trade only", () => {
    const f = facts("Vandenberg Roofing", "Roof repair");
    const card = shareCard(f, "trades_replacement")!;
    expect(card).toEqual({ name: "Vandenberg Roofing", trade: "Roofing", alt: "Vandenberg Roofing, Roofing" });
  });

  it("shows no trade it cannot tell from the first service", () => {
    expect(shareCardTrade(facts("Acme", "General help"), "trades_replacement")).toBeNull();
  });

  it("draws no card for a name the built-in font cannot draw, and drops emoji and symbols", () => {
    expect(shareCardName("Łukasz Roofing")).toBeNull();
    expect(shareCard(facts("屋根", "Roof repair"), "trades_replacement")).toBeNull();
    expect(shareCardName("Joe’s Roofing 🏠 ®")).toBe("Joe’s Roofing");
  });

  it("moves with the canonical origin, and the sample document's strip takes every tag", () => {
    const card = shareCard(vandenbergFacts(), "trades_replacement");
    const html = `<head><link rel="canonical" href="https://a.example">\n${shareTags(page, "https://a.example", card)}\n</head>`;
    for (const indexable of [true, false]) {
      const moved = withCanonical(html, indexable, "https://www.owner.example", "/");
      expect(moved).toContain('<meta property="og:image" content="https://www.owner.example/_share-card.png">');
      expect(moved).toContain('<meta name="twitter:image" content="https://www.owner.example/_share-card.png">');
    }
    expect(html.replace(SHARE_TAGS, "")).not.toMatch(/og:|twitter:/);
  });
});
