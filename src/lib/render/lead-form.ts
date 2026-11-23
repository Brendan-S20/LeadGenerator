import type { Theme } from "@/lib/design/themes";
import {
  LEAD_CONSENT_ATTR,
  LEAD_FORM_INERT_OPEN,
  LEAD_HONEYPOT_FIELD,
  type LeadFieldKey,
  type LeadFieldSpec,
  type LeadForm,
} from "@/lib/schemas/lead";

/**
 * The quote request form on a generated page (ADR-0028, compliance rulings
 * ll1 to ll3b). Drawn only where the pack places it (`leadFormFor` in
 * packs.ts, read by the caller), always as stored: the exact inert sentinel
 * opening, no `action`, the fields in a disabled fieldset. Only the serve
 * switch turns a response live, by swapping the opening (decision 2), and the
 * inert line then hides itself in CSS (`[data-nl-lead="live"]`), with no
 * script.
 *
 * The words are pinned by compliance and held by the platform in
 * `src/app/_lib/leads/copy.ts`. The LF7 fence keeps the renderer away from
 * that directory except `contract.ts`, so the strings the renderer draws live
 * here, and `lead-form.test.ts` pins each one equal to the platform's
 * constant and to docs/03. Nothing here is written by a model, and nothing
 * here chooses a field: the pack does (ADR-0007, INV-4).
 */
export const LEAD_FORM_COPY = {
  labels: {
    name: "Name",
    phone: "Phone",
    email: "Email (optional)",
    message: "What do you need? (optional)",
    town_or_zip: "Town or ZIP (optional)",
    vehicle: "Year, make and model (optional)",
  } satisfies Record<LeadFieldKey, string>,
  /** LC-C1, directly above the button. `{business}` is `displayName` on record. */
  consent:
    "By sending this, you let {business} call, text or email you about this request. CustomerReady runs this site for {business} and uses your details for nothing else.",
  /** C2, the consent line's link to the tenant notice. */
  noticeLink: "Privacy notice",
  /** LC-I1, on every stored (inert) form. */
  inert: "This form is not taking requests right now.",
  /** LC-I2, beside LC-I1 only when a phone is on record. */
  inertCall: "To reach {business}, call {phone}.",
  /** SG6 (docs/03 INV-10, ruling kk): a sample's form says this beside its button and sends nothing. */
  sample: "This is a sample. Nothing you type here is sent.",
} as const;

/** The tenant notice's fixed path (LF1), served by `src/app/site/%5Flead/privacy/route.ts`. */
export const LEAD_NOTICE_PATH = "/_lead/privacy";

/** Field ids, unique on a page because a page draws one form at most. */
const fieldId = (key: LeadFieldKey) => `nl-${key.replace(/_/g, "-")}`;

const AUTOCOMPLETE: Partial<Record<LeadFieldKey, string>> = { name: "name", phone: "tel", email: "email" };

function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function fill(line: string, values: Record<string, string>): string {
  return line.replace(/\{(\w+)\}/g, (_, k: string) => values[k] ?? `{${k}}`);
}

function control(spec: LeadFieldSpec): string {
  const id = fieldId(spec.key);
  const common = `id="${id}" name="${spec.key}" maxlength="${spec.maxLength}"${spec.required ? " required" : ""}${
    AUTOCOMPLETE[spec.key] ? ` autocomplete="${AUTOCOMPLETE[spec.key]}"` : ""
  }`;
  const input = spec.control === "textarea" ? `<textarea ${common} rows="4"></textarea>` : `<input type="${spec.control}" ${common}>`;
  return `<div class="nl-field"><label for="${id}">${esc(LEAD_FORM_COPY.labels[spec.key])}</label>${input}</div>`;
}

/**
 * The notice link exactly as `leadFormHtml` draws it. The notice route serves
 * only while the tenant's form is live (LF1), so an inert response drops the
 * link rather than send a visitor to a 404 (issue #268). The stored bytes keep it.
 */
