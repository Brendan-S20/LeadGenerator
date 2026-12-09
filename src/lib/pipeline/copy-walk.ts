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

export function sentencesOf(text: string): string[] {
  return text.split(/(?<=[.!?])\s+/).filter((s) => s.trim() !== "");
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
    /** Remove an item whose text would come off entirely (an FAQ answer that is only the bad sentence), while another item stays. */
    dropEmptyItems?: boolean;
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
  if (options.dropEmptyItems) {
    const kept = s.items.filter((i) => !i.text || fixProse(i.text, fix, []) !== null);
    if (kept.length > 0 && kept.length < s.items.length) {
      for (const i of s.items) if (!kept.includes(i)) changes.push({ from: i.text!, to: null });
      items = kept;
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
