import type { Section } from "@/lib/schemas/site";
import { mapCopyStrings, type CopyPath } from "./qa";

/**
 * #520: one way for a pre-gate fix to reach every string the QA gate reads on
 * a section. The strings come from the gate's own walk (`mapCopyStrings`, the
 * walk behind `copyStrings`), so a field the gate reads is a field a fix
 * reaches, including any field added to Section later.
 *
 * A fix judges one unit (a sentence, a list entry, a claim, a trust signal
 * read value then label as the gate reads it) and returns the new text, `null`
 * to remove the unit, or `undefined` to keep it. Nothing is ever added, and no
 * field the schema needs is left empty: when every sentence of a field would
 * come off, the field is kept for the gate to judge.
 */
export type UnitFix = (text: string) => string | null | undefined;

export interface CopyChange {
  readonly from: string;
  readonly to: string | null;
}

/**
 * Words whose period is not a sentence end: "St. Clair Shores", "Dr. Ruiz",
 * "Acme Co. crews" (Sentry FAIL on bebab3a). A single capital initial counts too.
 */
const ABBREVIATION = /(?:^|\s)(?:st|mt|ft|dr|mr|mrs|ms|jr|sr|inc|co|corp|ltd|llc|no|vs|etc|approx|est|estd|estab|ave|blvd|rd|hwy|apt|ste|e\.g|i\.e|[A-Z])\.$/i;

/** Sentences: split after . ! or ? and a space, as before, then rejoined after an abbreviation or an initial. */
export function sentencesOf(text: string): string[] {
  const parts = text.split(/(?<=[.!?])\s+/);
  const out: string[] = [];
  for (const part of parts) {
    const prev = out[out.length - 1];
    if (prev !== undefined && ABBREVIATION.test(prev)) out[out.length - 1] = `${prev} ${part}`;
    else out.push(part);
  }
  return out.filter((s) => s.trim() !== "");
}

/** The field fixed sentence by sentence; `null` when every sentence would come off, the input itself when nothing changed. */
export function fixProse(text: string, fix: UnitFix, changes: CopyChange[]): string | null {
  const all = sentencesOf(text);
  const next = all.map((s) => {
    const r = fix(s);
    return r === undefined ? s : r;
  });
  if (next.every((s, i) => s === all[i])) return text;
  const kept = next.filter((s): s is string => s !== null);
  if (kept.length === 0) return null;
  all.forEach((s, i) => s !== next[i] && changes.push({ from: s, to: next[i]! }));
  return kept.join(" ");
}

/** A string list: entries fixed or removed, never emptied. */
function fixList(xs: readonly string[], fix: UnitFix, changes: CopyChange[]): string[] {
  const next = xs.map((x) => {
    const r = fix(x);
    return r === undefined ? x : r;
  });
  const kept = next.filter((x): x is string => x !== null);
  if (kept.length === 0 && xs.length > 0) return [...xs];
  xs.forEach((x, i) => x !== next[i] && changes.push({ from: x, to: next[i]! }));
  return kept;
}

const isStringList = (v: unknown): v is string[] => Array.isArray(v) && v.length > 0 && v.every((x) => typeof x === "string");

export function fixSectionCopy(
  section: Section,
  fix: UnitFix,
  options: {
    /**
     * "whole": an FAQ entry with any sentence to come off is removed whole (while another stays), and any other
     * item keeps its title while its description is cut, or dropped when nothing is left. Absent: items are prose like any field.
     */
    answers?: "whole";
  } = {},
): { section: Section; changes: CopyChange[] } {
  const changes: CopyChange[] = [];
  let s: Section = section;

  const headedByQuestion = options.answers === "whole" && s.heading.trim().endsWith("?");
  // A claim or a trust signal is one statement: it comes off whole when nothing true is left of it.
  const claims = s.claims.flatMap((c) => {
    const whole = headedByQuestion || (options.answers === "whole" && sentencesOf(c.text).some((x) => x.trim().endsWith("?")));
    const r = fixProse(c.text, fix, whole ? [] : changes);
    if (r === null) {
      changes.push({ from: c.text, to: null });
      return [];
    }
    // Under a question, a claim comes off whole or stays whole for the gate; it is never cut down.
    return [r === c.text || whole ? c : { ...c, text: r }];
  });
  const signals = s.signals.filter((g) => {
    const joined = `${g.value} ${g.label}`;
    if (fix(joined) !== null) return true;
    changes.push({ from: joined, to: null });
    return false;
  });
  let items = s.items;
  // Sentry FAILs on bebab3a and f803e43: text read against a question ("Are
  // you insured?" / "Yes. We are fully insured.") still claims what a cut
  // sentence said. So under "whole", an answer is never cut down: an FAQ
  // entry, or any item titled with a question, goes whole while another item
  // stays, and is otherwise kept for the gate. A section headed by a question
  // keeps its body for the gate too.
  const asked = (i: (typeof s.items)[number]) => s.kind === "faq" || i.title.trim().endsWith("?");
  if (options.answers === "whole") {
    const touched = (i: (typeof s.items)[number]) => !!i.text && fixProse(i.text, fix, []) !== i.text;
    const kept = s.items.filter((i) => !(asked(i) && touched(i)));
    if (kept.length > 0 && kept.length < s.items.length) {
      for (const i of s.items) if (!kept.includes(i)) changes.push({ from: `${i.title} ${i.text}`, to: null });
      items = kept;
    }
    // Any other item keeps its title (a real service name): only its description changes, and goes when nothing true is left of it.
    const next = items.map((i) => {
      if (!i.text || asked(i) || headedByQuestion) return i;
      const r = fixProse(i.text, fix, changes);
      if (r === i.text) return i;
      if (r !== null) return { ...i, text: r };
      changes.push({ from: i.text, to: null });
      const { text: _t, ...rest } = i;
      return rest as typeof i;
    });
    if (next.some((i, n) => i !== items[n])) items = next;
  }
  if (claims.length !== s.claims.length || claims.some((c, i) => c !== s.claims[i]) || signals.length !== s.signals.length || items !== s.items) {
    s = { ...s, claims, signals, items };
  }

  // Every string outside a string list the gate reads, sentence by sentence.
  const listEntry = (path: CopyPath) => path.length === 2 && typeof path[1] === "number" && isStringList((s as Record<string, unknown>)[path[0] as string]);
  // Under "whole", items were settled above, and nothing under a question heading is cut down.
  const settled = (path: CopyPath) => options.answers === "whole" && (path[0] === "items" || headedByQuestion);
  // A field that asks a question itself ("Are you insured? Yes. We are fully insured.") is not cut down either.
  const asksItself = (t: string) => options.answers === "whole" && sentencesOf(t).some((x) => x.trim().endsWith("?"));
  s = mapCopyStrings(s, (t, path) => (listEntry(path) || settled(path) || asksItself(t) ? t : (fixProse(t, fix, changes) ?? t)));

  // String lists (bullets, takeaways, price drivers, and any later one): entries, not prose.
  const lists: Record<string, string[]> = {};
  for (const [k, v] of Object.entries(s)) {
    if (!isStringList(v) || headedByQuestion) continue;
    const next = fixList(v, fix, changes);
    if (next.length !== v.length || next.some((x, i) => x !== v[i])) lists[k] = next;
  }
  if (Object.keys(lists).length > 0) s = { ...s, ...lists };
  return { section: s, changes };
}
