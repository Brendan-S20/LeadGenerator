import type { SocialChannel } from "./post-rules";
import type { PostSource } from "./post-state";

/**
 * The first draft of each post (issue #180), built from the owner's own
 * words and the confirmed record by fixed templates. No model writes here,
 * so a draft can state only what the owner already put on the site (INV-9).
 * The owner edits any draft before approving it.
 *
 * Per channel:
 *   google     no link in the text: the post's button carries it.
 *   facebook   the link at the end, where Facebook draws its preview.
 *   instagram  the site's address in words: Instagram does not make a link
 *              in a caption clickable.
 */

export type DraftSubject =
  | { readonly source: "blog"; readonly title: string; readonly body: string }
  | { readonly source: "product"; readonly name: string }
  | { readonly source: "service"; readonly name: string; readonly description: string | null }
  | { readonly source: "promo"; readonly offerText: string; readonly terms: string; readonly endsOn: string };

export const subjectSource = (s: DraftSubject): PostSource => s.source;

const EXCERPT_MAX = 220;

/** The first paragraph, cut at a sentence end or a word inside 220 characters. */
export function excerptOf(body: string): string {
  const first = body.split(/\n\s*\n/).map((p) => p.replace(/\s+/g, " ").trim()).find((p) => p.length > 0) ?? "";
  if (first.length <= EXCERPT_MAX) return first;
  const cut = first.slice(0, EXCERPT_MAX);
  const sentence = cut.lastIndexOf(". ");
  if (sentence >= 80) return cut.slice(0, sentence + 1);
  return `${cut.slice(0, cut.lastIndexOf(" ")).replace(/[,;:]$/, "")}...`;
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** "December 24" from 2026-12-24. */
export function dayLabel(date: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!m) return date;
  return `${MONTHS[Number(m[2]) - 1] ?? ""} ${Number(m[3])}`.trim();
}

const sentence = (s: string) => {
  const t = s.trim();
  return /[.!?]$/.test(t) ? t : `${t}.`;
};

function core(subject: DraftSubject): { lead: string; linkLine: string } {
  switch (subject.source) {
    case "blog":
      return { lead: [subject.title.trim(), excerptOf(subject.body)].filter(Boolean).join("\n\n"), linkLine: "Read the full post" };
    case "product":
      return { lead: `New in our shop: ${sentence(subject.name)}`, linkLine: "See it here" };
    case "service":
      return { lead: [`We now offer ${sentence(subject.name)}`, subject.description ? sentence(subject.description) : ""].filter(Boolean).join(" "), linkLine: "Details" };
    case "promo":
      return { lead: [sentence(subject.offerText), subject.terms.trim() ? sentence(subject.terms) : "", `Ends ${dayLabel(subject.endsOn)}.`].filter(Boolean).join(" "), linkLine: "Details" };
  }
}

/** The draft's text for one channel. `link` is the page's absolute https URL, or null. */
export function draftText(subject: DraftSubject, channel: SocialChannel, link: string | null): string {
  const { lead, linkLine } = core(subject);
  if (!link || channel === "google") return lead;
  if (channel === "facebook") return `${lead}\n\n${linkLine}: ${link}`;
  const host = new URL(link).host;
  return `${lead}\n\nMore at ${host}`;
}
