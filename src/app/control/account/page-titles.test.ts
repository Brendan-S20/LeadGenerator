import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import type { ResolvedMetadata, ResolvingMetadata } from "next";
import { describe, expect, it } from "vitest";
import { ACCOUNT_DESCRIPTION, ACCOUNT_TITLE, HOME_DESCRIPTION, HOME_TITLE } from "@/app/_lib/page-meta";
import * as billing from "./billing/page";
import * as pay from "./billing/pay/page";
import * as plan from "./plan/page";

/** Issue #823: these pages had no metadata, so each showed the home page's title and $149 description. */
const images = [{ url: "https://customerready.app/opengraph-image?x" }];
const home = { title: { absolute: HOME_TITLE }, description: HOME_DESCRIPTION, images };
const parent = Promise.resolve({ openGraph: home, twitter: { card: "summary_large_image", ...home } } as unknown as ResolvedMetadata) as ResolvingMetadata;

describe("account page titles", () => {
  it.each([
    ["/account/billing", billing],
    ["/account/billing/pay", pay],
    ["/account/plan", plan],
  ])("%s has the account title, description and share text, and noindex", async (_path, page) => {
    const meta = await page.generateMetadata(undefined, parent);
    expect(meta).toEqual({
      title: ACCOUNT_TITLE,
      description: ACCOUNT_DESCRIPTION,
      robots: { index: false, follow: false },
      openGraph: { title: ACCOUNT_TITLE, description: ACCOUNT_DESCRIPTION, images },
      twitter: { card: "summary_large_image", title: ACCOUNT_TITLE, description: ACCOUNT_DESCRIPTION, images },
    });
  });

  it("every page under /account sets its own metadata", () => {
    const pages = readdirSync(__dirname, { recursive: true, encoding: "utf8" }).filter((f) => /(^|\/)page\.tsx$/.test(f));
    expect(pages.length).toBeGreaterThan(3);
    const missing = pages.filter((f) => !/export const metadata\b|as generateMetadata\b|function generateMetadata\b/.test(readFileSync(join(__dirname, f), "utf8")));
    expect(missing).toEqual([]);
  });
});
