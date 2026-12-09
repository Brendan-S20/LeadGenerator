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

/** Sentences, split only after . ! or ? followed by space and a capital, digit or quote, and never after an abbreviation. */
export function sentencesOf(text: string): string[] {
  const parts = text.split(/(?<=[.!?])\s+(?=["'“(\[]?[A-Z0-9])/);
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

  // A claim or a trust signal is one statement: it comes off whole when nothing true is left of it.
  const claims = s.claims.flatMap((c) => {
    const r = fixProse(c.text, fix, changes);
    if (r === null) {
      changes.push({ from: c.text, to: null });
      return [];
    }
    return [r === c.text ? c : { ...c, text: r }];
  });
  const signals = s.signals.filter((g) => {
    const joined = `${g.value} ${g.label}`;
    if (fix(joined) !== null) return true;
    changes.push({ from: joined, to: null });
    return false;
  });
  let items = s.items;
  if (options.answers === "whole") {
    // Sentry FAIL on bebab3a: an answer read against its question ("Are you
    // insured?" / "Yes. We are fully insured.") still claims what a cut
    // sentence said, so an FAQ answer is never cut down. When any sentence of
    // it would come off, the whole entry goes while another entry stays;
    // otherwise it is kept for the gate.
    if (s.kind === "faq") {
      const touched = (i: (typeof s.items)[number]) => !!i.text && fixProse(i.text, fix, []) !== i.text;
      const kept = s.items.filter((i) => !touched(i));
      if (kept.length > 0 && kept.length < s.items.length) {
        for (const i of s.items) if (!kept.includes(i)) changes.push({ from: `${i.title} ${i.text}`, to: null });
        items = kept;
      }
    } else {
      // Any other item keeps its title (a real service name): only its description changes, and goes when nothing true is left of it.
      items = s.items.map((i) => {
        if (!i.text) return i;
        const r = fixProse(i.text, fix, changes);
        if (r === i.text) return i;
        if (r !== null) return { ...i, text: r };
        changes.push({ from: i.text, to: null });
        const { text: _t, ...rest } = i;
        return rest as typeof i;
      });
      if (items.every((i, n) => i === s.items[n])) items = s.items;
    }
  }
  if (claims.length !== s.claims.length || claims.some((c, i) => c !== s.claims[i]) || signals.length !== s.signals.length || items !== s.items) {
    s = { ...s, claims, signals, items };
  }

  // Every string outside a string list the gate reads, sentence by sentence.
  const listEntry = (path: CopyPath) => path.length === 2 && typeof path[1] === "number" && isStringList((s as Record<string, unknown>)[path[0] as string]);
  s = mapCopyStrings(s, (t, path) => (listEntry(path) ? t : (fixProse(t, fix, changes) ?? t)));

  // String lists (bullets, takeaways, price drivers, and any later one): entries, not prose.
  const lists: Record<string, string[]> = {};
  for (const [k, v] of Object.entries(s)) {
    if (!isStringList(v)) continue;
    const next = fixList(v, fix, changes);
    if (next.length !== v.length || next.some((x, i) => x !== v[i])) lists[k] = next;
  }
  if (Object.keys(lists).length > 0) s = { ...s, ...lists };
  return { section: s, changes };
}
