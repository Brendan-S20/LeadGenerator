import { createHash } from "node:crypto";
import type { PackId } from "@/lib/industry/packs";
import * as copy from "./copy";
import { requiredProgress, slotCounts, type LiveLink } from "./upload";
import { PHOTOS_PER_SLOT } from "./token";

/**
 * The owner photo pages as complete HTML documents. ADR-0019 decision 2,
 * docs/copy-funnel-spec.md section 9 (strings from `./copy`, never inline).
 *
 * Phone first, no JavaScript, no third-party resource, one inline style
 * block allowed by hash in the CSP. Every form posts back to the page's own
 * URL with a relative query (`action="?step=..."`), so the token is never
 * written into the document: it is in the address bar the owner already
 * has, and nowhere else. The file input has `accept="image/*"` and no
 * `capture`, so a phone offers the camera roll, where the photos are. One
 * file per row and per post (the plain-form path of the ADR); selecting
 * several at once is the JavaScript path's, slice B.
 */

const CSS = `
:root{color-scheme:light dark}
*{box-sizing:border-box}
body{margin:0;font:17px/1.55 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;color:#14201b;background:#fff}
main{max-width:620px;margin:0 auto;padding:28px 20px 96px}
.kicker{margin:0 0 6px;font-size:14px;letter-spacing:.06em;text-transform:uppercase;font-weight:700;color:#0f5a42}
h1{margin:0 0 10px;font-size:28px;line-height:1.15;letter-spacing:-.02em}
h2{margin:28px 0 8px;font-size:21px;line-height:1.25}
p{margin:0 0 14px}
.muted{color:#4a5752}
.small{font-size:15px}
.notice{margin:0 0 18px;padding:12px 14px;border-radius:10px;background:#eef6f2;border:1px solid #b9d8ca}
.notice.bad{background:#fdf1ee;border-color:#e7bfb4}
.progress{position:sticky;top:0;margin:0 -20px 16px;padding:10px 20px;background:#fff;border-bottom:1px solid #e2e7e4;font-weight:700}
ol{list-style:none;margin:0;padding:0;display:grid;gap:16px}
li{border:1px solid #d5ddd9;border-radius:14px;padding:16px}
label{display:block;margin-bottom:10px}
.ask{display:block;font-weight:700}
.mark{font-weight:400;color:#4a5752;font-size:15px}
.coach{display:block;color:#4a5752;font-size:15px;margin-top:3px}
.state{margin:8px 0 0;font-size:15px;font-weight:700;color:#0f5a42}
input[type=file]{display:block;width:100%;font-size:16px;margin:0 0 10px}
button{display:block;width:100%;min-height:52px;padding:14px 18px;border:0;border-radius:12px;background:#0f5a42;color:#fff;font:inherit;font-weight:700}
button.secondary{background:#fff;color:#0f5a42;border:2px solid #0f5a42}
a.secondary{display:block;text-align:center;min-height:52px;padding:13px 18px;margin-top:12px;border:2px solid #0f5a42;border-radius:12px;color:#0f5a42;font-weight:700;text-decoration:none}
.done{margin-top:28px;padding-top:20px;border-top:1px solid #e2e7e4}
.fine{margin-top:10px;color:#4a5752;font-size:15px}
@media (prefers-color-scheme:dark){
  body{color:#f2f4f3;background:#14201b}
  .progress{background:#14201b;border-color:#2c3a34}
  li{border-color:#34443d}
  .muted,.coach,.fine,.mark{color:#b3beb9}
  .kicker,.state{color:#8fd3b6}
  .notice{background:#1d2d26;border-color:#2f5a48}
  .notice.bad{background:#35211c;border-color:#6b3a2e}
  button{background:#8fd3b6;color:#0b1a14}
  button.secondary,a.secondary{background:transparent;color:#8fd3b6;border-color:#8fd3b6}
}
`;

/** The CSP source for the one style block, so no other style can apply. */
export const STYLE_HASH = `'sha256-${createHash("sha256").update(CSS, "utf8").digest("base64")}'`;

