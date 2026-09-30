/**
 * Template footprint audit. docs/08-seo-standard.md section 5; BACKLOG
 * "Template footprint audit".
 *
 *   npm run footprint [-- --out=out/footprint --seeds=24]
 *
 * Renders both fixtures as PUBLISHED pages (previewBanner false, so no preview
 * banner or owner block, which never reach an indexed page) in all five themes
 * and measures how alike the output is across tenants:
 *
 *   1. Template text. Every visible block, with the tenant's facts masked to
 *      slots ({name}, {phone}, {place}, ...) and the tenant's own authored
 *      copy (plan, pages and proof, the model's side) masked to {tenant}. What
 *      is left is words the code wrote, identical for every tenant that renders
 *      the same section. Reported as a fraction of visible words, per site, with
 *      the strings that drive it and the source file each one comes from.
 *   2. Cross-tenant sharing. Masked blocks, sentences and 5-word shingles one
 *      tenant shares with the other, same theme.
 *   3. Skeleton. Tag-and-class token 5-gram shingles, root-to-node paths, class
 *      vocabulary and CSS rule sets, compared across tenants, across themes, and
 *      across synthetic tenants: the vandenberg content under N synthetic seeds
 *      per theme, which isolates what ADR-0010's presentation axes vary.
 *   4. Structured data. JSON-LD shape (key paths and types, values dropped).
 *
 * Thresholds: none is sourced. docs/08 section 5 is Google's qualitative
 * language [G] and a consensus-level design rule; docs/10 carries no number.
 * This script measures and never passes or fails. Touches no store, no
 * database, no network.
 */
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { BusinessFacts } from "../src/lib/schemas/site";
import type { BusinessFacts as Facts, SitePage, SitePlan } from "../src/lib/schemas/site";
import { setProviders } from "../src/lib/providers";
import { fakeModelProvider, loadFixture } from "../src/lib/providers/models/fake";
import { generateSite } from "../src/lib/pipeline/run";
import { loadFixtureProof } from "../src/lib/pipeline/fixture-proof";
import { renderSite } from "../src/lib/render/html";
import { fixtureClaimsContract } from "../src/app/_lib/sites/fixture-contract";
import type { ClaimsContract } from "../src/lib/schemas/site";
import { derivePresentation } from "../src/lib/design/derive";
import { THEME_IDS, type ThemeId } from "../src/lib/design/themes";
import {
  cssRules,
  jaccard,
  jsonShape,
  maskFacts,
  parseDocument,
  sentences,
  sha256,
  sharedText,
  shingles,
  words,
  type FactMask,
  type ParsedDocument,
} from "../src/lib/seo/footprint";

const ROOT = process.cwd();
const flag = (name: string, fallback: string) =>
  process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? fallback;
const OUT = join(ROOT, flag("out", "out/footprint"));
const SEEDS = Number(flag("seeds", "24"));
/* Any fixture directory names, comma separated. Rerun over recorded live
   generations when they exist: the composites are hand written, so they say
   nothing about how alike the model's own phrasing is across tenants. */
const FIXTURES = flag("fixtures", "vandenberg-roofing,bare-listing").split(",").filter(Boolean);
const THRESHOLD = "no sourced threshold";

interface Tenant {
  fixture: string;
  facts: Facts;
  plan: SitePlan;
  pages: SitePage[];
  proof: ReturnType<typeof loadFixtureProof>;
  mask: FactMask;
  authored: string[];
  /** ADR-0026: the fixture's recorded contract, rendered at. */
  claimsContract: ClaimsContract;
}

const round = (n: number) => Math.round(n * 1000) / 1000;
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);
const stats = (xs: number[]) => ({ n: xs.length, min: round(Math.min(...xs)), mean: round(mean(xs)), max: round(Math.max(...xs)) });

/* Keys whose values are identifiers, not words a visitor reads ("kind":
   "call", "sections": ["services"]). Counting them as tenant copy would hide
   the template's own "Call" and "Services". */
