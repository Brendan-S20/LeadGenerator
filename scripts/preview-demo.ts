/**
 * Runs the full pipeline against a fixture and writes the rendered site to
 * `out/preview/`. No API keys required: this uses the fixture-replaying
 * provider, so it proves the pipeline, the QA gate, and the renderer, not the
 * live model call.
 *
 *   npx tsx scripts/preview-demo.ts [fixture-name]
 */
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { BusinessFacts, ProofFeed } from "../src/lib/schemas/site";
import { setProviders } from "../src/lib/providers";
import { fakeModelProvider, loadFixture } from "../src/lib/providers/models/fake";
import { generateSite } from "../src/lib/pipeline/run";
import { checkTheme } from "../src/lib/pipeline/qa";
import { collectImageSlots } from "../src/lib/pipeline/dress";
import { readiness } from "../src/lib/photos/slots";
import { renderSite } from "../src/lib/render/html";
import { THEME_IDS } from "../src/lib/design/themes";

const fixture = process.argv[2] ?? "vandenberg-roofing";
const dir = join(process.cwd(), "src/lib/pipeline/__fixtures__", fixture);
const outDir = join(process.cwd(), "out/preview", process.argv[3] ? `${fixture}-${process.argv[3]}` : fixture);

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
  const proof = existsSync(join(dir, "proof.json"))
    ? ProofFeed.parse(loadFixture(dir, "proof.json"))
    : undefined;
  const result = await generateSite(facts);
  // Optional theme override so the same content can be rendered in every style.
  // The override is applied after generateSite, so QA's checkPlanFit judged the
  // recorded theme, not this one; warn when the override is outside the pack's
  // allowlist so a preview PASS is never mistaken for allowlist proof.
  const override = process.argv[3] as (typeof THEME_IDS)[number] | undefined;
  const plan = override ? { ...result.plan, theme: override } : result.plan;
  if (override) {
    const { PACKS } = await import("../src/lib/industry/packs");
    const allowed = PACKS[result.plan.pack]?.themes ?? [];
    if (!allowed.includes(override)) {
      console.log(
        `note            ${override} is not in ${result.plan.pack}'s allowlist; this render bypasses checkPlanFit`,
      );
    }
  }
  const paletteFindings = checkTheme(plan.theme);
  const slots = collectImageSlots(result.pages, facts);

  mkdirSync(outDir, { recursive: true });
  const paths = result.pages.map((p) => p.path);
  void THEME_IDS;

  for (const page of result.pages) {
    const html = renderSite({
      facts,
      plan,
      pages: result.pages,
      activePath: page.path,
      proof,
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
  console.log(`theme           ${plan.theme}`);
  console.log(`pack            ${plan.pack}`);
  console.log(`pages           ${result.pages.length}`);
  console.log(`home copy       ${result.qa.metrics.words} words, grade ${result.qa.metrics.readingGrade}`);
  const photos = readiness(plan.pack, new Set());
  console.log(`image slots     ${slots.length} in the layout`);
  console.log(`photos needed   ${photos.required} from the owner: ${photos.missing.map((m) => m.id).join(", ")}`);
  const viaHandoff = existsSync(join(dir, "handoff.json"));
  console.log(
    `generation      $${result.costUsd.toFixed(4)} in ${result.ms}ms ` +
      (viaHandoff
        ? "(handoff recording, cost not measured; see ADR-0009)"
        : "(fixture replay, not a live call)"),
  );
  console.log(`qa gate         ${blockers.length === 0 ? "PASS" : `FAIL, ${blockers.length} blockers`}`);
  for (const f of findings) console.log(`  [${f.severity}] ${f.rule} at ${f.where}: ${f.detail}`);
  console.log(`written to      out/preview/${process.argv[3] ? `${fixture}-${process.argv[3]}` : fixture}/`);

  if (blockers.length > 0) process.exit(1);
}

void main();
