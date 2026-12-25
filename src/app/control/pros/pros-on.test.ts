import { renderToStaticMarkup } from "react-dom/server";
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setDirectoryStoreForTests } from "@/app/_lib/directory/wiring";
import { factsFor, seededStore } from "@/app/_lib/directory/testing";
import { DIRECTORY_DISCLOSURE, DIRECTORY_DOMAIN } from "@/app/_lib/directory/brand";

vi.mock("../_components/launch-flags", async (orig) => ({
  ...(await orig<typeof import("../_components/launch-flags")>()),
  DIRECTORY_LIVE: true,
}));
vi.mock("@/lib/domains/published", async (orig) => ({
  ...(await orig<typeof import("@/lib/domains/published")>()),
  isPublicTenant: async (slug: string) => slug !== "hidden-roofing",
}));

let requestHost = "localhost:3000";
vi.mock("next/headers", () => ({ headers: async () => new Headers({ host: requestHost }) }));

const { default: SearchPage } = await import("./page");
const { default: TradePage } = await import("./[trade]/page");
const { default: TradeCityPage } = await import("./[trade]/[city]/page");
const { default: ProfilePage, generateMetadata } = await import("./b/[slug]/page");

function html(el: ReactElement): string {
  return renderToStaticMarkup(el);
}

async function digestOf(run: () => Promise<unknown>): Promise<string> {
  try {
    await run();
  } catch (err) {
    return String((err as { digest?: unknown }).digest ?? "");
  }
  return "";
}

let store: Awaited<ReturnType<typeof seededStore>>;

beforeEach(async () => {
  requestHost = "localhost:3000";
  store = await seededStore({
    "oak-roofing": factsFor("Oak Roofing"),
    "hidden-roofing": factsFor("Hidden Roofing"),
    "late-roofing": factsFor("Late Roofing"),
  });
  store.subscription["late-roofing"] = "past_due";
  setDirectoryStoreForTests(store);
});
afterEach(() => setDirectoryStoreForTests(null));

describe("the directory with DIRECTORY_LIVE mocked on (issue #125)", () => {
  it("search lists only listed businesses, with the disclosure, and stays noindex", async () => {
    const page = html(await SearchPage({ searchParams: Promise.resolve({ trade: "roofing", place: "Ann Arbor" }) }));
    expect(page).toContain(DIRECTORY_DISCLOSURE);
    expect(page).toContain("Oak Roofing");
    expect(page).not.toContain("Hidden Roofing");
    expect(page).not.toContain("Late Roofing");
    const { metadata } = await import("./page");
    expect(metadata.robots).toEqual({ index: false, follow: false });
  });

  it("links carry /pros on a preview host and drop it on the directory's own domain; product links are absolute on both", async () => {
    const render = async () =>
      html(await SearchPage({ searchParams: Promise.resolve({ trade: "roofing" }) })) +
      html(await SearchPage({ searchParams: Promise.resolve({}) })) +
      html(await TradePage({ params: Promise.resolve({ trade: "roofing" }) }));
    const preview = await render();
    for (const s of ['action="/pros"', 'href="/pros/b/oak-roofing"', 'href="/pros/roofing"', 'href="/pros/roofing/ann-arbor"']) expect(preview).toContain(s);
    requestHost = DIRECTORY_DOMAIN;
    const own = await render();
    for (const s of ['action="/"', 'href="/b/oak-roofing"', 'href="/roofing"', 'href="/roofing/ann-arbor"']) expect(own).toContain(s);
    expect(own).not.toContain("/pros");
    for (const page of [preview, own]) {
      expect(page).toContain('href="https://customerready.app/account"');
      expect(page).not.toMatch(/href="\/(account|samples|privacy|terms|#)/);
    }
  });

  it("the trade and trade/city pages list, and an unknown trade or city is 404", async () => {
    expect(html(await TradePage({ params: Promise.resolve({ trade: "roofing" }) }))).toContain("Oak Roofing");
    expect(html(await TradeCityPage({ params: Promise.resolve({ trade: "roofing", city: "ann-arbor" }) }))).toContain("Oak Roofing");
    expect(await digestOf(() => TradePage({ params: Promise.resolve({ trade: "astrology" }) }))).toMatch(/404/);
    expect(await digestOf(() => TradeCityPage({ params: Promise.resolve({ trade: "roofing", city: "atlantis" }) }))).toMatch(/404/);
  });

  it("the profile links to the tenant site, is self-canonical, and 404s when not listed", async () => {
    const page = html(await ProfilePage({ params: Promise.resolve({ slug: "oak-roofing" }) }));
    expect(page).toContain('href="https://oak-roofing.customerready.app/"');
    expect(page).toContain("application/ld+json");
    const meta = await generateMetadata({ params: Promise.resolve({ slug: "oak-roofing" }) });
    expect(meta.alternates?.canonical).toBe(`https://${DIRECTORY_DOMAIN}/b/oak-roofing`);
    expect(meta.robots).toEqual({ index: false, follow: false });
    for (const slug of ["hidden-roofing", "late-roofing", "ghost", "BAD SLUG"]) {
      expect(await digestOf(() => ProfilePage({ params: Promise.resolve({ slug }) })), slug).toMatch(/404/);
    }
  });

  it("an opt-out or a canceled plan takes the profile down on the next request; reactivating restores it", async () => {
    store.subscription["oak-roofing"] = "canceled";
    expect(await digestOf(() => ProfilePage({ params: Promise.resolve({ slug: "oak-roofing" }) }))).toMatch(/404/);
    store.subscription["oak-roofing"] = "active";
    expect(html(await ProfilePage({ params: Promise.resolve({ slug: "oak-roofing" }) }))).toContain("Oak Roofing");
    await store.withdraw("oak-roofing", { at: new Date("2026-11-09T13:00:00Z") });
    expect(await digestOf(() => ProfilePage({ params: Promise.resolve({ slug: "oak-roofing" }) }))).toMatch(/404/);
    expect(html(await SearchPage({ searchParams: Promise.resolve({ trade: "roofing" }) }))).not.toContain("Oak Roofing");
  });
});
