import type { BusinessFacts, SitePage } from "@/lib/schemas/site";
import { theme, type ThemeId } from "@/lib/design/themes";

/**
 * The QA gate. Stage 6 of the pipeline.
 *
 * This fails the build rather than warning. A generated site that asserts
 * something untrue about a business lands on that business's own domain under
 * their name, and the liability is theirs. Treat a hallucinated claim as a
 * severity-one defect, not a quality nit. See INV-9.
 */

export type Severity = "blocker" | "warning";

export interface Finding {
  severity: Severity;
  rule: string;
  where: string;
  detail: string;
}

export interface QaReport {
  passed: boolean;
  findings: Finding[];
}

const EM_DASH = "\u2014";

const AI_TELLS = [
  /\bdelve\b/i,
  /in today'?s fast-paced/i,
  /unlock the power/i,
  /game[- ]chang/i,
  /revolutioniz/i,
  /seamlessly integrat/i,
  /cutting[- ]edge solution/i,
  /it'?s not just [^.,]+, it'?s/i,
];

const PLACEHOLDERS = [/lorem ipsum/i, /\[INSERT[^\]]*\]/i, /\{\{[^}]+\}\}/, /TODO:/, /XXX/];

/** Fields of BusinessFacts that carry a value we are willing to assert publicly. */
function populatedFields(facts: BusinessFacts): Set<string> {
  const out = new Set<string>();
  for (const [key, value] of Object.entries(facts)) {
    if (value === undefined || value === null) continue;
    if (Array.isArray(value) && value.length === 0) continue;
    if (typeof value === "string" && value.trim() === "") continue;
    out.add(key);
  }
  return out;
}

export function runQaGate(pages: SitePage[], facts: BusinessFacts): QaReport {
  const findings: Finding[] = [];
  const known = populatedFields(facts);

  for (const page of pages) {
    for (const [i, section] of page.sections.entries()) {
      const where = `${page.path} section[${i}] (${section.kind})`;
      const text = [
        section.heading,
        section.eyebrow ?? "",
        section.body ?? "",
        ...section.items.flatMap((i) => [i.title, i.text ?? ""]),
        ...section.bullets,
      ].join("\n");

      // INV-9. Every claim must trace to a populated field of the confirmed record.
      for (const claim of section.claims) {
        if (!known.has(claim.sourceField)) {
          findings.push({
            severity: "blocker",
            rule: "INV-9 unsourced-claim",
            where,
            detail: `Claim "${claim.text}" cites business_facts.${claim.sourceField}, which is absent or empty.`,
          });
        }
      }

      // House rule 6.
      if (text.includes(EM_DASH)) {
        findings.push({
          severity: "blocker",
          rule: "style em-dash",
          where,
          detail: "Em dash in generated copy. Use a comma, a colon, or two sentences.",
        });
      }

      // House rule 7.
      for (const tell of AI_TELLS) {
        if (tell.test(text)) {
          findings.push({
            severity: "blocker",
            rule: "style ai-tell",
            where,
            detail: `Matched banned pattern ${tell}.`,
          });
        }
      }

      for (const placeholder of PLACEHOLDERS) {
        if (placeholder.test(text)) {
          findings.push({
            severity: "blocker",
            rule: "placeholder-text",
            where,
            detail: `Unreplaced placeholder matched ${placeholder}.`,
          });
        }
      }

      if (section.imageSlot && !section.imageSlot.trim()) {
        findings.push({
          severity: "blocker",
          rule: "media alt-text",
          where,
          detail: "Image slot present with no identifier; alt text cannot be resolved.",
        });
      }
    }

    // Contact details must match the confirmed record digit for digit. The
    // pattern has to tolerate tel: hrefs, which carry a country code, or it
    // flags the site's own call buttons as mismatches.
    const joined = JSON.stringify(page);
    const normalize = (v: string) => {
      const d = v.replace(/\D/g, "");
      return d.length === 11 && d.startsWith("1") ? d.slice(1) : d;
    };
    const declared = facts.phone ? normalize(facts.phone) : null;
    const phoneLike =
      joined.match(/(?:\+?1[\s.\-]?)?\(?\d{3}\)?[\s.\-]?\d{3}[\s.\-]?\d{4}/g) ?? [];
    for (const candidate of phoneLike) {
      const found = normalize(candidate);
      if (found.length !== 10) continue;
      if (!declared || found !== declared) {
        findings.push({
          severity: "blocker",
          rule: "contact-mismatch",
          where: page.path,
          detail: `Phone number ${candidate} does not match business_facts.phone.`,
        });
      }
    }
  }

  return { passed: findings.every((f) => f.severity !== "blocker"), findings };
}

/* ------------------------------------------------------------------------- */
/* Palette contrast. A generated theme has to pass WCAG AA before it ships,   */
/* because the reader is often outside, on a phone, in the sun.              */
/* ------------------------------------------------------------------------- */

function channel(hex: string, at: number): number {
  const v = parseInt(hex.slice(at, at + 2), 16) / 255;
  return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}

export function luminance(hex: string): number {
  const h = hex.replace("#", "");
  return 0.2126 * channel(h, 0) + 0.7152 * channel(h, 2) + 0.0722 * channel(h, 4);
}

export function contrastRatio(a: string, b: string): number {
  const la = luminance(a);
  const lb = luminance(b);
  const [hi, lo] = la > lb ? [la, lb] : [lb, la];
  return (hi + 0.05) / (lo + 0.05);
}

/**
 * Every theme must pass AA on every pair it actually renders, checked as a test
 * rather than reviewed by eye. A theme that fails cannot ship, and because the
 * model only picks a theme id, a generated site cannot invent a failing palette.
 */
export function checkTheme(id: ThemeId): Finding[] {
  const t = theme(id);
  const findings: Finding[] = [];
  const c = t.color;
  const pairs: Array<[string, string, string]> = [
    [c.ink, c.surface, `${id}: body text on surface`],
    [c.ink, c.surfaceAlt, `${id}: body text on the banded surface`],
    [c.inkMuted, c.surface, `${id}: secondary text on surface`],
    [c.inkMuted, c.surfaceAlt, `${id}: secondary text on the banded surface`],
    [c.accentInk, c.accent, `${id}: button text on the accent`],
    [c.accent, c.surface, `${id}: accent marks on surface`],
    [c.accent, c.surfaceAlt, `${id}: accent marks on the banded surface`],
  ];
  for (const [fg, bg, label] of pairs) {
    const ratio = contrastRatio(fg, bg);
    if (ratio < 4.5) {
      findings.push({
        severity: "blocker",
        rule: "wcag contrast",
        where: label,
        detail: `Contrast ratio ${ratio.toFixed(2)} is below the 4.5 minimum for ${fg} on ${bg}.`,
      });
    }
  }
  return findings;
}
