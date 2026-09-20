import type { BusinessFacts, SitePage } from "@/lib/schemas/site";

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
      const text = [section.heading, section.body ?? "", ...section.bullets].join("\n");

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

    // Contact details must match the confirmed record digit for digit.
    const joined = JSON.stringify(page);
    const digitsOf = (v: string) => v.replace(/\D/g, "");
    const declared = facts.phone ? digitsOf(facts.phone) : null;
    const phoneLike = joined.match(/\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}/g) ?? [];
    for (const candidate of phoneLike) {
      const found = digitsOf(candidate);
      if (found.length < 10) continue;
      if (!declared || found.slice(-10) !== declared.slice(-10)) {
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
