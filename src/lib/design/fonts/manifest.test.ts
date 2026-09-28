import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { THEME_IDS, theme } from "@/lib/design/themes";
import { FONT_FILES, FONT_LICENCES } from "./manifest";
import { fontFaceCss, fontHref, fontPreload, primaryFace, themeFontFiles } from "./faces";
import { FONT_DIR, FONT_RESPONSE_HEADERS, fontEntry, fontFileByHash, fontFileForPath, fontLicenceText } from "./serve";

/**
 * INV-30 B1 and B2. The vendored fonts are exactly what the themes name, every
 * file is the byte-identical published file its manifest entry says it is, and
 * every family carries its own licence.
 */

const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");
const DIR = join(process.cwd(), "src", "lib", "design", "fonts");

describe("INV-30 B2: every vendored file is pinned", () => {
  it.each(FONT_FILES.map((f) => [f.path, f] as const))("%s hashes to its manifest pin and its name", (_p, f) => {
    const bytes = readFileSync(join(DIR, f.path));
    expect(sha(bytes)).toBe(f.sha256);
    expect(bytes.length).toBe(f.bytes);
    expect(f.path.endsWith(`/${f.sha256}.woff2`)).toBe(true);
  });

  it("every file is woff2 by its signature, not by its extension", () => {
    for (const f of FONT_FILES) {
      expect(readFileSync(join(DIR, f.path)).subarray(0, 4).toString("latin1")).toBe("wOF2");
    }
  });

  it("the tree holds nothing the manifest does not name, and each family holds its OFL.txt", () => {
    const families = readdirSync(DIR).filter((d) => statSync(join(DIR, d)).isDirectory());
    const named = new Set([...FONT_FILES.map((f) => f.path), ...FONT_LICENCES.map((l) => l.path)]);
    for (const d of families) {
      for (const file of readdirSync(join(DIR, d))) expect(named.has(`${d}/${file}`)).toBe(true);
      expect(readdirSync(join(DIR, d))).toContain("OFL.txt");
    }
    expect(new Set(FONT_FILES.map((f) => f.sha256)).size).toBe(FONT_FILES.length);
  });

  it.each(FONT_LICENCES.map((l) => [l.family, l] as const))("%s ships its pinned OFL 1.1 text", (_f, l) => {
    const text = readFileSync(join(DIR, l.path));
    expect(sha(text)).toBe(l.sha256);
    expect(text.toString("utf8")).toContain("SIL OPEN FONT LICENSE Version 1.1");
    expect(l.source).toMatch(/^https:\/\/github\.com\/google\/fonts\/blob\/[0-9a-f]{40}\/ofl\/[a-z0-9]+\/OFL\.txt$/);
  });

  it("carries the Reserved Font Names INV-30 read: Plex and Lora", () => {
    const text = (family: string) => readFileSync(join(DIR, FONT_LICENCES.find((l) => l.family === family)!.path), "utf8");
    expect(text("IBM Plex Sans Condensed")).toContain('Reserved Font Name "Plex"');
    expect(text("Lora")).toContain('Reserved Font Name "Lora"');
  });

  it("records a published source for every file", () => {
    for (const f of FONT_FILES) {
      expect(f.source.package).toMatch(/^@fontsource(-variable)?\//);
      expect(f.source.version).toMatch(/^\d+\.\d+\.\d+$/);
      expect(f.source.tarball).toMatch(/^https:\/\/registry\.npmjs\.org\/@fontsource/);
      expect(f.source.integrity).toMatch(/^sha512-/);
      expect(f.source.path).toMatch(new RegExp(`^files/[a-z0-9-]+-${f.subset}-`));
    }
  });
});

describe("INV-30 B1: exactly the families, weights and subsets the themes name", () => {
  it("every theme weight has a latin and a latin-ext file, and there are no others", () => {
    const want = new Set<string>();
    for (const id of THEME_IDS) {
      const wf = theme(id).font.webfont;
      if (!wf) continue;
      for (const w of wf.weights) for (const s of ["latin", "latin-ext"]) want.add(`${wf.family}|${w}|${s}`);
    }
    const have = new Set<string>();
    for (const f of FONT_FILES) for (const w of f.weights) have.add(`${f.family}|${w}|${f.subset}`);
    expect([...have].sort()).toEqual([...want].sort());
    expect(FONT_FILES.every((f) => f.style === "normal")).toBe(true);
  });

  it("an opsz theme gets the variable file with the axis, and every other theme a static file", () => {
    for (const id of THEME_IDS) {
      const wf = theme(id).font.webfont;
      if (!wf) continue;
      for (const f of themeFontFiles(theme(id))) {
        if (wf.axes === "opsz") expect(f.axes).toMatch(/^opsz /);
        else expect(f.axes).toBeNull();
      }
    }
  });

  it("latin and latin-ext carry Google's ranges: latin covers ASCII, latin-ext covers e with an ogonek", () => {
    for (const f of FONT_FILES) {
      if (f.subset === "latin") expect(f.unicodeRange.startsWith("U+0000-00FF")).toBe(true);
      else expect(f.unicodeRange).toContain("U+0100-02BA");
    }
  });
});

describe("INV-30 B4: the face rules and the one preload", () => {
  it.each(THEME_IDS)("%s declares only root-relative manifest files, with font-display swap", (id) => {
    const css = fontFaceCss(theme(id));
    const faces = css.match(/@font-face\{[^}]*\}/g) ?? [];
    expect(faces.length).toBe(themeFontFiles(theme(id)).length);
    expect(faces.length).toBeGreaterThan(0);
    for (const face of faces) {
      expect(face).toContain("font-display:swap");
      const src = /src:url\(([^)]*)\)/.exec(face)![1]!;
      const m = /^\/_fonts\/([0-9a-f]{64})\.woff2$/.exec(src);
      expect(m).not.toBeNull();
      expect(fontEntry(m![1]!)).toBeDefined();
      expect(face).toContain(`font-family:"${theme(id).font.webfont!.family}"`);
      expect(face).toMatch(/unicode-range:U\+/);
    }
  });

  it.each(THEME_IDS)("%s preloads the heading face at its heading weight, latin, as a CORS font", (id) => {
    const t = theme(id);
    const f = primaryFace(t)!;
    expect(f.subset).toBe("latin");
    expect(f.weights).toContain(t.font.headingWeight);
    expect(fontPreload(t)).toBe(`<link rel="preload" href="${fontHref(f)}" as="font" type="font/woff2" crossorigin>`);
  });
});

