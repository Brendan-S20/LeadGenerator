import { describe, expect, it, vi } from "vitest";
import type { ServedGateInput } from "@/app/_lib/sites/served-gate";

/**
 * The gate's call shape (issue #82 follow-up): every sample is gated once
 * over all of its photo-free pages together, as before #82, so the
 * cross-page checks see the whole site; only then is each page with a stock
 * hero photo gated again on its own. Pinned by watching the real gate's
 * calls.
 */

const calls: { paths: string[]; owner: string[] }[] = [];

vi.mock("@/app/_lib/sites/served-gate", async (orig) => {
  const real = await orig<typeof import("@/app/_lib/sites/served-gate")>();
  return {
    ...real,
    gateServedBytes: (input: ServedGateInput) => {
      calls.push({ paths: Object.keys(input.pages).sort(), owner: Object.keys(input.ownerPhotos ?? {}) });
      return real.gateServedBytes(input);
    },
  };
});

describe("buildSample's gate calls", () => {
  it("gates all photo-free pages in one call, then each photo page on its own", async () => {
    const { buildSample } = await import("./build");
    const { sampleRegistry } = await import("./registry");
    const { SAMPLE_PHOTOS, sampleOwnerPhotos } = await import("./photos");
    const entry = sampleRegistry().find((e) => e.slug === "cobbanridge-roofing")!;
    calls.length = 0;
    const built = buildSample(entry, "https://customerready.app");
    expect(built.status).toBe("ready");
    if (built.status !== "ready") return;
    const all = Object.keys(built.pages).sort();
    expect(calls[0]).toEqual({ paths: all, owner: [] });
    const photoPages = Object.keys(SAMPLE_PHOTOS["cobbanridge-roofing"].heroes).sort();
    for (const c of calls.slice(1)) expect(c.paths).toHaveLength(1);
    expect(calls.slice(1).map((c) => c.paths[0]).sort()).toEqual(photoPages);
    // Issue #196: the home page carries the direction's three photos (hero, crew, exterior); every other photo page its hero alone.
    for (const c of calls.slice(1)) expect([...c.owner].sort()).toEqual(Object.keys(sampleOwnerPhotos("cobbanridge-roofing", c.paths[0]!)).sort());
  });
});
