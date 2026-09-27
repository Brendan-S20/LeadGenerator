import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import { setProviders } from "@/lib/providers";
import { fakeModelProvider } from "@/lib/providers/models/fake";
import { ownerMediaPath, type OwnerPhotoMap } from "@/lib/photos/owner";
import { BusinessFacts } from "@/lib/schemas/site";
import { parseFixtureProof } from "@/lib/pipeline/fixture-proof";

/**
 * The served-bytes gate carries the owner image rule (ADR-0019 decision 6)
 * into the rendered gate. Its map defaults to empty, never to the map the
 * stored inputs carry: the rule trusts the map it is given, so a stored map is
 * no evidence of approval. Synthetic photo record only (U6).
 */

const pinnedBackend = vi.hoisted(() => {
  const previous = process.env.DATA_BACKEND;
  process.env.DATA_BACKEND = "files";
  return previous;
});
afterAll(() => {
  if (pinnedBackend === undefined) delete process.env.DATA_BACKEND;
  else process.env.DATA_BACKEND = pinnedBackend;
});

const { requestSite } = await import("./generate");
const store = await import("./store");
const { renderFromInputs } = await import("./render");
const { gateServedBytes } = await import("./served-gate");

const VANDENBERG = join(process.cwd(), "src/lib/pipeline/__fixtures__/vandenberg-roofing");
const SLUG = "alpha-roofing";
const ID = "5b0a7c1e-2d3f-4a5b-8c6d-7e8f9a0b1c2d";

describe("gateServedBytes and owner photos", () => {
  it("fails a drawn owner photo unless the caller hands the gate its approved map", async () => {
    const dir = mkdtempSync(join(tmpdir(), "northlight-served-gate-"));
    try {
      const roots = { prospectsRoot: join(dir, "prospects"), sitesRoot: join(dir, "sites") };
      const facts = BusinessFacts.parse(JSON.parse(readFileSync(join(VANDENBERG, "facts.json"), "utf8")) as unknown);
      const proof = parseFixtureProof(readFileSync(join(VANDENBERG, "proof.json"), "utf8"), "proof.json");
      await store.saveProspect({ slug: SLUG, facts, proof }, roots);
      setProviders({ models: fakeModelProvider(VANDENBERG), places: null as never, gbp: null as never, domains: null as never, email: null as never, outbound: null as never });
      expect((await requestSite(SLUG, { roots, stockPort: null, timeoutMs: 10_000 })).status).toBe("ready");
      const served = await store.readServedSite(SLUG, roots);
      const base = served!.inputs!;

      const set = (format: "avif" | "webp") => ({ 640: ownerMediaPath(ID, 640, format), 1280: ownerMediaPath(ID, 1280, format) });
      const map: OwnerPhotoMap = {
        crew: { mediaId: ID, slot: "crew", variants: { avif: set("avif"), webp: set("webp") }, width: 2400, height: 1600, alt: "Alpha Roofing crew on a job" },
      };
      const inputs = { ...base, ownerPhotos: map };
      const pages = renderFromInputs(inputs, { facts, proof });
      expect(Object.values(pages).some((html) => html.includes(`/_media/${ID}/`))).toBe(true);

      const rules = (r: ReturnType<typeof gateServedBytes>) => [...new Set(r.qa.findings.filter((f) => f.severity === "blocker").map((f) => f.rule))];
      const withMap = gateServedBytes({ inputs, pages, facts, proof, ownerPhotos: map });
      expect(rules(withMap)).toEqual([]);
      expect(withMap.passed).toBe(true);

      const stored = gateServedBytes({ inputs, pages, facts, proof });
      expect(stored.passed).toBe(false);
      expect(rules(stored)).toEqual(["ADR-0019 image-unresolved"]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
