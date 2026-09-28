#!/usr/bin/env node
/**
 * Measures the metric-matched fallback faces and writes fallback.ts. INV-30 B7.
 *
 * Before a theme's webfont arrives, the page is laid out in a local system
 * face. When the webfont lands, every line set in it is laid out again, and
 * if the two faces differ in width or in vertical metrics, text rewraps and
 * moves. A fallback `@font-face` points at a local face (`local()`, no request
 * to anyone) and scales it with `size-adjust` so its average advance matches
 * the webfont's, and pins its ascent, descent and line gap to the webfont's
 * with the `*-override` descriptors. No byte of any font file is touched.
 *
 * Everything is measured by Chromium itself, not read from tables: the width
 * of a long sample of real site copy, set in the webfont at the weight and size
 * the page uses, divided by the same sample set in the local face; and the
 * webfont's ascent and descent as canvas reports them (fontBoundingBox). That
 * way optical size (Source Serif 4's opsz axis) and the variable wght instance
 * are measured the way the page renders them.
 *
 * Local faces, by the theme's generic family:
 *   sans:  Arial (Liberation Sans is its metric-compatible twin, which is what
 *          this machine has) and Roboto (Android has no Arial).
 *   serif: Times New Roman (Liberation Serif is its twin). Georgia, the stack's
 *          named serif, is not installed here and cannot be measured, so it is
 *          not a fallback face; it stays in the stack behind the fallback.
 * Roboto is not installed here either, so it is measured from the Google Fonts
 * Roboto file in the Fontsource package, loaded as a webfont for measurement
 * only. Android's system Roboto is the same design; its advances may differ
 * slightly by version.
 *
 * Run it when a theme changes a family, a weight, or its type scale. Outside
 * the repo (the same scratch dir as vendor.mjs, plus @fontsource/roboto):
 *
 *   npm install @fontsource/roboto@5.3.0
 *   node src/lib/design/fonts/fallback-measure.mjs /tmp/fontsrc <sample.txt>
 *
 * The sample used for the committed values is out/fonts-fix/sample.txt: every
 * page of the vandenberg-roofing fixture, tags stripped, 17,480 characters.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const HERE = dirname(fileURLToPath(import.meta.url));
const [src, samplePath] = process.argv.slice(2);
if (!src || !samplePath) {
  console.error("usage: node fallback-measure.mjs <dir with node_modules/@fontsource/roboto> <sample.txt>");
  process.exit(1);
}
const sample = readFileSync(samplePath, "utf8").trim();

/* Mirrors themes.ts: the family, its generic class, the lightest weight it
   ships (the regular fallback face, only when it is below 600), the heading
   weight (the bold fallback face), and the sizes the page sets them at.
   fonts/manifest.test.ts fails if a theme and this table disagree. */
const FAMILIES = [
  /* Ironwood sets h1 and h2 in capitals, and capitals are not in proportion
     to lowercase across faces, so its bold role is measured on the sample in
     capitals. */
  { family: "Archivo", generic: "sans", regular: null, bold: 800, boldCase: "upper" },
  { family: "Source Serif 4", generic: "serif", regular: 400, bold: 600 },
  { family: "Inter", generic: "sans", regular: 400, bold: 700 },
  { family: "Lora", generic: "serif", regular: 500, bold: 700 },
  { family: "IBM Plex Sans Condensed", generic: "sans", regular: null, bold: 700 },
];
const REGULAR_PX = 17;
const BOLD_PX = 32;

const LOCALS = {
  arial: { regular: ["Arial", "ArialMT", "Liberation Sans", "LiberationSans"], bold: ["Arial Bold", "Arial-BoldMT", "Liberation Sans Bold", "LiberationSans-Bold"], measure: "local" },
  roboto: { regular: ["Roboto", "Roboto-Regular"], bold: ["Roboto Bold", "Roboto-Bold"], measure: "file" },
  times: { regular: ["Times New Roman", "TimesNewRomanPSMT", "Liberation Serif", "LiberationSerif"], bold: ["Times New Roman Bold", "TimesNewRomanPS-BoldMT", "Liberation Serif Bold", "LiberationSerif-Bold"], measure: "local" },
};
const BY_GENERIC = { sans: ["arial", "roboto"], serif: ["times"] };

/* The manifest is generated JSON inside a TS module; read the array back. */
const manifestSrc = readFileSync(join(HERE, "manifest.ts"), "utf8");
const FILES = JSON.parse(/FONT_FILES: readonly FontFile\[\] = (\[[\s\S]*?\]);\n/.exec(manifestSrc)[1]);
const latinFile = (family, w) =>
  FILES.find((f) => f.family === family && f.subset === "latin" && f.weights.includes(w)) ??
  (() => {
    throw new Error(`no latin file for ${family} ${w}`);
  })();

