import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { BusinessFacts } from "@/lib/schemas/site";
import { useStoreBackend, TEST_BACKEND } from "@/app/_lib/testing/store-backend";
import { saveProspect } from "@/app/_lib/sites/store";
import { verifyPreviewToken } from "@/app/_lib/preview-token";
import { previewLinkDeps, runPreviewLinkCli, type PreviewLinkDeps } from "./preview-link-cli";

/**
 * Backlog 10b, `npm run preview:link <slug>`. Runs against whichever backend
 * DATA_BACKEND names (files by default; a fresh fake Db per test under
 * `DATA_BACKEND=postgres`), through the exact deps the script binds
 * (`previewLinkDeps`: the store's `loadProspect`, the product's `siteLinkFor`).
 */

useStoreBackend();

const SECRET = "preview-link-test-secret-0123456789abcdef";
const VANDENBERG = join(process.cwd(), "src/lib/pipeline/__fixtures__/vandenberg-roofing");
const SLUG = "alpha-roofing";

let dir: string;
const saved: Record<string, string | undefined> = {};

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "northlight-preview-link-"));
  for (const k of ["NORTHLIGHT_PROSPECTS_DIR", "NORTHLIGHT_SITES_DIR", "PREVIEW_SHARE_SECRET"]) saved[k] = process.env[k];
  process.env.NORTHLIGHT_PROSPECTS_DIR = join(dir, "prospects");
  process.env.NORTHLIGHT_SITES_DIR = join(dir, "sites");
  process.env.PREVIEW_SHARE_SECRET = SECRET;
});

afterEach(() => {
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  rmSync(dir, { recursive: true, force: true });
});

async function seed(slug = SLUG): Promise<void> {
  const facts = BusinessFacts.parse(JSON.parse(readFileSync(join(VANDENBERG, "facts.json"), "utf8")) as unknown);
  await saveProspect({ slug, facts });
}

async function run(argv: string[], deps: PreviewLinkDeps = previewLinkDeps) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await runPreviewLinkCli(argv, { out: (l) => out.push(l), err: (l) => err.push(l) }, deps);
  return { code, out, err };
}

describe(`npm run preview:link (${TEST_BACKEND} backend)`, () => {
  it("prints exactly one line, the tenant host with a share token that verifies for this slug and no other", async () => {
    await seed();
    const { code, out, err } = await run([SLUG]);
    expect(code).toBe(0);
    expect(err).toEqual([]);
    expect(out).toHaveLength(1);
    const url = new URL(out[0]!);
    expect(url.protocol).toBe("https:");
    expect(url.host).toBe(`${SLUG}.customerready.app`);
    expect(url.pathname).toBe("/");
    expect([...url.searchParams.keys()]).toEqual(["k"]);
    const token = url.searchParams.get("k")!;
    expect((await verifyPreviewToken(SLUG, token)).ok).toBe(true);
    expect((await verifyPreviewToken("bravo-roofing", token)).ok).toBe(false);
    if (TEST_BACKEND === "files") expect(existsSync(join(dir, "sites"))).toBe(false);
  });

  it("refuses an unknown slug, exit 1, and mints nothing", async () => {
    await seed();
    let minted = 0;
    const deps: PreviewLinkDeps = {
      ...previewLinkDeps,
      link: async (slug) => {
        minted += 1;
        return await previewLinkDeps.link(slug);
      },
    };
    const { code, out, err } = await run(["nobody-here"], deps);
    expect(code).toBe(1);
    expect(out).toEqual([]);
    expect(err.join("\n")).toContain("no prospect record for nobody-here");
    expect(minted).toBe(0);
  });

  it("refuses a slug that is not a DNS label before reading the store", async () => {
    let reads = 0;
    const deps: PreviewLinkDeps = { prospectExists: async () => ((reads += 1), true), link: previewLinkDeps.link };
    for (const bad of ["Alpha", "a.b", "a_b", "-a", "a".repeat(64), "../etc"]) {
      const { code, out } = await run([bad], deps);
      expect(code, bad).toBe(2);
      expect(out, bad).toEqual([]);
    }
    expect(reads).toBe(0);
  });

  it("usage errors exit 2: no slug, two slugs, any flag", async () => {
    for (const argv of [[], [SLUG, "bravo"], ["--help"], ["--slug", SLUG]]) {
      const { code, out } = await run(argv);
      expect(code, argv.join(" ")).toBe(2);
      expect(out).toEqual([]);
    }
  });

  it("without PREVIEW_SHARE_SECRET refuses, exit 3, stdout empty", async () => {
    await seed();
    delete process.env.PREVIEW_SHARE_SECRET;
    const { code, out, err } = await run([SLUG]);
    expect(code).toBe(3);
    expect(out).toEqual([]);
    expect(err.join("\n")).toContain("PREVIEW_SHARE_SECRET must be set");
  });

  it("an error never carries its message to stderr, so a token or link inside one is not printed", async () => {
    const planted = "https://alpha-roofing.customerready.app/?k=1.planted.token";
    const failing: PreviewLinkDeps = {
      prospectExists: async () => true,
      link: async () => {
        throw new Error(planted);
      },
    };
    const minted = await run([SLUG], failing);
    expect(minted.code).toBe(3);
    expect(minted.err.join("\n")).not.toContain("planted");
    const unreadable = await run([SLUG], { prospectExists: async () => { throw new Error(planted); }, link: previewLinkDeps.link });
    expect(unreadable.code).toBe(3);
    expect(unreadable.err.join("\n")).not.toContain("planted");
  });
});
