/** One vendored woff2 file. INV-30 B2: the manifest is the provenance record. */
export interface FontFile {
  /** The family name exactly as themes.ts and the font itself name it. */
  family: string;
  /** The CSS `font-weight` descriptor: one weight, or a range for a variable file. */
  weight: string;
  /** The theme weights this file serves. */
  weights: readonly number[];
  style: "normal";
  /** Variation axes in the file, or null for a static instance. */
  axes: string | null;
  subset: "latin" | "latin-ext";
  /** The `unicode-range` Google's own CSS gives this subset. */
  unicodeRange: string;
  source: {
    package: string;
    version: string;
    /** Path of the byte-identical file inside the published package. */
    path: string;
    tarball: string;
    integrity: string;
  };
  /** Path in this tree, relative to src/lib/design/fonts. */
  path: string;
  bytes: number;
  sha256: string;
}

export interface FontLicence {
  family: string;
  path: string;
  source: string;
  sha256: string;
}
