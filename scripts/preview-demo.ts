/**
 * Runs the full pipeline against a fixture and writes the rendered site to
 * `out/preview/`. No API keys required: this uses the fixture-replaying
 * provider, so it proves the pipeline, the QA gate, and the renderer, not the
 * live model call.
 *
 *   npx tsx scripts/preview-demo.ts [fixture-name]
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { BusinessFacts } from "../src/lib/schemas/site";
import { setProviders } from "../src/lib/providers";
import { fakeModelProvider, loadFixture } from "../src/lib/providers/models/fake";
import { generateSite } from "../src/lib/pipeline/run";
import { checkPalette } from "../src/lib/pipeline/qa";
import { collectImageSlots } from "../src/lib/pipeline/dress";
import { renderSite } from "../src/lib/render/html";

const fixture = process.argv[2] ?? "vandenberg-roofing";
const dir = join(process.cwd(), "src/lib/pipeline/__fixtures__", fixture);
const outDir = join(process.cwd(), "out/preview", fixture);

function localize(html: string, paths: string[]): string {
  let out = html;
  for (const p of paths) {
    const file = p === "/" ? "index.html" : `${p.replace(/^\//, "")}.html`;
    out = out.split(`href="${p}"`).join(`href="${file}"`);
  }
  return out;
}

async function main() {
  setProviders({
    models: fakeModelProvider(dir),
    places: null as never,
    gbp: null as never,
    domains: null as never,
    email: null as never,
    outbound: null as never,
  });

  const facts = BusinessFacts.parse(loadFixture(dir, "facts.json"));
  const result = await generateSite(facts);
  const paletteFindings = checkPalette(result.plan.palette);
  const slots = collectImageSlots(result.pages, facts);

  mkdirSync(outDir, { recursive: true });
  const paths = result.pages.map((p) => p.path);

  for (const page of result.pages) {
    const html = renderSite({
      facts,
      plan: result.plan,
      pages: result.pages,
      activePath: page.path,
      siteUrl: `https://${fixture}.northlight.site`,
      previewBanner: true,
    });
    const name = page.path === "/" ? "index.html" : `${page.path.replace(/^\//, "")}.html`;
    writeFileSync(join(outDir, name), localize(html, paths), "utf8");
  }

  const findings = [...result.qa.findings, ...paletteFindings];
  const blockers = findings.filter((f) => f.severity === "blocker");

  console.log(`fixture         ${fixture}`);
  console.log(`business        ${facts.displayName}, ${facts.city ?? "unknown city"}`);
  console.log(`pages           ${result.pages.length}`);
  console.log(`image slots     ${slots.length} pending`);
  console.log(`generation      $${result.costUsd.toFixed(4)} in ${result.ms}ms (fixture replay, not a live call)`);
  console.log(`qa gate         ${blockers.length === 0 ? "PASS" : `FAIL, ${blockers.length} blockers`}`);
  for (const f of findings) console.log(`  [${f.severity}] ${f.rule} at ${f.where}: ${f.detail}`);
  console.log(`written to      out/preview/${fixture}/`);

  if (blockers.length > 0) process.exit(1);
}

void main();