const STRUCTURAL_KEYS = new Set([
  "kind", "href", "path", "sections", "imageSlot", "sourceField", "beforeSlot", "afterSlot", "slot", "slotId",
  "theme", "pack", "tone", "provenance", "id", "tenantId", "source", "honest", "position",
]);
function stringLeaves(value: unknown, out: string[] = [], skip: ReadonlySet<string> = STRUCTURAL_KEYS): string[] {
  if (typeof value === "string") out.push(value);
  else if (Array.isArray(value)) for (const v of value) stringLeaves(v, out, skip);
  else if (value && typeof value === "object") {
    for (const [k, v] of Object.entries(value)) {
      const idOnly = typeof v === "string" || (Array.isArray(v) && v.every((x) => typeof x === "string"));
      if (!(skip.has(k) && idOnly)) stringLeaves(v, out, skip);
    }
  }
  return out;
}

function factMask(f: Facts): FactMask {
  const digits = (f.phone ?? "").replace(/\D/g, "");
  const places = [f.city, ...f.serviceArea, ...(f.gallery ?? []).map((g) => g.town)].filter(Boolean) as string[];
  /* The brand mark's monogram: first letters of the first two words. */
  const initials = f.displayName.split(/\s+/).slice(0, 2).map((w) => w[0] ?? "").join("").toUpperCase();
  /* Team avatars carry a person's first initial. */
  const personInitials = (f.people ?? []).map((p) => (p.name[0] ?? "").toUpperCase());
  return {
    name: [f.displayName, f.legalName, initials, ...personInitials, ...(f.people ?? []).map((p) => p.name), f.methodology?.name ?? ""].filter(Boolean),
    phone: f.phone ? [f.phone, digits, `+1${digits}`] : [],
    place: places,
    street: [f.street, f.postalCode].filter(Boolean) as string[],
    region: f.region === "MI" ? ["Michigan", "MI"] : f.region ? [f.region] : [],
    service: f.services.map((s) => s.name),
    other: [
      ...f.licenses.map((l) => l.number ?? ""),
      f.yearFounded ? String(f.yearFounded) : "",
      f.email ?? "",
    ].filter(Boolean),
  };
}

async function loadTenant(fixture: string): Promise<Tenant> {
  const dir = join(ROOT, "src/lib/pipeline/__fixtures__", fixture);
  setProviders({
    models: fakeModelProvider(dir),
    places: null as never,
    gbp: null as never,
    domains: null as never,
    email: null as never,
    outbound: null as never,
  });
  const facts = BusinessFacts.parse(loadFixture(dir, "facts.json"));
  const proof = loadFixtureProof(dir);
  // ADR-0026: replayed at the contract the fixture was recorded under (absent is 1).
  const claimsContract = fixtureClaimsContract(dir);
  const result = await generateSite(facts, { proof, surface: "preview", claimsContract });
  /* Everything the tenant's side supplied, read from the fixture files and
     not from the generated pages: the recorded plan and pages (the model's
     output), the proof feed and the facts. Reading result.pages instead would
     credit copy the pipeline injects (dress.ts STANDARD_CLOSE_HEADING) to the
     tenant and hide it from this audit. */
  const mask = factMask(facts);
  const recorded: unknown[] = [];
  const readJson = (d: string) => {
    for (const f of readdirSync(d)) {
      const p = join(d, f);
      if (statSync(p).isDirectory()) readJson(p);
      else if (f.endsWith(".json")) recorded.push(JSON.parse(readFileSync(p, "utf8")) as unknown);
    }
  };
  readJson(dir);
  const authored = [...stringLeaves(recorded), ...stringLeaves(proof), ...stringLeaves(facts, [], new Set())]
    .map((s) => maskFacts(s.replace(/\s+/g, " ").trim(), mask).toLowerCase())
    .filter((s) => words(s).length > 0)
    /* A label the code hands the model verbatim (packs.ts "Get My Free
       Estimate") is template copy even though the recording repeats it. */
    .filter((s) => !inSourceExact(s));
  return { fixture, facts, plan: result.plan, pages: result.pages, proof, mask, authored: [...new Set(authored)], claimsContract };
}