export const LEAD_NOTICE_ANCHOR = ` <a href="${LEAD_NOTICE_PATH}">${esc(LEAD_FORM_COPY.noticeLink)}</a>`;

/** An inert response's page: the notice link removed, everything else as stored. */
export function withoutNoticeLink(html: string): string {
  return html.split(LEAD_NOTICE_ANCHOR).join("");
}

/**
 * Issue #282 (interim, until the first live-mode checkout): while a tenant's
 * form is inert, "Get My Estimate" would send a visitor to a disabled form.
 * The serve switch (`serveWithLeadForm`) calls this on an inert response only,
 * so the stored page keeps `/contact` and a live response never reaches here.
 * Each primary estimate button (`act-form`, hero and closing band) becomes a
 * `tel:` link to the number the page's own call bar carries. No call bar or no
 * US number on the page: the page is returned unchanged, never an empty `tel:`.
 * `/contact` itself is untouched.
 */
const CALLBAR_TEL = /<div class="callbar"><a href="tel:\+1(\d{10})">/;
const ESTIMATE = String.raw`<a class="btn (solid|ghost) act-form" href="\/contact"><span>([^<]*)<\/span><\/a>`;
const CALL = (digits: string) => String.raw`<a class="btn (?:solid|ghost) act-call" href="tel:\+1${digits}"><span>[^<]*<\/span><\/a>`;

/**
 * One button, not two: the hero and closing band already carry a "Call (number)"
 * button beside the estimate one, and two buttons that dial the same number are
 * redundant. The estimate button takes the call button's place and shows the
 * number itself ("Call for My Estimate · (313) 884-0142"); its text is its
 * accessible name. An adjacent call button to the same number is dropped,
 * whichever side it sits on; the estimate button keeps the variant of the
 * pair's first button (the primary).
 */
export function withCallEstimateCta(html: string): string {
  const digits = CALLBAR_TEL.exec(html)?.[1];
  if (digits === undefined) return html;
  // Non-breaking space and hyphen: on a narrow screen the number wraps as one piece, never "(313) 884-" over "0142".
  const shown = `(${digits.slice(0, 3)})\u00A0${digits.slice(3, 6)}\u2011${digits.slice(6)}`;
  const button = (variant: string, label: string) =>
    `<a class="btn ${variant} act-form act-call-estimate" href="tel:+1${digits}"><span>Call for ${label.replace(/^Get /, "")} · ${shown}</span></a>`;
  return html
    .replace(new RegExp(`${ESTIMATE}${CALL(digits)}`, "g"), (_m, v: string, label: string) => button(v, label))
    .replace(new RegExp(`${CALL(digits).replace("(?:solid|ghost)", "(solid|ghost)")}${ESTIMATE.replace("(solid|ghost)", "(?:solid|ghost)")}`, "g"), (_m, v: string, label: string) => button(v, label))
    .replace(new RegExp(ESTIMATE, "g"), (_m, v: string, label: string) => button(v, label));
}

export interface LeadFormRecord {
  readonly displayName: string;
  readonly phone?: string;
  /** SG1: a made-up business for the sample gallery. Its form says SG6's sentence and links nowhere. */
  readonly sample?: boolean;
}

/**
 * The form, as stored. On a sample (SG6) the element above the button carries
 * SG6's sentence instead of the consent line: nothing is sent, so nobody is
 * told the business may call them, and the notice link (which serves only on
 * a live form) is not drawn on a page served off the tenant's host.
 */
