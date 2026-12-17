import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { ReactNode } from "react";
import { billingGateOf, type BillingEnv } from "@/lib/providers/billing";
import { START_FORM_LIVE } from "@/app/_lib/intake/flag";
import { transactionalSenderStatusOf } from "@/lib/providers/email/sender-status";
import { LEAD_CAPTURE_LIVE, contactInbox } from "./launch-flags";
import { fluid } from "./product-surface";

/**
 * `/privacy` and `/terms`, rendered from growth's markdown in `docs/legal/`.
 * docs/03, ruling 2026-09-29 (sprint kk), PV1 to PV10, TM1 to TM11, X1 to X3.
 *
 * The file is the single source: the page carries no words of its own beyond
 * what the file says. Two locks keep a draft off the host:
 *
 *   1. the route's flag in `./launch-flags`, off until the sign-off exists;
 *   2. `legalProblems`, which refuses the file while it still holds a
 *      `[BRACKET]` (PV1: "A placeholder is a failed build") or a draft marker,
 *      so a flag flipped before the file is final still serves 404.
 *
 * The contact inbox is never written into the files. They carry the token
 * `{{CONTACT_INBOX}}` where PV1, PV8 and TM1 need it, and `resolveLegal`
 * fills it from `CONTACT_INBOX` only while `CONTACT_INBOX_LIVE` is on
 * (docs/03 kk10, KK10-C1). While it is off the token is a problem like a
 * bracket, so the page 404s rather than serve without an address or with a
 * fallback one.
 *
 * Issue #53: a line that is true only on one side of a launch switch sits in
 * a block between `<!-- if CONDITION -->` (or `<!-- if not CONDITION -->`)
 * and `<!-- end if -->`, each on its own line. `resolveLegal` keeps or drops
 * the block from `legalConditions`, so the page never says "test mode" once
 * billing is live, or "waitlist" once /start is. Blocks do not nest. An
 * unknown condition or an unclosed block is a problem, like a bracket. The
 * pages are static, so a switch takes effect on the next deploy.
 *
 * Blockquotes that begin `**Note` are draft notes and never published: they
 * are dropped here, whatever they say.
 *
 * The parser handles exactly what the drafts use: `#` to `###` headings,
 * paragraphs, `-` lists with indented continuation lines, pipe tables, `---`,
 * blockquotes, `**bold**` and `` `code` ``. Text reaches React as strings, so
 * nothing in the file is ever interpreted as HTML.
 */

export type LegalName = "privacy" | "terms";

