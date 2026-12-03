import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MARK_HEIGHT, MARK_PATH, MARK_WIDTH, OG_ALT, OG_LINE } from "./_lib/og";
import OpengraphImage, { alt, contentType, size } from "./opengraph-image";
import { isControlPublicAsset, PRODUCT_OG_IMAGE_PATH } from "@/middleware";

/** Issue #26: the share image and the tags that point at it. */
describe("the share image route", () => {
  it("is 1200 x 630 PNG, with the approved line and alt text", () => {
    expect(size).toEqual({ width: 1200, height: 630 });
    expect(contentType).toBe("image/png");
    expect(OG_LINE).toBe("Websites for local businesses across the US.");
    expect(alt).toBe(OG_ALT);
    expect(alt).toBe("CustomerReady. Websites for local businesses across the US.");
    for (const code of [0x2013, 0x2014]) expect(`${OG_LINE} ${alt}`).not.toContain(String.fromCharCode(code));
  });

  it("sits at the app root, so Next serves it at the path the middleware passes through", () => {
    expect(existsSync(join(process.cwd(), "src/app/opengraph-image.tsx"))).toBe(true);
    expect(existsSync(join(process.cwd(), "src/app/control/opengraph-image.tsx"))).toBe(false);
    expect(PRODUCT_OG_IMAGE_PATH).toBe("/opengraph-image");
  });

  it("reads the brand mark, whose stated size matches the file", () => {
    const png = readFileSync(MARK_PATH);
    expect(png.subarray(1, 4).toString("ascii")).toBe("PNG");
    expect(png.readUInt32BE(16)).toBe(MARK_WIDTH);
    expect(png.readUInt32BE(20)).toBe(MARK_HEIGHT);
  });

  it("renders a 1200 x 630 PNG", { timeout: 60_000 }, async () => {
    const res = await OpengraphImage();
    expect(res.headers.get("content-type")).toBe("image/png");
    const png = Buffer.from(await res.arrayBuffer());
    expect(png.subarray(1, 4).toString("ascii")).toBe("PNG");
    expect(png.readUInt32BE(16)).toBe(1200);
    expect(png.readUInt32BE(20)).toBe(630);
  });
});

describe("the root layout's share tags", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it("keeps the title and description, and asks for the large image card", async () => {
    const { metadata } = await import("./layout");
    // Issue #139: the waitlist line came off; the description states the offer in every state.
    const description = "Websites for local businesses anywhere in the US. Foundation is $149 a month, month to month.";
    // Issue #60: the title says what CustomerReady is, not only the brand.
    const title = "CustomerReady | Websites for local businesses";
    expect(metadata.title).toBe(title);
    expect(metadata.description).toBe(description);
    expect(metadata.openGraph).toEqual({ title, description });
    expect(metadata.twitter).toEqual({ card: "summary_large_image", title, description });
    // No canonical here: a child page that set none would inherit the home page's.
    expect(metadata.alternates).toBeUndefined();
  });

  it("builds the image URL on the product domain in production, and on the deployment's own address elsewhere", async () => {
    vi.stubEnv("VERCEL_ENV", "production");
    vi.resetModules();
    const prod = (await import("./layout")).metadata;
    expect(String(prod.metadataBase)).toBe("https://customerready.app/");

    vi.stubEnv("VERCEL_ENV", "preview");
    vi.resetModules();
    const preview = (await import("./layout")).metadata;
    expect(preview.metadataBase).toBeUndefined();
  });
});

/** The home screen and bookmark tile on iPhone and iPad. */
describe("the Apple touch icon", () => {
  it("is a 180 x 180 opaque PNG at the path Safari asks for, and the root layout names it", async () => {
    const png = readFileSync(join(process.cwd(), "public", "apple-touch-icon.png"));
    expect(png.subarray(1, 4).toString("ascii")).toBe("PNG");
    expect(png.readUInt32BE(16)).toBe(180);
    expect(png.readUInt32BE(20)).toBe(180);
    // Colour type 2 is RGB with no alpha: iOS fills a transparent corner with black.
    expect(png[25]).toBe(2);
    expect(isControlPublicAsset("/apple-touch-icon.png")).toBe(true);
    const { metadata } = await import("./layout");
    expect(metadata.icons).toEqual({ apple: "/apple-touch-icon.png" });
  });
});
