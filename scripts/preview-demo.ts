/**
 * Runs the full pipeline against a fixture and writes the rendered site to
 * `out/preview/`. No API keys required: this uses the fixture-replaying
 * provider, so it proves the pipeline, the QA gate, and the renderer, not the
 * live model call.
 *
 *   npx tsx scripts/preview-demo.ts [fixture-name] [theme] [--seed=<slug>]
 *
 * The seed is the tenant's stable identity and it is what ADR-0010 derives the
 * presentation from. It defaults to the fixture name, so the plain command
 * renders the production path rather than a special case. Passing `--seed`
 * renders the same content as a different tenant, which is the only way to look
 * at two businesses on one theme side by side and judge whether they read as
 * two businesses.
 */
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { BusinessFacts } from "../src/lib/schemas/site";
import { setProviders } from "../src/lib/providers";
import { fakeModelProvider, loadFixture } from "../src/lib/providers/models/fake";
import { generateSite } from "../src/lib/pipeline/run";
import { loadFixtureProof } from "../src/lib/pipeline/fixture-proof";
import { checkTheme } from "../src/lib/pipeline/qa";
import { collectImageSlots } from "../src/lib/pipeline/dress";
import { readiness } from "../src/lib/photos/slots";
import { renderSite } from "../src/lib/render/html";
import { THEME_IDS } from "../src/lib/design/themes";
import { derivePresentation } from "../src/lib/design/derive";
import { resolvePresentation } from "../src/lib/design/variation";
import { checkPresentation } from "../src/lib/design/contrast";
import { fixtureClaimsContract } from "../src/app/_lib/sites/fixture-contract";

const args = process.argv.slice(2);
const flags = args.filter((a) => a.startsWith("--"));
const positional = args.filter((a) => !a.startsWith("--"));

const fixture = positional[0] ?? "vandenberg-roofing";
const themeArg = positional[1];
const seedFlag = flags.find((f) => f.startsWith("--seed="))?.slice("--seed=".length);
const seed = seedFlag && seedFlag.length > 0 ? seedFlag : fixture;

const dir = join(process.cwd(), "src/lib/pipeline/__fixtures__", fixture);
const outName = [fixture, themeArg, seedFlag].filter(Boolean).join("-");
const outDir = join(process.cwd(), "out/preview", outName);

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
  /* Loaded through the fixture parser, not through `ProofFeed`, so a feed
     carrying live Business Profile content refuses to render from disk. INV-22. */
  const proof = loadFixtureProof(dir);
  // A preview surface: an invented composite proof feed is allowed here and
  // refused at publish. Ruling 2026-09-21b, 10l.
  // ADR-0026: the replayed copy is gated and rendered at the contract it was
  // recorded under (handoff.json; absent is 1, every fixture today).
  const claimsContract = fixtureClaimsContract(dir);
  const result = await generateSite(facts, { proof, surface: "preview", claimsContract });
  // Optional theme override so the same content can be rendered in every style.
  // The override is applied after generateSite, so QA's checkPlanFit judged the
  // recorded theme, not this one; warn when the override is outside the pack's
  // allowlist so a preview PASS is never mistaken for allowlist proof.
  const override = themeArg as (typeof THEME_IDS)[number] | undefined;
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
  const slots = collectImageSlots(result.pages, facts);

  /* The tenant's presentation, derived from its identity and nothing else.
     Pure, no model, no network. ADR-0010, INV-17. */
  const presentation = derivePresentation(seed, plan.theme, plan.pack);
  const resolved = resolvePresentation(plan.theme, presentation);
  /* Both checks run. `checkTheme` judges the theme's own palette; once an
     accent alternate exists that is no longer the colour on the screen, so the
     presentation is checked too and it is the one that can actually fail. */
  const paletteFindings = [...checkTheme(plan.theme), ...checkPresentation(resolved)];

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
      siteUrl: `https://${fixture}.customerready.app`,
      previewBanner: true,
      presentation,
      ...(claimsContract === 2 ? { claimsContract } : {}),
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
  console.log(
    `presentation    seed "${seed}" -> accent ${resolved.ids.accent} (${resolved.accent.label}), ` +
      `motif ${resolved.ids.motif} (${resolved.motif.label}), rhythm ${resolved.ids.rhythm}`,
  );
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
  console.log(`written to      out/preview/${outName}/`);

  if (blockers.length > 0) process.exit(1);
}

void main();
