import type { ResolvingMetadata } from "next";
import { describe, expect, it } from "vitest";
import { HOME_DESCRIPTION, HOME_TITLE } from "@/app/_lib/page-meta";
import { TAKEDOWN_COPY } from "./copy";
import { generateMetadata } from "./page";

/*
 * Issue #462: the takedown link in an outreach notice previewed as the home
 * page's sales card. Its description and share cards are its own, it stays
 * noindex, and it sets no og:url or canonical.
 */
const IMAGE = [{ url: "https://customerready.app/opengraph-image?x" }];
const PARENT = Promise.resolve({
  openGraph: { title: HOME_TITLE, description: HOME_DESCRIPTION, images: IMAGE },
  twitter: { card: "summary_large_image", title: HOME_TITLE, description: HOME_DESCRIPTION, images: IMAGE },
}) as unknown as ResolvingMetadata;

describe("takedown share card (#462)", () => {
  it("describes the takedown page, not the home page's plans", async () => {
    const m = await generateMetadata(undefined, PARENT);
    expect(m.title).toBe(TAKEDOWN_COPY.title);
    expect(m.description).toBe(TAKEDOWN_COPY.lead);
    expect(m.openGraph).toMatchObject({ title: TAKEDOWN_COPY.title, description: TAKEDOWN_COPY.lead, images: IMAGE });
    expect(m.twitter).toMatchObject({ title: TAKEDOWN_COPY.title, description: TAKEDOWN_COPY.lead, images: IMAGE });
    expect(JSON.stringify(m)).not.toContain("$149");
    expect(JSON.stringify(m)).not.toContain(HOME_TITLE);
  });

  it("stays out of the index, with no og:url and no canonical", async () => {
    const m = await generateMetadata(undefined, PARENT);
    expect(m.robots).toEqual({ index: false, follow: false });
    expect(m.alternates).toBeUndefined();
    expect((m.openGraph as { url?: unknown }).url).toBeUndefined();
  });
});
