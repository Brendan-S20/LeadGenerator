/**
 * Issue #12: the keywords handled on every inbound text. A text is a keyword
 * only when it is the keyword alone (case and surrounding spaces and
 * punctuation ignored), the carriers' rule: "Stop by at 3" is a message,
 * not an opt-out.
 */

export type Keyword = "stop" | "start" | "help";

const STOP = new Set(["STOP", "STOPALL", "UNSUBSCRIBE", "CANCEL", "END", "QUIT", "OPTOUT", "REVOKE"]);
const START = new Set(["START", "UNSTOP", "YES", "OPTIN"]);
const HELP = new Set(["HELP", "INFO"]);

/** The keyword lists, as the campaign registration lists them (`campaign-paste.ts`). */
export const KEYWORDS: Readonly<Record<Keyword, readonly string[]>> = { stop: [...STOP], start: [...START], help: [...HELP] };

/**
 * Spaces and punctuation at either end, any script's: phones turn "Stop" into
 * “Stop” and "..." into "…", and those are still the keyword alone.
 */
const EDGE = /^[\s\p{P}]+|[\s\p{P}]+$/gu;

export function keywordOf(body: string | null | undefined): Keyword | null {
  if (typeof body !== "string") return null;
  const word = body
    .trim()
    .replace(EDGE, "")
    .toUpperCase();
  if (STOP.has(word)) return "stop";
  if (START.has(word)) return "start";
  if (HELP.has(word)) return "help";
  return null;
}