describe("INV-30 B3 support: resolving /_fonts/<hash>.woff2 to bytes", () => {
  it("resolves every manifest hash to the pinned bytes, from the default directory", () => {
    expect(FONT_DIR).toBe(DIR);
    for (const f of FONT_FILES) {
      const bytes = fontFileByHash(f.sha256);
      expect(bytes).not.toBeNull();
      expect(sha(bytes!)).toBe(f.sha256);
      expect(fontFileForPath(`/_fonts/${f.sha256}.woff2`)?.equals(bytes!)).toBe(true);
    }
  });

  it("returns null for anything that is not a manifest hash", () => {
    const known = FONT_FILES[0]!.sha256;
    expect(fontFileByHash("0".repeat(64))).toBeNull();
    expect(fontFileByHash(known.toUpperCase())).toBeNull();
    expect(fontFileByHash("../manifest")).toBeNull();
    expect(fontFileByHash("")).toBeNull();
    expect(fontFileForPath(`/_fonts/${known}.woff`)).toBeNull();
    expect(fontFileForPath(`/_fonts/${known}.woff2/x`)).toBeNull();
    expect(fontFileForPath(`/_fonts/x/${known}.woff2`)).toBeNull();
    expect(fontFileForPath(`/fonts/${known}.woff2`)).toBeNull();
    expect(fontFileForPath(`/_fonts/../${known}.woff2`)).toBeNull();
  });

  it("refuses a file that no longer matches its pin rather than serving it, and a missing one", () => {
    const f = FONT_FILES[0]!;
    const tampered = mkdtempSync(join(tmpdir(), "fonts-"));
    mkdirSync(join(tampered, dirname(f.path)), { recursive: true });
    const bytes = readFileSync(join(DIR, f.path));
    bytes[bytes.length - 1] = bytes[bytes.length - 1]! ^ 0xff;
    writeFileSync(join(tampered, f.path), bytes);
    expect(fontFileByHash(f.sha256, tampered)).toBeNull();
    expect(fontFileByHash(f.sha256, join(tampered, "empty"))).toBeNull();
  });

  it("names the headers B3 requires", () => {
    expect(FONT_RESPONSE_HEADERS["Content-Type"]).toBe("font/woff2");
    expect(FONT_RESPONSE_HEADERS["Access-Control-Allow-Origin"]).toBe("*");
    expect(FONT_RESPONSE_HEADERS["Cache-Control"]).toContain("immutable");
  });

  it("reads each licence for the export", () => {
    for (const l of FONT_LICENCES) expect(fontLicenceText(l)).toContain("Open Font License");
  });
});
