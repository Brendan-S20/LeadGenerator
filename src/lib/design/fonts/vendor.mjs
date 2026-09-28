#!/usr/bin/env node
/**
 * Vendors the theme webfonts. INV-30 B1 and B2.
 *
 * This copies published woff2 files, byte for byte, out of Fontsource npm
 * packages (which redistribute the files Google Fonts serves, unchanged) and
 * writes manifest.ts. It never subsets, converts, instances or renames font
 * data. The file NAME in this tree is the file's SHA-256, which changes no byte
 * of the font; the family name inside the font is untouched, which is what the
 * OFL Reserved Font Name condition is about (Plex and Lora carry one).
 *
 * Run it only when themes.ts changes a family or weight. Outside the repo:
 *
 *   mkdir /tmp/fontsrc && cd /tmp/fontsrc && npm init -y
 *   npm install @fontsource/archivo@5.3.0 @fontsource-variable/source-serif-4@5.3.0 \
 *     @fontsource-variable/inter@5.3.0 @fontsource/lora@5.3.0 @fontsource/ibm-plex-sans-condensed@5.3.0
 *   mkdir ofl && for d in archivo sourceserif4 inter lora ibmplexsanscondensed; do
 *     curl -sSfL -o ofl/$d.txt https://raw.githubusercontent.com/google/fonts/<commit>/ofl/$d/OFL.txt; done
 *   node src/lib/design/fonts/vendor.mjs /tmp/fontsrc <commit>
 *
 * Each family's OFL.txt comes from github.com/google/fonts, not from the npm
 * package: the Fontsource LICENSE for IBM Plex Sans Condensed omits the
 * "Plex" Reserved Font Name line and the one for Source Serif 4 names only
 * "Google Inc.", and OFL condition 2 wants the real notice with every copy.
 */
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const [src, oflCommit] = process.argv.slice(2);
if (!src || !oflCommit) {
  console.error("usage: node vendor.mjs <dir with node_modules> <google/fonts commit>");
  process.exit(1);
}

const SUBSETS = ["latin", "latin-ext"];

/** Mirrors themes.ts. manifest.test.ts fails if the two ever disagree. */
const SPEC = [
  { slug: "archivo", family: "Archivo", pkg: "@fontsource/archivo", ofl: "archivo", faces: [600, 800].map(staticFace("archivo")) },
  {
    slug: "source-serif-4",
    family: "Source Serif 4",
    pkg: "@fontsource-variable/source-serif-4",
    ofl: "sourceserif4",
    /* The theme asks for the optical size axis, so the file is the variable
       one with opsz and wght axes. It is declared for the two weights the theme
       names, 400 to 600, and one file serves both. */
    faces: [{ weight: "400 600", weights: [400, 600], axes: "opsz 8-60, wght 200-900", css: "opsz.css", file: (s) => `files/source-serif-4-${s}-opsz-normal.woff2` }],
  },
  {
    slug: "inter",
    family: "Inter",
    pkg: "@fontsource-variable/inter",
    ofl: "inter",
    /* Foundry sets its body, not only its headings, in Inter, so every text
       node on the page waits on this family. Three static weights meant three
       swaps and three full relayouts (Lighthouse mobile 86 to 99 over ten
       runs, median 95.5, TBT up to 533 ms, sprint ii). The variable file with
       the wght axis is one request, one preload and one swap, it is smaller
       than the three statics together, and it carries 600, which the renderer
       asks for. Measured 91 to 100 over nine runs, median 100. */
    faces: [{ weight: "400 700", weights: [400, 500, 600, 700], axes: "wght 100-900", css: "wght.css", file: (s) => `files/inter-${s}-wght-normal.woff2` }],
  },
  { slug: "lora", family: "Lora", pkg: "@fontsource/lora", ofl: "lora", faces: [500, 700].map(staticFace("lora")) },
  {
    slug: "ibm-plex-sans-condensed",
    family: "IBM Plex Sans Condensed",
    pkg: "@fontsource/ibm-plex-sans-condensed",
    ofl: "ibmplexsanscondensed",
    faces: [600, 700].map(staticFace("ibm-plex-sans-condensed")),
  },
];

function staticFace(id) {
  return (w) => ({ weight: String(w), weights: [w], axes: null, css: `${w}.css`, file: (s) => `files/${id}-${s}-${w}-normal.woff2` });
}

/** The unicode-range Fontsource's own CSS gives the subset, which is Google's. */
function unicodeRange(css, fileName) {
  const block = css.split("@font-face").find((b) => b.includes(`/${fileName})`));
  const m = block && /unicode-range:\s*([^;]+);/.exec(block);
  if (!m) throw new Error(`no unicode-range for ${fileName}`);
  return m[1].trim();
}

const sha256 = (buf) => createHash("sha256").update(buf).digest("hex");
const lock = JSON.parse(readFileSync(join(src, "package-lock.json"), "utf8"));
const entries = [];
const licences = [];

for (const fam of SPEC) {
  const pkgDir = join(src, "node_modules", fam.pkg);
  const pkgJson = JSON.parse(readFileSync(join(pkgDir, "package.json"), "utf8"));
  const locked = lock.packages[`node_modules/${fam.pkg}`];
  const outDir = join(HERE, fam.slug);
  if (existsSync(outDir)) rmSync(outDir, { recursive: true });
  mkdirSync(outDir, { recursive: true });

  const oflBytes = readFileSync(join(src, "ofl", `${fam.ofl}.txt`));
  writeFileSync(join(outDir, "OFL.txt"), oflBytes);
  licences.push({
    family: fam.family,
    path: `${fam.slug}/OFL.txt`,
    source: `https://github.com/google/fonts/blob/${oflCommit}/ofl/${fam.ofl}/OFL.txt`,
    sha256: sha256(oflBytes),
  });

  for (const face of fam.faces) {
    const css = readFileSync(join(pkgDir, face.css), "utf8");
    for (const subset of SUBSETS) {
      const rel = face.file(subset);
      const bytes = readFileSync(join(pkgDir, rel));
      const hash = sha256(bytes);
      copyFileSync(join(pkgDir, rel), join(outDir, `${hash}.woff2`));
      entries.push({
        family: fam.family,
        weight: face.weight,
        weights: face.weights,
        style: "normal",
        axes: face.axes,
        subset,
        unicodeRange: unicodeRange(css, rel.split("/").pop()),
        source: { package: fam.pkg, version: pkgJson.version, path: rel, tarball: locked.resolved, integrity: locked.integrity },
        path: `${fam.slug}/${hash}.woff2`,
        bytes: bytes.length,
        sha256: hash,
      });
    }
  }
  const stray = readdirSync(outDir).filter((f) => f !== "OFL.txt" && !entries.some((e) => e.path === `${fam.slug}/${f}`));
  if (stray.length) throw new Error(`stray files in ${outDir}: ${stray.join(", ")}`);
}

const out = `/* Generated by vendor.mjs. Do not edit by hand: re-run the script. INV-30 B2. */
import type { FontFile, FontLicence } from "./types";

export const FONT_FILES: readonly FontFile[] = ${JSON.stringify(entries, null, 2)};

export const FONT_LICENCES: readonly FontLicence[] = ${JSON.stringify(licences, null, 2)};
`;
writeFileSync(join(HERE, "manifest.ts"), out);
console.log(`${entries.length} files, ${licences.length} licences`);
