import { describe, expect, it } from "vitest";
import { metadata } from "./not-found";

/** The 404 page must not set its own robots tag: Next.js adds `noindex` on every 404. */
describe("not-found metadata", () => {
  it("keeps its own title but leaves the robots tag to Next.js", () => {
    expect(metadata.title).toBe("Page not found | CustomerReady");
    expect(metadata.robots).toBeUndefined();
  });
});