const robotoDir = join(src, "node_modules", "@fontsource", "roboto", "files");
const assets = new Map();
const faceCss = [];
for (const fam of FAMILIES) {
  for (const w of [fam.regular, fam.bold].filter(Boolean)) {
    const f = latinFile(fam.family, w);
    assets.set(`/w/${f.sha256}.woff2`, readFileSync(join(HERE, f.path)));
    faceCss.push(`@font-face{font-family:"W ${fam.family}";font-weight:${f.weight};src:url(/w/${f.sha256}.woff2) format("woff2")}`);
  }
}
for (const [w, file] of [[400, "roboto-latin-400-normal.woff2"], [700, "roboto-latin-700-normal.woff2"]]) {
  const bytes = readFileSync(join(robotoDir, file));
  assets.set(`/r/${w}.woff2`, bytes);
  faceCss.push(`@font-face{font-family:"M roboto";font-weight:${w};src:url(/r/${w}.woff2) format("woff2")}`);
}
for (const key of ["arial", "times"]) {
  faceCss.push(`@font-face{font-family:"M ${key}";font-weight:400;src:${LOCALS[key].regular.map((n) => `local("${n}")`).join(",")}}`);
  faceCss.push(`@font-face{font-family:"M ${key}";font-weight:700;src:${LOCALS[key].bold.map((n) => `local("${n}")`).join(",")}}`);
}
const robotoSha = createHash("sha256").update(assets.get("/r/400.woff2")).digest("hex");

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM ?? "/opt/pw-browsers/chromium" });
const page = await browser.newPage();
await page.route("http://measure.invalid/**", async (r) => {
  const path = new URL(r.request().url()).pathname;
  if (path === "/") return r.fulfill({ contentType: "text/html", body: `<!doctype html><style>${faceCss.join("\n")} span{white-space:nowrap;position:absolute}</style><body></body>` });
  const body = assets.get(path);
  return body ? r.fulfill({ contentType: "font/woff2", body }) : r.fulfill({ status: 404, body: "" });
});
await page.goto("http://measure.invalid/");

const measure = (family, weight, px, text = sample) =>
  page.evaluate(
    async ({ family, weight, px, sample }) => {
      await document.fonts.load(`${weight} ${px}px "${family}"`, sample);
      const s = document.createElement("span");
      s.style.cssText = `font-family:"${family}";font-weight:${weight};font-size:${px}px`;
      s.textContent = sample;
      document.body.append(s);
      const width = s.getBoundingClientRect().width;
      s.remove();
      // Vertical metrics at 1000px: at text sizes canvas rounds them to whole pixels.
      await document.fonts.load(`${weight} 1000px "${family}"`, "Hg");
      const c = document.createElement("canvas").getContext("2d");
      c.font = `${weight} 1000px "${family}"`;
      const m = c.measureText("Hg");
      const used = [...document.fonts].some((f) => f.family.replace(/"/g, "") === family && f.status === "loaded");
      return { width, ascent: m.fontBoundingBoxAscent / 1000, descent: m.fontBoundingBoxDescent / 1000, used };
    },
    { family, weight, px, sample: text },
  );

/* A local() face that did not resolve falls through to the default face, and
   the ratio would be measured against the wrong font. Refuse instead. */
const isLocalResolved = (key, weight) =>
  page.evaluate(
    async ({ key, weight }) => {
      const fs = await document.fonts.load(`${weight} 20px "M ${key}"`, "a");
      return fs.length > 0 && fs.every((f) => f.status === "loaded");
    },
    { key, weight },
  );

const pct = (x) => Math.round(x * 10000) / 100;
const out = {};
for (const fam of FAMILIES) {
  const entry = { generic: fam.generic, faces: [] };
  for (const [role, w, px] of [["regular", fam.regular, REGULAR_PX], ["bold", fam.bold, BOLD_PX]]) {
    if (!w) continue;
    const text = role === "bold" && fam.boldCase === "upper" ? sample.toUpperCase() : sample;
    const web = await measure(`W ${fam.family}`, w, px, text);
    if (!web.used) throw new Error(`webfont ${fam.family} ${w} did not load`);
    for (const key of BY_GENERIC[fam.generic]) {
      const lw = role === "regular" ? 400 : 700;
      if (!(await isLocalResolved(key, lw))) throw new Error(`local ${key} ${lw} did not resolve on this machine`);
      const loc = await measure(`M ${key}`, lw, px, text);
      const sizeAdjust = web.width / loc.width;
      entry.faces.push({
        local: key,
        weight: role === "regular" ? 400 : 700,
        measuredAt: { webfontWeight: w, px, ...(text === sample ? {} : { case: "upper" }) },
        sizeAdjust: pct(sizeAdjust),
        ascentOverride: pct(web.ascent / sizeAdjust),
        descentOverride: pct(web.descent / sizeAdjust),
        /* All five webfonts carry a zero hhea line gap (checked with fontkit, sprint ii). */
        lineGapOverride: 0,
      });
    }
  }
  out[fam.family] = entry;
}
await browser.close();

const sampleSha = createHash("sha256").update(sample).digest("hex");
const ts = `/* Generated by fallback-measure.mjs. Do not edit by hand: re-run the script. INV-30 B7. */
/* Sample: ${sample.length} characters, sha256 ${sampleSha}. Roboto measured from @fontsource/roboto latin 400, sha256 ${robotoSha}. */
import type { FallbackMetrics } from "./types";

export const FALLBACK_LOCALS = ${JSON.stringify(Object.fromEntries(Object.entries(LOCALS).map(([k, v]) => [k, { regular: v.regular, bold: v.bold }])), null, 2)} as const;

export const FALLBACK_METRICS: Readonly<Record<string, FallbackMetrics>> = ${JSON.stringify(out, null, 2)};
`;
writeFileSync(join(HERE, "fallback.ts"), ts);
for (const [fam, e] of Object.entries(out)) for (const f of e.faces) console.log(`${fam.padEnd(24)} ${f.local.padEnd(7)} ${f.weight} size-adjust ${f.sizeAdjust}% ascent ${f.ascentOverride}% descent ${f.descentOverride}% (webfont ${f.measuredAt.webfontWeight} at ${f.measuredAt.px}px)`);
