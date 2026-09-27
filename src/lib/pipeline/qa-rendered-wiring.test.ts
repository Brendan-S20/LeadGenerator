import { describe, expect, it, vi } from "vitest";
import { join } from "node:path";
import { BusinessFacts } from "@/lib/schemas/site";
import { fakeModelProvider, loadFixture } from "@/lib/providers/models/fake";
import { setProviders } from "@/lib/providers";
import { generateSite } from "./run";
import { loadFixtureProof } from "./fixture-proof";

/**
 * INV-29 S2, end to end: a planted images.pexels.com URL in a rendered
 * fixture page fails the generation, not just the gate function. The
 * renderer is wrapped so its real output for the roofing fixture's home page
 * carries one hotlinked image; everything else is the real pipeline.
 */

const PLANTED = "https://images.pexels.com/photos/1000001/pexels-photo-1000001.jpeg";
let plant = false;

vi.mock("@/lib/render/html", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/render/html")>();
  return {
    ...real,
    renderSite: (input: Parameters<typeof real.renderSite>[0]) => {
      const html = real.renderSite(input);
      return plant && input.activePath === "/" ? html.replace("</main>", `<img src="${PLANTED}" alt=""></main>`) : html;
    },
  };
});

const ROOFING = join(process.cwd(), "src/lib/pipeline/__fixtures__/vandenberg-roofing");

describe("S2 wired into generateSite", () => {
  it("fails the generation when a rendered fixture page loads an image from images.pexels.com", async () => {
    setProviders({
      models: fakeModelProvider(ROOFING),
      places: null as never,
      gbp: null as never,
      domains: null as never,
      email: null as never,
      outbound: null as never,
    });
    const facts = BusinessFacts.parse(loadFixture(ROOFING, "facts.json"));
    const options = { proof: loadFixtureProof(ROOFING), siteUrl: "https://vandenberg-roofing.customerready.app" };

    plant = false;
    expect((await generateSite(facts, options)).qa.passed).toBe(true);

    plant = true;
    const result = await generateSite(facts, options);
    expect(result.qa.passed).toBe(false);
    const s2 = result.qa.findings.filter((f) => f.rule === "INV-29 S2 third-party-image");
    expect(s2).toHaveLength(1);
    expect(s2[0]!.severity).toBe("blocker");
    expect(s2[0]!.where).toBe("/ <img src>");
    expect(s2[0]!.detail).toContain("images.pexels.com");
  });
});
