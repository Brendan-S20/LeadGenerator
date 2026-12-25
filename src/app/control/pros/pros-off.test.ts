import { describe, expect, it, vi } from "vitest";
import { sitemapPaths } from "@/app/_lib/crawl";
import { DIRECTORY_DOMAIN } from "@/app/_lib/directory/brand";
import { DIRECTORY_INDEXABLE, DIRECTORY_LIVE } from "../_components/launch-flags";
import { directoryIndexable, directoryMetadata } from "./_components/meta";
import SearchPage, { metadata } from "./page";
import TradePage from "./[trade]/page";
import TradeCityPage from "./[trade]/[city]/page";
import ProfilePage, { generateMetadata as profileMetadata } from "./b/[slug]/page";

vi.mock("next/headers", () => ({ headers: async () => new Headers({ host: "localhost" }) }));

const TRADE_PAGES = ["/websites-for-plumbers", "/websites-for-roofers", "/websites-for-hvac"];

/** Issue #125: with the committed flags, every directory route is the plain 404 and noindex. */

async function digestOf(run: () => Promise<unknown>): Promise<string> {
  try {
    await run();
  } catch (err) {
    return String((err as { digest?: unknown }).digest ?? "");
  }
  return "";
}

describe("the directory while DIRECTORY_LIVE and DIRECTORY_INDEXABLE are false", () => {
  it("both flags are committed false", () => {
    expect(DIRECTORY_LIVE).toBe(false);
    expect(DIRECTORY_INDEXABLE).toBe(false);
  });

  it("every route answers 404", async () => {
    expect(await digestOf(() => SearchPage({ searchParams: Promise.resolve({ trade: "roofing" }) }))).toMatch(/404/);
    expect(await digestOf(() => TradePage({ params: Promise.resolve({ trade: "roofing" }) }))).toMatch(/404/);
    expect(await digestOf(() => TradeCityPage({ params: Promise.resolve({ trade: "roofing", city: "ann-arbor" }) }))).toMatch(/404/);
    expect(await digestOf(() => ProfilePage({ params: Promise.resolve({ slug: "oak-roofing" }) }))).toMatch(/404/);
  });

  it("every page's metadata is noindex, nofollow and self-canonical", async () => {
    expect(metadata.robots).toEqual({ index: false, follow: false });
    expect(metadata.alternates?.canonical).toBe(`https://${DIRECTORY_DOMAIN}`);
    expect((await profileMetadata({ params: Promise.resolve({ slug: "oak-roofing" }) })).robots).toEqual({ index: false, follow: false });
  });

  it("indexing needs both flags", () => {
    expect(directoryIndexable({ live: true, indexable: false })).toBe(false);
    expect(directoryIndexable({ live: false, indexable: true })).toBe(false);
    expect(directoryIndexable({ live: true, indexable: true })).toBe(true);
    expect(directoryMetadata("/pros/roofing", "t", "d", { live: true, indexable: true }).robots).toEqual({ index: true, follow: true });
  });

  it("the sitemap never names /pros: the directory is canonical on its own domain", () => {
    expect(sitemapPaths()).not.toContain("/pros");
    expect(sitemapPaths({ samples: false, privacy: false, terms: false })).toEqual(["/", ...TRADE_PAGES]);
  });
});
