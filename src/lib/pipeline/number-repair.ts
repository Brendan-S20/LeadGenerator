import { z } from "zod";
import type { BusinessFacts, ClaimsContract, Section, SitePage } from "@/lib/schemas/site";
import { withoutRoutingFacts } from "@/lib/schemas/site";
import { maskTemplateOwned } from "@/lib/industry/fact-templates";
import type { ModelProvider } from "@/lib/providers/types";
import type { Finding } from "./qa";

/**
 * One bounded repair pass for INV-9 number-not-on-record (CR #66 v6).
 *
 * The number detector stays strict; nothing here loosens it. When the ONLY
 * blockers a run has are number-not-on-record findings on specific sentences,
 * those sentences, and only those, go back to the model once with the finding
 * attached, and the gate runs again on the result. If it still fails, the run
 * is qa_failed exactly as before. One pass, never a loop.
 *
 * A rewrite is applied only where its `original` is exactly one of the flagged
 * sentences, inside the section (or title or meta description) it was flagged
 * in. Every other string on the site is left byte for byte, so the pass can
 * fix a number and cannot touch anything it was not asked about.
 */

export const NUMBER_RULE = "INV-9 number-not-on-record";

/** Where a flagged sentence lives. */
export type RepairSpot =
  | { readonly path: string; readonly kind: "section"; readonly index: number }
  | { readonly path: string; readonly kind: "title" | "metaDescription" };

export interface RepairTarget {
  readonly spot: RepairSpot;
  /** The full sentence the number sits in, as written. */
  readonly sentence: string;
  /** The gate's own finding detail, fed back to the model. */
  readonly finding: string;
}

const WHERE = /^(\/\S*) (?:section\[(\d+)\] \([a-z_]+\)|(title|metaDescription))$/;
const MATCH = /^"(.+?)" states /;

/** Splits text into sentences, keeping each one's own words exactly. */
function sentencesOf(text: string): string[] {
  return text.split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter((s) => s !== "");
}

/** Every string a section shows, nested values included. */
function sectionStrings(section: Section): string[] {
  const out: string[] = [];
  const walk = (v: unknown) => {
    if (typeof v === "string") out.push(v);
    else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === "object") Object.values(v).forEach(walk);
  };
  walk(section);
  return out;
}

/**
 * The repair targets, or null when the pass does not apply: some blocker is
 * not a number-not-on-record finding, or a flagged spot or sentence cannot be
 * found exactly. Null means "fail as before", never "guess".
 */
export function repairTargets(findings: readonly Finding[], pages: readonly SitePage[]): RepairTarget[] | null {
  const blockers = findings.filter((f) => f.severity === "blocker");
  if (blockers.length === 0 || blockers.some((f) => f.rule !== NUMBER_RULE)) return null;
  const targets: RepairTarget[] = [];
  for (const f of blockers) {
    const where = WHERE.exec(f.where);
    const match = MATCH.exec(f.detail)?.[1];
    if (!where || !match) return null;
    const page = pages.find((p) => p.path === where[1]);
    if (!page) return null;
    let spot: RepairSpot;
    let strings: string[];
    if (where[2] !== undefined) {
      const index = Number(where[2]);
      const section = page.sections[index];
      if (!section) return null;
      spot = { path: page.path, kind: "section", index };
      strings = sectionStrings(section);
    } else {
      const field = where[3] as "title" | "metaDescription";
      spot = { path: page.path, kind: field };
      strings = [page[field]];
    }
    const sentence = strings.flatMap(sentencesOf).find((s) => s.includes(match));
    if (!sentence) return null;
    if (!targets.some((t) => t.sentence === sentence && sameSpot(t.spot, spot))) targets.push({ spot, sentence, finding: f.detail });
  }
  return targets;
}

const sameSpot = (a: RepairSpot, b: RepairSpot) =>
  a.path === b.path && a.kind === b.kind && (a.kind !== "section" || (b.kind === "section" && a.index === b.index));