export function leadFormHtml(form: LeadForm, record: LeadFormRecord, telHref: (phone: string) => string): string {
  const business = esc(record.displayName);
  const consent = record.sample
    ? esc(LEAD_FORM_COPY.sample)
    : `${fill(esc(LEAD_FORM_COPY.consent), { business })}${LEAD_NOTICE_ANCHOR}`;
  const call = record.phone
    ? ` ${fill(esc(LEAD_FORM_COPY.inertCall), { business, phone: `<a href="${telHref(record.phone)}">${esc(record.phone)}</a>` })}`
    : "";
  const inert = record.sample ? "" : `<p class="nl-inert">${esc(LEAD_FORM_COPY.inert)}${call}</p>`;
  // The inert line leads, so a visitor learns the form is off, and gets the number, before the fields.
  return `${LEAD_FORM_INERT_OPEN}${inert}<div class="nl-hp" aria-hidden="true"><input type="text" name="${LEAD_HONEYPOT_FIELD}" tabindex="-1" autocomplete="off"></div>${form.fields
    .map(control)
    .join("")}<p class="nl-consent" ${LEAD_CONSENT_ATTR}>${consent}</p><button type="submit" class="nl-send">${esc(form.button)}</button></fieldset></form>`;
}

/**
 * The form's rules, emitted only on a page that draws it, so every other page
 * is byte for byte what it was. Theme tokens only, and every pair is one
 * `checkPresentation` already holds at 4.5:1 in every presentation: ink and
 * ink-muted on surface, accent-ink on accent. The field edge is `ink-muted`,
 * so it clears the 3:1 a control boundary needs (WCAG 1.4.11) by the same
 * test. The form is a surface panel wherever it lands, so on the accent close
 * or an inverted band its pairs do not change; its own `p` rule comes after
 * the band rules that would recolour it.
 */
export function leadFormCss(t: Theme): string {
  void t;
  return `
.nl-lead{position:relative;margin:28px 0 0;padding:24px;max-width:560px;text-align:left;background:var(--surface);color:var(--ink);
  border:1px solid var(--line);border-radius:var(--radius);box-shadow:var(--sh-plate)}
.nl-lead fieldset{display:grid;gap:16px;min-width:0;margin:0;padding:0;border:0}
.nl-hp{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
.nl-field{display:grid;gap:6px}
.nl-field label{font-weight:700;font-size:15px;line-height:1.3;color:var(--ink)}
.nl-field input,.nl-field textarea{width:100%;min-height:48px;padding:11px 14px;font:inherit;font-size:16px;line-height:1.4;color:var(--ink);
  background:var(--surface);border:1.5px solid var(--ink-muted);border-radius:var(--radius)}
.nl-field textarea{min-height:112px;resize:vertical}
.nl-lead :focus-visible{outline:3px solid var(--accent);outline-offset:2px}
.band .nl-lead p,.band.final .nl-lead p,.band.invert .nl-lead p{max-width:none;margin:0;font-size:14px;line-height:1.5;color:var(--ink-muted)}
.band .nl-lead a,.band.final .nl-lead a,.band.invert .nl-lead a{color:var(--ink);text-decoration:underline;text-underline-offset:2px}
.band .nl-lead a:focus-visible{outline-color:var(--accent)}
.nl-send{justify-self:start;min-height:52px;padding:0 24px;border:0;border-radius:var(--radius);background:var(--accent);color:var(--accent-ink);
  font:inherit;font-size:17px;font-weight:700;cursor:pointer}
.nl-lead fieldset:disabled .nl-send,.nl-lead fieldset:disabled input,.nl-lead fieldset:disabled textarea{cursor:not-allowed}
.band .nl-lead .nl-inert,.band.final .nl-lead .nl-inert,.band.invert .nl-lead .nl-inert{padding-bottom:14px;border-bottom:1px solid var(--line);color:var(--ink);font-weight:600}
.nl-lead[data-nl-lead="live"] .nl-inert{display:none}
/* The sticky header and, on a phone, the sticky call bar sit over the page. A field the browser scrolls to (Tab, or the
   field it flags as invalid) lands between them, not under either. Only pages that draw the form carry this. */
html{scroll-padding-top:128px}
@media (max-width:759px){html{scroll-padding-bottom:calc(var(--callbar-h,66px) + 16px)}}
@media (max-width:640px){.nl-lead{padding:20px}.nl-send{width:100%;justify-self:stretch}}
`;
}