export const PHOTO_PAGE_CSP = [
  "default-src 'none'",
  `style-src ${STYLE_HASH}`,
  "img-src 'self'",
  "form-action 'self'",
  "base-uri 'none'",
  "frame-ancestors 'none'",
].join("; ");

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function doc(title: string, body: string): string {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<meta name="referrer" content="no-referrer">
<title>${escapeHtml(title)}</title>
<style>${CSS}</style>
</head><body><main>
${body}
</main></body></html>`;
}

const p = (text: string, cls = "") => `<p${cls ? ` class="${cls}"` : ""}>${escapeHtml(text)}</p>`;

/** The one refusal page. It names no business and no reason (spec 9 rule 5). */
export function deadLinkPage(): string {
  return doc(copy.DEAD_LINK_TAB, `<h1>${escapeHtml(copy.DEAD_LINK_HEADING)}</h1>\n${copy.deadLinkParagraphs().map((t) => p(t, "muted")).join("\n")}`);
}

export function unavailablePage(): string {
  return doc(copy.DEAD_LINK_TAB, `<h1>${escapeHtml(copy.UNAVAILABLE_HEADING)}</h1>\n${p(copy.UNAVAILABLE_LINE, "muted")}`);
}

function header(link: LiveLink): string {
  const { required } = requiredProgress(link);
  return `<p class="kicker">${escapeHtml(link.business)}</p>
<h1>${escapeHtml(copy.titleLine(required))}</h1>
${p(copy.EXPLAINER, "muted")}`;
}

/** Screen 1: the consent and one button. */
export function consentPage(link: LiveLink): string {
  const [first, second] = copy.consentParagraphs(link.business);
  return doc(
    copy.tabTitle(link.business),
    `${header(link)}
<h2>${escapeHtml(copy.CONSENT_HEADING)}</h2>
${p(first)}
${p(second)}
<form method="post" action="?step=agree">
<button type="submit">${escapeHtml(copy.AGREE_BUTTON)}</button>
</form>
${p(copy.AGREE_SMALL_LINE, "fine")}`,
  );
}

export interface AskNotice {
  readonly slotId: string | null;
  readonly line: string;
  readonly tone: "ok" | "bad";
}

function rowState(count: number): string {
  if (count >= PHOTOS_PER_SLOT) return `<p class="state">${escapeHtml(copy.SENT_ROW_FULL)}</p>`;
  if (count > 0) return `<p class="state">${escapeHtml(copy.SENT)}</p>`;
  return "";
}

/** Screen 2: one form per slot, required first, with what was already sent marked. */
export function askPage(link: LiveLink, options: { notice?: AskNotice; welcomeBack?: boolean } = {}): string {
  const counts = slotCounts(link.photos);
  const progress = requiredProgress(link);
  const linkFull = link.photos.length >= link.request.maxPhotos;
  const ordered = [...link.slots.filter((s) => s.required), ...link.slots.filter((s) => !s.required)];
  const notice = options.notice
    ? `<p class="notice${options.notice.tone === "bad" ? " bad" : ""}" role="status">${escapeHtml(options.notice.line)}</p>`
    : "";
  const welcome = options.welcomeBack && link.photos.length > 0 ? p(copy.WELCOME_BACK, "notice") : "";
  const progressLine =
    progress.filled >= progress.required ? copy.allRequiredLine(progress.required) : copy.progressLine(progress.filled, progress.required);

  const rows = ordered
    .map((slot) => {
      const count = counts.get(slot.id) ?? 0;
      const inputId = `photo-${slot.id}`;
      const mark = slot.required ? copy.REQUIRED_MARK : copy.OPTIONAL_MARK;
      const form =
        count >= PHOTOS_PER_SLOT || linkFull
          ? ""
          : `<form method="post" action="?step=photo&amp;slot=${encodeURIComponent(slot.id)}" enctype="multipart/form-data">
<input id="${inputId}" name="photo" type="file" accept="image/*">
<button type="submit" class="secondary">${escapeHtml(copy.SEND_BUTTON)}</button>
</form>`;
      return `<li>
<label for="${inputId}"><span class="ask">${escapeHtml(slot.ask)} <span class="mark">${escapeHtml(mark)}</span></span>
<span class="coach">${escapeHtml(slot.coach)}</span></label>
${form}
${rowState(count)}
</li>`;
    })
    .join("\n");

  return doc(
    copy.tabTitle(link.business),
    `${header(link)}
${welcome}${notice}
<h2>${escapeHtml(copy.ASK_HEADING)}</h2>
${p(copy.askLine(link.request.pack as PackId))}
${p(copy.startLine(progress.required), "muted")}
<p class="progress" role="status">${escapeHtml(progressLine)}</p>
<ol>
${rows}
</ol>
${p(copy.LOCATION_SMALL_PRINT, "fine")}
<div class="done">
<form method="post" action="?step=done">
<button type="submit">${escapeHtml(copy.DONE_BUTTON)}</button>
</form>
${p(copy.DONE_SMALL_LINE, "fine")}
</div>`,
  );
}

/** The I'm done tap with required rows still empty. */
export function confirmFinishPage(link: LiveLink): string {
  const progress = requiredProgress(link);
  return doc(
    copy.tabTitle(link.business),
    `${header(link)}
${p(copy.finishAnywayLine(progress.filled, progress.required))}
<form method="post" action="?step=done&amp;confirm=1">
<button type="submit">${escapeHtml(copy.FINISH_ANYWAY_BUTTON)}</button>
</form>
<a class="secondary" href="?">${escapeHtml(copy.KEEP_GOING_BUTTON)}</a>`,
  );
}

export function donePage(): string {
  return doc(copy.DONE_HEADING, `<h1>${escapeHtml(copy.DONE_HEADING)}</h1>\n${copy.doneParagraphs().map((t) => p(t)).join("\n")}`);
}