/** What the model returns: one rewrite per flagged sentence. */
export const SentenceRewrites = z.object({
  rewrites: z
    .array(
      z.object({
        original: z.string().min(1),
        replacement: z.string().min(1).max(400),
      }),
    )
    .min(1)
    .max(12),
});
export type SentenceRewrites = z.infer<typeof SentenceRewrites>;

export const REPAIR_SYSTEM = `
You fix single sentences on a small local business website. Each sentence below
states a number the business's confirmed record does not hold, so a QA gate
refused it. Rewrite each one so it no longer states that number, and keeps the
rest of its meaning. Remove the number or say it without a number; never
replace it with a different number, and never add a fact that is not in the
CONFIRMED FACTS block. Keep the same voice and roughly the same length. No em
dashes.

Return JSON: {"rewrites": [{"original": "<the sentence exactly as given>", "replacement": "<the fixed sentence>"}]}, one entry per sentence.
`.trim();

export function repairUser(facts: BusinessFacts, claimsContract: ClaimsContract, targets: readonly RepairTarget[]): string {
  const record = claimsContract === 2 ? maskTemplateOwned(withoutRoutingFacts(facts)) : withoutRoutingFacts(facts);
  const items = targets.map((t, i) => `${i + 1}. SENTENCE: ${t.sentence}\n   WHY IT WAS REFUSED: ${t.finding}`);
  return [`CONFIRMED FACTS\n${JSON.stringify(record, null, 2)}`, `SENTENCES TO FIX\n${items.join("\n")}`].join("\n\n");
}

/** Replaces `original` with `replacement` in every string of a value, deeply. */
function replaceDeep<T>(value: T, original: string, replacement: string): T {
  if (typeof value === "string") return value.split(original).join(replacement) as T;
  if (Array.isArray(value)) return value.map((v) => replaceDeep(v, original, replacement)) as T;
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, replaceDeep(v, original, replacement)])) as T;
  }
  return value;
}

export interface RepairApplied {
  readonly pages: SitePage[];
  /** Each applied rewrite, for the log. */
  readonly applied: Array<{ readonly where: string; readonly original: string; readonly replacement: string }>;
}

/** Applies only rewrites whose original is a flagged sentence, only at that sentence's spot. */
export function applyRewrites(pages: readonly SitePage[], targets: readonly RepairTarget[], reply: SentenceRewrites): RepairApplied {
  let out = pages.map((p) => ({ ...p, sections: [...p.sections] }));
  const applied: RepairApplied["applied"] = [];
  for (const target of targets) {
    const rewrite = reply.rewrites.find((r) => r.original.trim() === target.sentence);
    if (!rewrite || rewrite.replacement.trim() === target.sentence) continue;
    const replacement = rewrite.replacement.trim();
    out = out.map((page) => {
      if (page.path !== target.spot.path) return page;
      if (target.spot.kind === "section") {
        const index = target.spot.index;
        const sections = page.sections.map((s, i) => (i === index ? replaceDeep(s, target.sentence, replacement) : s));
        return { ...page, sections };
      }
      return { ...page, [target.spot.kind]: page[target.spot.kind].split(target.sentence).join(replacement) };
    });
    const where = target.spot.kind === "section" ? `${target.spot.path} section[${target.spot.index}]` : `${target.spot.path} ${target.spot.kind}`;
    applied.push({ where, original: target.sentence, replacement });
  }
  return { pages: out, applied };
}

/** The one model call. Throws as any model call does; the caller records it. */
export async function requestRewrites(
  models: ModelProvider,
  facts: BusinessFacts,
  claimsContract: ClaimsContract,
  targets: readonly RepairTarget[],
): Promise<{ value: SentenceRewrites; costUsd: number }> {
  const { value, costUsd } = await models.structured({
    stage: "write",
    system: REPAIR_SYSTEM,
    user: repairUser(facts, claimsContract, targets),
    parse: (raw) => SentenceRewrites.parse(raw),
    schema: SentenceRewrites,
  });
  return { value, costUsd };
}