export function readLegal(name: LegalName): string {
  return readFileSync(join(process.cwd(), "docs", "legal", `${name}.md`), "utf8");
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** The document's "Effective date: November 19, 2026" line as `2026-11-19`, or null when absent or unreadable (#274). */
export function legalEffectiveDate(md: string): string | null {
  const m = /^\*\*Effective date:\s*([A-Za-z]+) (\d{1,2}), (\d{4})\*\*\s*$/m.exec(md);
  if (!m) return null;
  const month = MONTHS.indexOf(m[1]!) + 1;
  const day = Number(m[2]);
  if (month === 0 || day < 1 || day > 31) return null;
  return `${m[3]}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** Where the drafts name the contact inbox. Filled only by `resolveLegal`, only while the inbox is live. */
export const INBOX_TOKEN = "{{CONTACT_INBOX}}";

/**
 * The launch switches a legal file may key a block on (issue #53).
 * `resend_live` (issue #83) is true exactly when the transactional selector
 * would send through Resend (`TRANSACTIONAL_EMAIL_PROVIDER=resend` with a
 * usable config), so /privacy names Resend in the same deploy that moves the
 * mail to it, never ahead of it, and names Google as the sender until then.
 * `lead_capture_live` (ADR-0028 LF8, docs/03 ruling 2026-11-18) is the code
 * constant `LEAD_CAPTURE_LIVE`, so /privacy covers people who send a quote
 * request in the same deploy that lets a form take one, never after it.
 */
export type LegalCondition = "start_form_live" | "billing_live" | "resend_live" | "lead_capture_live";
export type LegalConditions = Readonly<Record<LegalCondition, boolean>>;

/** Today's switches: `START_FORM_LIVE`, the billing gate at `live`, the transactional sender at Resend, and `LEAD_CAPTURE_LIVE`. */
export function legalConditions(env: BillingEnv = process.env, leadCaptureLive: boolean = LEAD_CAPTURE_LIVE): LegalConditions {
  return {
    start_form_live: START_FORM_LIVE,
    billing_live: billingGateOf(env) === "live",
    resend_live: transactionalSenderStatusOf(env).kind === "resend",
    lead_capture_live: leadCaptureLive,
  };
}

const BLOCK_OPEN = /^<!-- if (not )?([a-z_]+) -->$/;
const BLOCK_CLOSE = "<!-- end if -->";

function isCondition(name: string): name is LegalCondition {
  return name === "start_form_live" || name === "billing_live" || name === "resend_live" || name === "lead_capture_live";
}

/** Problems with the file's conditional blocks: unknown names, nesting, a stray or missing end. */
function blockProblems(md: string): string[] {
  const out: string[] = [];
  let open = false;
  for (const raw of md.replace(/\r\n/g, "\n").split("\n")) {
    const line = raw.trim();
    const m = BLOCK_OPEN.exec(line);
    if (m) {
      if (open) out.push("a conditional block opens inside another");
      if (!isCondition(m[2] as string)) out.push(`unknown condition ${m[2]}`);
      open = true;
    } else if (line === BLOCK_CLOSE) {
      if (!open) out.push("an end if with no open block");
      open = false;
    } else if (line.startsWith("<!--")) {
      out.push("an HTML comment that is not a conditional block");
    }
  }
  if (open) out.push("a conditional block is never closed");
  return out;
}

/** The file with its conditional blocks kept or dropped, and their marker lines removed. */
export function resolveBlocks(md: string, conditions: LegalConditions = legalConditions()): string {
  const out: string[] = [];
  let keep = true;
  for (const raw of md.replace(/\r\n/g, "\n").split("\n")) {
    const line = raw.trim();
    const m = BLOCK_OPEN.exec(line);
    if (m) {
      const name = m[2] as string;
      const value = isCondition(name) ? conditions[name] : false;
      keep = m[1] ? !value : value;
      continue;
    }
    if (line === BLOCK_CLOSE) {
      keep = true;
      continue;
    }
    if (keep) out.push(raw);
  }
  // A dropped block can leave two blank lines; the parser treats them as one, but keep the text tidy.
  return out.join("\n").replace(/\n{3,}/g, "\n\n");
}

/**
 * The file with its blocks resolved and the inbox token filled, or the token
 * left while `inbox` is null. There is no fallback address.
 */
export function resolveLegal(md: string, inbox: string | null = contactInbox(), conditions: LegalConditions = legalConditions()): string {
  const resolved = resolveBlocks(md, conditions);
  return inbox ? resolved.split(INBOX_TOKEN).join(inbox) : resolved;
}

/** Everything that keeps the file from publishing. Empty means it may serve (behind its flag). */
export function legalProblems(md: string, inbox: string | null = contactInbox()): string[] {
  const out: string[] = blockProblems(md);
  if (md.includes(INBOX_TOKEN) && !inbox) out.push("the contact inbox is not live (KK10-C1)");
  if (/\{\{(?!CONTACT_INBOX\}\})[^}]*\}\}/.test(md)) out.push("unknown {{token}}");
  for (const m of md.matchAll(/\[[A-Z][A-Z0-9 ,.'&/-]*\]/g)) out.push(`unfilled bracket ${m[0]}`);
  if (/\(draft\)/i.test(md)) out.push("the title still says (draft)");
  if (/\*\*Draft\b/.test(md)) out.push("the draft notice is still at the top");
  if (/\bthis draft\b/i.test(md)) out.push('the file still speaks of "this draft"');
  return out;
}

export type LegalBlock =
  | { readonly kind: "h1" | "h2" | "h3"; readonly text: string }
  | { readonly kind: "p"; readonly lines: readonly string[] }
  | { readonly kind: "ul"; readonly items: readonly string[] }
  | { readonly kind: "table"; readonly head: readonly string[]; readonly rows: readonly (readonly string[])[] }
  | { readonly kind: "quote"; readonly text: string }
  | { readonly kind: "hr" };

function cells(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((c) => c.trim());
}

export function parseLegal(md: string): LegalBlock[] {
  const lines = md.replace(/\r\n/g, "\n").split("\n");
  const blocks: LegalBlock[] = [];
  let para: string[] = [];
  const flush = () => {
    if (para.length > 0) blocks.push({ kind: "p", lines: para });
    para = [];
  };

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] as string;
    if (line.trim() === "") {
      flush();
      continue;
    }
    const heading = /^(#{1,3}) (.*)$/.exec(line);
    if (heading) {
      flush();
      blocks.push({ kind: `h${heading[1]!.length}` as "h1" | "h2" | "h3", text: heading[2]!.trim() });
      continue;
    }
    if (/^---+\s*$/.test(line)) {
      flush();
      blocks.push({ kind: "hr" });
      continue;
    }
    if (line.startsWith(">")) {
      flush();
      const quote: string[] = [];
      while (i < lines.length && (lines[i] as string).startsWith(">")) {
        quote.push((lines[i] as string).replace(/^>\s?/, ""));
        i += 1;
      }
      i -= 1;
      const text = quote.join(" ").replace(/\s+/g, " ").trim();
      // Draft notes are never published.
      if (!text.startsWith("**Note")) blocks.push({ kind: "quote", text });
      continue;
    }
    if (line.startsWith("|")) {
      flush();
      const rows: string[][] = [];
      while (i < lines.length && (lines[i] as string).startsWith("|")) {
        rows.push(cells(lines[i] as string));
        i += 1;
      }
      i -= 1;
      const [head = [], , ...body] = rows;
      blocks.push({ kind: "table", head, rows: body });
      continue;
    }
    if (/^- /.test(line)) {
      flush();
      const items: string[] = [];
      while (i < lines.length) {
        const l = lines[i] as string;
        if (/^- /.test(l)) items.push(l.slice(2).trim());
        else if (/^\s{2,}\S/.test(l) && items.length > 0) items[items.length - 1] += ` ${l.trim()}`;
        else break;
        i += 1;
      }
      i -= 1;
      blocks.push({ kind: "ul", items });
      continue;
    }
    para.push(line.trim());
  }
  flush();
  return blocks;
}

/** `**bold**` and `` `code` `` as React nodes. Anything else is plain text. */
export function inline(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /\*\*([^*]+)\*\*|`([^`]+)`/g;
  let last = 0;
  let key = 0;
  for (const m of text.matchAll(re)) {
    if (m.index! > last) out.push(text.slice(last, m.index));
    if (m[1] !== undefined) out.push(<strong key={key++}>{m[1]}</strong>);
    else out.push(<code key={key++}>{m[2]}</code>);
    last = m.index! + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

/**
 * A paragraph whose lines are all short is an address block (the drafts'
 * Contact sections) and keeps its line breaks. Any other paragraph is
 * hard-wrapped prose and joins with spaces.
 */
function isAddressBlock(lines: readonly string[]): boolean {
  return lines.length > 1 && lines.every((l) => l.length <= 40);
}

export function LegalDocument({ md }: { md: string }) {
  const blocks = parseLegal(md);
  return (
    <article className="legal">
      {blocks.map((b, i) => {
        switch (b.kind) {
          case "h1":
            return (
              <h1 key={i} className="np-h1">
                {inline(b.text)}
              </h1>
            );
          case "h2":
            return (
              <h2 key={i} className="np-h2">
                {inline(b.text)}
              </h2>
            );
          case "h3":
            return (
              <h3 key={i} className="np-h3">
                {inline(b.text)}
              </h3>
            );
          case "p":
            return (
              <p key={i}>
                {isAddressBlock(b.lines)
                  ? b.lines.flatMap((l, j) => (j === 0 ? inline(l) : [<br key={`br${j}`} />, ...inline(l)]))
                  : inline(b.lines.join(" "))}
              </p>
            );
          case "ul":
            return (
              <ul key={i}>
                {b.items.map((item, j) => (
                  <li key={j}>{inline(item)}</li>
                ))}
              </ul>
            );
          case "table":
            return (
              <div key={i} className="legal-table">
                <table>
                  <thead>
                    <tr>
                      {b.head.map((h, j) => (
                        <th key={j} scope="col">
                          {inline(h)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {b.rows.map((row, j) => (
                      <tr key={j}>
                        {row.map((c, k) => (
                          <td key={k} data-label={b.head[k]?.replace(/`/g, "")}>
                            {inline(c)}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );
          case "quote":
            return <blockquote key={i}>{inline(b.text)}</blockquote>;
          case "hr":
            return <hr key={i} />;
        }
      })}
    </article>
  );
}

/** `fluid` in rem: the same size at the default 16px, but it grows with the reader's browser text size, as the paragraphs do. */
function fluidRem(min: number, max: number): string {
  return fluid(min, max).replace(/([\d.]+)px/g, (_, n: string) => `${Number(n) / 16}rem`);
}

export const LEGAL_CSS = `
.legal{--np-h1:${fluidRem(30, 44)};--np-h2:${fluidRem(22, 26)};--np-h3:${fluidRem(19, 21)}}
.legal{max-width:70ch;margin:0 auto;padding:40px 20px 64px;line-height:1.6}
.legal h1{margin:0 0 20px}
.legal h2{margin:36px 0 12px}
.legal h3{margin:24px 0 8px}
.legal p,.legal ul{margin:0 0 14px}
.legal p,.legal li{overflow-wrap:anywhere}
.legal h1,.legal h2,.legal h3,.legal td{overflow-wrap:break-word}
.legal ul{padding-left:22px}
.legal li{margin:0 0 6px}
.legal hr{border:0;border-top:1px solid var(--np-line);margin:28px 0}
.legal code{font-size:.92em;background:var(--np-surface-alt);padding:1px 5px;border-radius:4px}
.legal blockquote{margin:0 0 14px;padding-left:14px;border-left:3px solid var(--np-line)}
.legal-table{overflow-x:auto;margin:0 0 16px}
.legal table{border-collapse:collapse;width:100%;font-size:.9375rem}
.legal th,.legal td{text-align:left;vertical-align:top;padding:8px 10px;border-bottom:1px solid var(--np-line)}
.legal th{font-weight:800}
@media (max-width:560px){
.legal table,.legal tbody,.legal tr,.legal td{display:block;width:100%}
.legal thead{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
.legal tr{padding:10px 0;border-bottom:1px solid var(--np-line)}
.legal td{border:0;padding:2px 0}
.legal td[data-label]::before{content:attr(data-label);display:block;font-weight:800;font-size:.8125rem}
}
`;