function renderTenant(t: Tenant, theme: ThemeId, seed = t.fixture): Map<string, ParsedDocument> {
  const plan = { ...t.plan, theme };
  const presentation = derivePresentation(seed, theme);
  const docs = new Map<string, ParsedDocument>();
  for (const page of t.pages) {
    const html = renderSite({
      facts: t.facts,
      plan,
      pages: t.pages,
      activePath: page.path,
      ...(t.proof ? { proof: t.proof } : {}),
      siteUrl: `https://www.${t.fixture}.example`,
      previewBanner: false,
      presentation,
      ...(t.claimsContract === 2 ? { claimsContract: t.claimsContract } : {}),
    });
    docs.set(page.path, parseDocument(html));
  }
  return docs;
}

/** A masked block with the tenant's authored copy replaced by {tenant}. What remains literal was written by code. */
function templateOf(masked: string, authored: readonly string[]): string {
  /* Case-folded: the renderer capitalizes some fact values ("by appointment"). */
  let out = masked.toLowerCase();
  if (authored.includes(out)) return "{tenant}";
  /* A lone capital is a person's avatar monogram, a fact, below maskFacts' two character floor. */
  if (/^[A-Z]$/.test(masked)) return "{name}";
  for (const a of authored) {
    if (words(a).length < 2 || !out.includes(a)) continue;
    out = out.split(a).join("{tenant}");
  }
  return out;
}
const literalWords = (s: string) => words(s).filter((w) => !/^\W*\{[a-z]+\}\W*$/.test(w));

/* Source attribution: which file writes a template string. */
/* The renderer's own tree first, so a string it writes is credited to it. The
   prospect extractor (pipeline/discover) reads other sites, it writes nothing
   onto ours, so it is not a source. */
