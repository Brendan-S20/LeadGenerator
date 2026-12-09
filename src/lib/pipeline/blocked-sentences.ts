import type { SitePage } from "@/lib/schemas/site";
import { sectionCopy } from "./qa";

/**
 * #520: what a failed run's blockers point at, so the next failure can be
 * read without another paid run. For each blocker, the sentences of the
 * cited section that hold the phrase the finding quotes. Stored with the
 * discarded row's private qa_report only, never served. Email addresses and
 * phone numbers are masked, and the size is capped.
 */
export interface BlockedSentence {
  readonly rule: string;
  readonly where: string;
  readonly sentences: readonly string[];
}

interface FindingLike {
  readonly rule: string;
  readonly where: string;
  readonly detail: string;
  readonly severity: string;
}

const MAX_FINDINGS = 20;
const MAX_SENTENCES = 3;
const MAX_CHARS = 300;

export function maskPersonal(text: string): string {
  return text
    .replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, "[email]")
    .replace(/(?:\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}\b/g, "[phone]");
}

export function blockedSentences(pages: readonly SitePage[], findings: readonly FindingLike[]): BlockedSentence[] {
  const out: BlockedSentence[] = [];
  for (const f of findings) {
    if (f.severity !== "blocker" || out.length >= MAX_FINDINGS) continue;
    const at = /^(\S+)\s+(?:section\[(\d+)\]|(title|metaDescription)$)/.exec(f.where);
    const quoted = /"([^"]{2,120})"/.exec(f.detail)?.[1];
    let sentences: string[] = [];
    if (at && quoted) {
      // #520 third run: read the same strings the gate read (claims included), not sectionText.
      const page = pages.find((p) => p.path === at[1]);
      const section = at[2] !== undefined ? page?.sections[Number(at[2])] : undefined;
      const copy = section ? sectionCopy(section) : page && at[3] ? page[at[3] as "title" | "metaDescription"] : undefined;
      if (copy !== undefined) {
        const needle = quoted.toLowerCase();
        sentences = copy
          .split(/\n|(?<=[.!?])\s+/)
          .filter((s) => s.toLowerCase().includes(needle))
          .slice(0, MAX_SENTENCES)
          .map((s) => maskPersonal(s.trim()).slice(0, MAX_CHARS));
      }
    }
    out.push({ rule: f.rule.slice(0, 80), where: f.where.slice(0, 120), sentences });
  }
  return out;
}