const SOURCE_DIRS = ["src/lib/render", "src/lib/design", "src/lib/pipeline", "src/lib/industry"];
const SOURCES: { file: string; text: string }[] = [];
function walk(dir: string) {
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) {
      if (f !== "__fixtures__" && f !== "fonts" && f !== "discover") walk(p);
    } else if (/\.ts$/.test(f) && !/\.test\.ts$/.test(f)) {
      SOURCES.push({ file: relative(ROOT, p), text: readFileSync(p, "utf8") });
    }
  }
}
for (const d of SOURCE_DIRS) walk(join(ROOT, d));
const OWNER: [RegExp, string][] = [
  [/^src\/lib\/(render|design)\//, "designer"],
  [/^src\/lib\/industry\//, "industry-analyst"],
  [/^src\/lib\/pipeline\//, "pipeline-engineer"],
];
function inSourceExact(text: string): boolean {
  if (/\{[a-z]+\}/.test(text) || words(text).length < 2) return false;
  const re = new RegExp(`["'\`]${text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}["'\`]`, "i");
  return SOURCES.some((s) => re.test(s.text));
}
function attribute(template: string): { files: string[]; owner: string } {
  const parts = template.split(/\{[a-z]+\}/).map((p) => p.trim()).filter((p) => /[A-Za-z]/.test(p));
  if (parts.length === 0) return { files: [], owner: "none (fact or tenant copy only)" };
  const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/'/g, "(?:'|&#39;|\\\\')").replace(/&/g, "(?:&|&amp;)");
  const re = new RegExp(`(?<=[>"'\`\\s(:])${parts.map(esc).join("[\\s\\S]{0,120}?")}(?=[<"'\`\\s.,:)$])`, "i");
  const files = SOURCES.filter((s) => re.test(s.text)).map((s) => s.file);
  const owners = [...new Set(files.map((f) => OWNER.find(([r]) => r.test(f))?.[1] ?? "unknown"))];
  return { files, owner: owners.length ? owners.join(", ") : "unattributed" };
}

function siteText(docs: Map<string, ParsedDocument>, t: Tenant) {
  const blocks: string[] = [];
  const head: string[] = [];
  for (const d of docs.values()) {
    blocks.push(...d.blocks.map((b) => maskFacts(b, t.mask)));
    head.push(maskFacts(d.title, t.mask), maskFacts(d.description, t.mask));
  }
  return { blocks, head };
}

function templateFraction(blocks: readonly string[], t: Tenant) {
  let total = 0;
  let template = 0;
  const strings = new Map<string, number>();
  for (const b of blocks) {
    total += words(b).length;
    const tpl = templateOf(b, t.authored);
    const lit = literalWords(tpl).length;
    if (lit > 0) {
      template += lit;
      strings.set(tpl, (strings.get(tpl) ?? 0) + 1);
    }
  }
  const top = [...strings.entries()]
    .map(([text, occurrences]) => ({ text, literalWords: literalWords(text).length, occurrences, ...attribute(text) }))
    .sort((a, b) => b.literalWords * b.occurrences - a.literalWords * a.occurrences);
  return { totalWords: total, templateWords: template, fraction: round(template / total), strings: top };
}

function skeletonCompare(a: ParsedDocument, b: ParsedDocument) {
  return {
    skeleton5: round(jaccard(shingles(a.skeleton, 5), shingles(b.skeleton, 5))),
    paths: round(jaccard(new Set(a.paths), new Set(b.paths))),
    classes: round(jaccard(a.classes, b.classes)),
    cssRules: round(jaccard(cssRules(a.css), cssRules(b.css))),
    cssIdentical: sha256(a.css) === sha256(b.css),
  };
}
type Cmp = ReturnType<typeof skeletonCompare>;
const summarize = (xs: Cmp[]) => ({
  skeleton5: stats(xs.map((x) => x.skeleton5)),
  paths: stats(xs.map((x) => x.paths)),
  classes: stats(xs.map((x) => x.classes)),
  cssRules: stats(xs.map((x) => x.cssRules)),
  cssIdenticalPairs: `${xs.filter((x) => x.cssIdentical).length}/${xs.length}`,
});

async function main() {
  const tenants: Tenant[] = [];
  for (const f of FIXTURES) tenants.push(await loadTenant(f));
  const [A, B] = tenants as [Tenant, Tenant];
  const renders = new Map<string, Map<string, ParsedDocument>>();
  for (const t of tenants) for (const th of THEME_IDS) renders.set(`${t.fixture}|${th}`, renderTenant(t, th));
  const get = (t: Tenant, th: ThemeId) => renders.get(`${t.fixture}|${th}`) as Map<string, ParsedDocument>;

  /* 1 and 2: text, per theme. */
  const text: Record<string, unknown> = {};
  const lines: string[] = [];
  for (const th of THEME_IDS) {
    const perTenant: Record<string, unknown> = {};
    for (const [self, other] of [[A, B], [B, A]] as const) {
      const s = siteText(get(self, th), self);
      const o = siteText(get(other, th), other);
      const tf = templateFraction(s.blocks, self);
      const shared = sharedText(s.blocks, new Set(o.blocks));
      const sharedSentences = sentences(s.blocks).filter((x) => new Set(sentences(o.blocks)).has(x));
      const sh = (bl: string[]) => shingles(bl.flatMap((b) => words(b.toLowerCase())), 5);
      const homeS = get(self, th).get("/") as ParsedDocument;
      const homeO = get(other, th).get("/") as ParsedDocument;
      perTenant[self.fixture] = {
        pages: get(self, th).size,
        templateText: { ...tf, threshold: THRESHOLD },
        sharedWithOtherTenant: {
          totalWords: shared.totalWords,
          sharedWords: shared.sharedWords,
          fraction: round(shared.sharedWords / shared.totalWords),
          /* Slots ({phone}, {name}) excluded: only words the two sites share verbatim. */
          sharedLiteralWords: shared.strings.reduce((n, x) => n + literalWords(x.text).length * x.occurrences, 0),
          literalFraction: round(shared.strings.reduce((n, x) => n + literalWords(x.text).length * x.occurrences, 0) / shared.totalWords),
          strings: shared.strings,
          threshold: THRESHOLD,
        },
        identicalSentences: { count: new Set(sharedSentences).size, of: new Set(sentences(s.blocks)).size, list: [...new Set(sharedSentences)] },
        shingle5Jaccard: {
          site: round(jaccard(sh(s.blocks), sh(o.blocks))),
          home: round(jaccard(sh(homeS.blocks.map((b) => maskFacts(b, self.mask))), sh(homeO.blocks.map((b) => maskFacts(b, other.mask))))),
          threshold: THRESHOLD,
        },
        headStringsShared: s.head.filter((h) => o.head.includes(h)),
      };
    }
    text[th] = perTenant;
    const a = perTenant[A.fixture] as { templateText: { fraction: number }; sharedWithOtherTenant: { fraction: number; literalFraction: number }; shingle5Jaccard: { site: number } };
    const b = perTenant[B.fixture] as typeof a;
    lines.push(
      `${th.padEnd(9)} template text ${A.fixture} ${a.templateText.fraction}, ${B.fixture} ${b.templateText.fraction}; ` +
        `shared with the other tenant, blocks ${a.sharedWithOtherTenant.fraction} / ${b.sharedWithOtherTenant.fraction}, verbatim words ${a.sharedWithOtherTenant.literalFraction} / ${b.sharedWithOtherTenant.literalFraction}; shingle5 site ${a.shingle5Jaccard.site}`,
    );
  }

  /* 3: skeleton, home pages. */
  const crossTenantSameTheme = THEME_IDS.map((th) => skeletonCompare(get(A, th).get("/")!, get(B, th).get("/")!));
  const pairs = THEME_IDS.flatMap((x, i) => THEME_IDS.slice(i + 1).map((y) => [x, y] as const));
  const sameTenantAcrossThemes = pairs.map(([x, y]) => skeletonCompare(get(A, x).get("/")!, get(A, y).get("/")!));
  const crossTenantAcrossThemes = pairs.map(([x, y]) => skeletonCompare(get(A, x).get("/")!, get(B, y).get("/")!));
  const servicePath = A.pages.find((p) => p.path === "/roof-replacement")?.path ?? A.pages[1]?.path ?? "/";
  const synthetic: Record<string, unknown> = {};
  for (const th of THEME_IDS) {
    const seeds = Array.from({ length: SEEDS }, (_, i) => `synthetic-tenant-${String(i + 1).padStart(2, "0")}`);
    const recs = seeds.map((s) => derivePresentation(s, th));
    const distinct = new Set(recs.map((r) => JSON.stringify(r))).size;
    const docs = seeds.map((s) => renderTenant(A, th, s));
    const cmpHome: Cmp[] = [];
    const cmpService: Cmp[] = [];
    for (let i = 0; i < docs.length; i++) {
      for (let j = i + 1; j < docs.length; j++) {
        cmpHome.push(skeletonCompare(docs[i]!.get("/")!, docs[j]!.get("/")!));
        cmpService.push(skeletonCompare(docs[i]!.get(servicePath)!, docs[j]!.get(servicePath)!));
      }
    }
    const skeletonHashes = new Set(docs.map((d) => sha256(d.get("/")!.skeleton.join("\n")))).size;
    const cssHashes = new Set(docs.map((d) => sha256(d.get("/")!.css))).size;
    synthetic[th] = {
      seeds: SEEDS,
      distinctPresentations: distinct,
      distinctHomeSkeletons: skeletonHashes,
      distinctHomeStylesheets: cssHashes,
      home: summarize(cmpHome),
      [servicePath]: summarize(cmpService),
    };
  }

  /* 4: structured data. */
  const shapeOf = (t: Tenant) => new Set(get(t, "ironwood").get("/")!.jsonLd.flatMap((j) => jsonShape(j)));
  const shapeA = shapeOf(A);
  const shapeB = shapeOf(B);
  const types = (t: Tenant) => [...shapeOf(t)].filter((k) => k.startsWith("$.@type="));
  const jsonLdTypesPerPage = (t: Tenant) =>
    [...get(t, "ironwood").entries()].map(([p, d]) => ({ path: p, types: d.jsonLd.map((j) => (j as { "@type"?: string })["@type"] ?? "?") }));
  const structured = {
    shapeJaccard: round(jaccard(shapeA, shapeB)),
    shapeKeys: { [A.fixture]: shapeA.size, [B.fixture]: shapeB.size, shared: [...shapeA].filter((k) => shapeB.has(k)).length },
    topLevelType: { [A.fixture]: types(A), [B.fixture]: types(B) },
    payloadsPerPage: { [A.fixture]: jsonLdTypesPerPage(A), [B.fixture]: jsonLdTypesPerPage(B) },
    threshold: THRESHOLD,
  };

  const report = {
    generatedAt: new Date().toISOString(),
    method: "published render (previewBanner false), composite fixture proof included, facts masked to slots, tenant-authored copy masked to {tenant}",
    tenants: tenants.map((t) => ({ fixture: t.fixture, pack: t.plan.pack, pages: t.pages.length })),
    thresholds:
      "No numeric threshold is sourced for any metric here. docs/08 section 5 [G]: scaled content abuse names 'creating multiple sites with the intent of hiding the scaled nature of the content'; the shared-skeleton concern is a design rule, not a measured cutoff. docs/10: none.",
    text,
    skeleton: {
      crossTenantSameTheme: { perTheme: Object.fromEntries(THEME_IDS.map((th, i) => [th, crossTenantSameTheme[i]])), summary: summarize(crossTenantSameTheme) },
      sameTenantAcrossThemes: summarize(sameTenantAcrossThemes),
      crossTenantAcrossThemes: summarize(crossTenantAcrossThemes),
      syntheticSameContentBySeed: synthetic,
      threshold: THRESHOLD,
    },
    structured,
  };

  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);

  const out: string[] = [];
  out.push("Template footprint audit (docs/08 section 5). Thresholds: none sourced; this measures, it does not gate.");
  out.push(`tenants: ${report.tenants.map((t) => `${t.fixture} (${t.pack}, ${t.pages} pages)`).join("; ")}`);
  out.push("", "TEXT, per theme");
  out.push(...lines);
  const ironA = (text.ironwood as Record<string, { templateText: ReturnType<typeof templateFraction> }>)[A.fixture]!.templateText;
  const ironB = (text.ironwood as Record<string, { templateText: ReturnType<typeof templateFraction> }>)[B.fixture]!.templateText;
  for (const [t, tf] of [[A, ironA], [B, ironB]] as const) {
    out.push("", `template strings driving ${t.fixture} (ironwood), literal words x occurrences, owner`);
    for (const s of tf.strings.slice(0, 25)) {
      out.push(`  ${String(s.literalWords * s.occurrences).padStart(4)}  "${s.text.slice(0, 90)}"  x${s.occurrences}  ${s.owner}${s.files.length ? ` [${s.files.slice(0, 2).join(", ")}]` : ""}`);
    }
  }
  const sk = report.skeleton;
  const line = (label: string, s: ReturnType<typeof summarize>) =>
    `${label.padEnd(40)} skeleton5 ${s.skeleton5.mean} (${s.skeleton5.min}-${s.skeleton5.max})  paths ${s.paths.mean}  classes ${s.classes.mean}  css ${s.cssRules.mean}  css identical ${s.cssIdenticalPairs}`;
  out.push("", "SKELETON, home pages, Jaccard mean (min-max)");
  out.push(line("cross tenant, same theme", sk.crossTenantSameTheme.summary));
  out.push(line("same tenant, across themes", sk.sameTenantAcrossThemes));
  out.push(line("cross tenant, across themes", sk.crossTenantAcrossThemes));
  for (const th of THEME_IDS) {
    const s = synthetic[th] as { distinctPresentations: number; distinctHomeSkeletons: number; distinctHomeStylesheets: number; home: ReturnType<typeof summarize> };
    out.push(line(`${th}: ${SEEDS} seeds, same content`, s.home));
    out.push(`${"".padEnd(40)} ${s.distinctPresentations} distinct presentations, ${s.distinctHomeSkeletons} distinct home skeletons, ${s.distinctHomeStylesheets} distinct stylesheets`);
  }
  out.push("", "STRUCTURED DATA");
  out.push(`shape Jaccard ${structured.shapeJaccard}; top-level types ${JSON.stringify(structured.topLevelType)}`);
  out.push(`payloads per page ${JSON.stringify(structured.payloadsPerPage)}`);
  out.push("", `written to ${relative(ROOT, OUT)}/report.json`);
  const summary = out.join("\n");
  writeFileSync(join(OUT, "report.txt"), `${summary}\n`);
  console.log(summary);
}

void main();
