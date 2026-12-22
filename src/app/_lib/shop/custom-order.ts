import { createHash } from "node:crypto";
import { parseLead } from "@/app/_lib/leads/fields";
import { consentLine } from "@/app/_lib/leads/copy";
import { LEAD_FORM_COPY, LEAD_NOTICE_PATH } from "@/lib/render/lead-form";
import { LEAD_BASE_FIELDS, LEAD_HONEYPOT_FIELD, LEAD_TOKEN_FIELD, LEAD_TOKEN_SHAPE } from "@/lib/schemas/lead";
import {
  CUSTOM_ORDER_ACCEPT,
  CUSTOM_ORDER_EXTRA_MAX_BYTES,
  CUSTOM_ORDER_FIELD_KEYS,
  CUSTOM_ORDER_FIELD_SPECS,
  CUSTOM_ORDER_FILENAME_MAX,
  CUSTOM_ORDER_FILE_COUNT_KEY,
  CUSTOM_ORDER_FILE_FIELD,
  CUSTOM_ORDER_FILE_TYPES,
  CUSTOM_ORDER_MAX_FILE_BYTES,
  CUSTOM_ORDER_MAX_FILES,
  CUSTOM_ORDER_MAX_QUANTITY,
  CUSTOM_ORDER_PAGE_PATH,
  CUSTOM_ORDER_POST_PATH,
  CUSTOM_ORDER_POSTED_FILENAME_MAX,
  type CustomOrderFieldKey,
  type CustomOrderFileType,
} from "@/lib/schemas/custom-order";
import type { CustomOrderFileInput } from "@/lib/providers/db/custom-order-files";
import { shopEnabled } from "./flag";

/**
 * Issue #178 (Shop 5 of 8): the custom order request, pure parts. The page
 * the buyer fills in, the parse of what they post, and the checks every
 * artwork file must pass before anything is stored. The endpoint is
 * `custom-order-handler.ts`; the stores are `site_leads` and
 * `site_lead_files` (migration 0063). ADR-0059.
 */

/**
 * The legal gate on issue #178 ("file uploads in the privacy notice"). False
 * in the tree: the tenant privacy notice does not yet say that artwork files
 * are collected, kept with the request and deleted with it. Until compliance
 * approves that wording and it ships in the notice, no custom order form is
 * live anywhere, whatever SHOP_ENABLED says. Turning it on is a reviewed
 * commit, like LEAD_CAPTURE_LIVE.
 */
export const CUSTOM_ORDER_INTAKE_APPROVED = false;

/** Whether custom order intake may run at all on this deployment: SHOP_ENABLED and the legal gate. */
export function customOrdersOn(env: Readonly<Record<string, string | undefined>> = process.env, approved: boolean = CUSTOM_ORDER_INTAKE_APPROVED): boolean {
  return approved && shopEnabled(env);
}

/** The pack whose sites take custom orders. */
export const CUSTOM_ORDER_PACK = "apparel_print" as const;

/** The base fields the custom order form shares with every quote form: name, phone, email, and the notes as `message`. */
export const CUSTOM_ORDER_BASE_FIELDS = LEAD_BASE_FIELDS;

// ------------------------------------------------------------- the copy

export const CUSTOM_ORDER_COPY = {
  title: "Custom orders",
  intro: "Tell {business} what you want made and attach your artwork or logo, so they can contact you about price and timing.",
  labels: {
    name: "Name",
    phone: "Phone",
    email: "Email (optional)",
    message: "Notes (optional)",
  },
  files: "Artwork or logo files (optional)",
  /** Compliance #192 review, F2: the notice at the point of upload, verbatim. Inside form_version. */
  filesKept: "Files are kept as you send them, including details such as where a photo was taken.",
  filesHelp: `PNG, JPG or PDF. Up to ${CUSTOM_ORDER_MAX_FILES} files, ${CUSTOM_ORDER_MAX_FILE_BYTES / (1024 * 1024)} MB each.`,
  button: "Send Request",
  navLink: "Custom orders",
} as const;

// ------------------------------------------------------------- the files

/** The type the bytes prove, or null. Never the name and never the declared type. */
export function sniffFileType(bytes: Uint8Array): CustomOrderFileType | null {
  const starts = (sig: readonly number[]) => bytes.length >= sig.length && sig.every((b, i) => bytes[i] === b);
  if (starts([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  if (starts([0xff, 0xd8, 0xff])) return "image/jpeg";
  if (starts([0x25, 0x50, 0x44, 0x46, 0x2d])) return "application/pdf";
  return null;
}

/**
 * A PDF that names an action which runs on open (script, launch, an embedded
 * file, a form submit). Artwork never needs one, so it is refused. A scan of
 * the raw bytes: it misses what a compressed object stream hides, which is
 * why the owner's download is also served as an attachment under a sandbox
 * policy (`/account/requests/file/<id>`).
 */
export function pdfLooksActive(bytes: Uint8Array): boolean {
  const text = Buffer.from(bytes).toString("latin1");
  return /\/(?:JavaScript|JS|Launch|EmbeddedFile|SubmitForm|ImportData|RichMedia|OpenAction)\b/.test(text);
}

const EXTENSION_OF: Record<CustomOrderFileType, string> = { "image/png": ".png", "image/jpeg": ".jpg", "application/pdf": ".pdf" };

/**
 * The name the file is stored under: the base name the browser sent, control
 * characters and path separators removed, trimmed, cut to 120 characters
 * keeping the extension, or `artwork-<n>.<ext>` when nothing usable is left.
 */
export function storedFilename(raw: string, type: CustomOrderFileType, index: number): string {
  const base = (raw.split(/[\\/]/).pop() ?? "").replace(/[\u0000-\u001f\u007f]/g, "").replace(/\s+/g, " ").trim();
  const fallback = `artwork-${index + 1}${EXTENSION_OF[type]}`;
  if (base === "" || base === "." || base === "..") return fallback;
  const chars = [...base];
  if (chars.length <= CUSTOM_ORDER_FILENAME_MAX) return base;
  const dot = base.lastIndexOf(".");
  const ext = dot > 0 ? base.slice(dot) : "";
  const keep = [...ext].length < 12 ? ext : "";
  return `${chars.slice(0, CUSTOM_ORDER_FILENAME_MAX - [...keep].length).join("").trim()}${keep}` || fallback;
}

export type FileRefusal = "too_many_files" | "name_too_long" | "file_too_big" | "file_type";

/** An empty file input (no file chosen), or a text value in the file field: not a file. */
const isPicked = (entry: FormDataEntryValue): entry is File => typeof entry !== "string" && !(entry.size === 0 && entry.name === "");

/**
 * The refusals that need no file's bytes and no work on any name: too many
 * files, or a name over the limit. The endpoint asks this before it reads them.
 */
export function refusedBeforeReading(entries: readonly FormDataEntryValue[]): FileRefusal | null {
  const picked = entries.filter(isPicked);
  if (picked.length > CUSTOM_ORDER_MAX_FILES) return "too_many_files";
  return picked.some((file) => file.name.length > CUSTOM_ORDER_POSTED_FILENAME_MAX) ? "name_too_long" : null;
}

/** The posted files, each proven, or why they are refused. An empty file input (no file chosen) is skipped. */
export function checkArtwork(entries: readonly FormDataEntryValue[], bytesOf: readonly Uint8Array[]): { ok: true; files: CustomOrderFileInput[] } | { ok: false; reason: FileRefusal } {
  const early = refusedBeforeReading(entries);
  if (early !== null) return { ok: false, reason: early };
  const files: CustomOrderFileInput[] = [];
  const picked = entries.map((entry, i) => ({ entry, bytes: bytesOf[i] as Uint8Array })).filter(({ entry }) => isPicked(entry));
  for (const [i, { entry, bytes }] of picked.entries()) {
    const file = entry as File;
    if (bytes.byteLength === 0 || bytes.byteLength > CUSTOM_ORDER_MAX_FILE_BYTES) return { ok: false, reason: bytes.byteLength === 0 ? "file_type" : "file_too_big" };
    const type = sniffFileType(bytes);
    if (type === null) return { ok: false, reason: "file_type" };
    // The name must agree with the bytes, and so must the declared type when the browser sent one it knows.
    const lower = file.name.toLowerCase();
    if (!(CUSTOM_ORDER_FILE_TYPES[type] as readonly string[]).some((ext) => lower.endsWith(ext))) return { ok: false, reason: "file_type" };
    const declared = (file.type ?? "").toLowerCase();
    if (declared !== "" && declared !== "application/octet-stream" && declared !== type && !(type === "image/jpeg" && declared === "image/jpg")) return { ok: false, reason: "file_type" };
    if (type === "application/pdf" && pdfLooksActive(bytes)) return { ok: false, reason: "file_type" };
    files.push({ filename: storedFilename(file.name, type, i), contentType: type, bytes });
  }
  return { ok: true, files };
}

// ------------------------------------------------------------- the fields

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DAY_MS = 24 * 60 * 60 * 1000;

/** A due date: a real calendar day from yesterday (time zones) to two years out, or null when it is not one. */
export function validDueDate(value: string, now: Date): boolean {
  const m = DATE.exec(value);
  if (!m) return false;
  const day = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  if (new Date(day).toISOString().slice(0, 10) !== value) return false;
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return day >= today - DAY_MS && day <= today + 730 * DAY_MS;
}

const oneLine = (s: string) => s.replace(/[\u0000-\u001f\u007f\u2028\u2029]/g, " ").replace(/\s+/g, " ").trim();

export interface ParsedCustomOrder {
  readonly name: string;
  readonly phone: string;
  readonly email: string | null;
  /** The notes. */
  readonly message: string | null;
  /** The order fields and the artwork file count, for `site_leads.extra`. */
  readonly extra: Readonly<Record<string, string>>;
}

/** The order fields from a posted form, or null when one fails its rule. */
export function parseOrderFields(form: { get(name: string): FormDataEntryValue | null }, now: Date): Record<CustomOrderFieldKey, string | null> | null {
  const out = {} as Record<CustomOrderFieldKey, string | null>;
  for (const key of CUSTOM_ORDER_FIELD_KEYS) {
    const spec = CUSTOM_ORDER_FIELD_SPECS[key];
    const raw = form.get(key);
    if (raw !== null && typeof raw !== "string") return null;
    const value = oneLine(raw ?? "");
    if (value === "") {
      if (spec.required) return null;
      out[key] = null;
      continue;
    }
    if ([...value].length > spec.maxLength) return null;
    if (key === "quantity" && !(/^[0-9]{1,5}$/.test(value) && Number(value) >= 1 && Number(value) <= CUSTOM_ORDER_MAX_QUANTITY)) return null;
    if (key === "due_date" && !validDueDate(value, now)) return null;
    out[key] = key === "quantity" ? String(Number(value)) : value;
  }
  return out;
}

/** The whole request apart from the files: the base fields as the quote form parses them, then the order fields. */
export function parseCustomOrder(form: FormData, fileCount: number, now: Date): { ok: true; order: ParsedCustomOrder } | { ok: false } {
  const params = new URLSearchParams();
  for (const key of CUSTOM_ORDER_BASE_FIELDS) {
    const v = form.get(key);
    if (v !== null && typeof v !== "string") return { ok: false };
    if (v !== null) params.set(key, v);
  }
  const base = parseLead(params, CUSTOM_ORDER_BASE_FIELDS);
  if (!base.ok) return { ok: false };
  const fields = parseOrderFields(form, now);
  if (fields === null) return { ok: false };
  const extra: Record<string, string> = {};
  for (const key of CUSTOM_ORDER_FIELD_KEYS) {
    const v = fields[key];
    if (v !== null) extra[key] = v;
  }
  extra[CUSTOM_ORDER_FILE_COUNT_KEY] = String(fileCount);
  if (Buffer.byteLength(JSON.stringify(extra), "utf8") > CUSTOM_ORDER_EXTRA_MAX_BYTES) return { ok: false };
  const { name, phone, email, message } = base.lead;
  return { ok: true, order: { name, phone, email, message, extra } };
}

/** sha256 hex of the labels, consent line and button the buyer saw, with the notice's version (the quote form's `form_version`, ADR-0028). */
export function customOrderFormVersion(business: string, noticeVersion: string): string {
  return createHash("sha256")
    .update(
      JSON.stringify({
        v: 1,
        form: "custom_order",
        consent: consentLine(business),
        labels: [
          ...CUSTOM_ORDER_BASE_FIELDS.map((k) => CUSTOM_ORDER_COPY.labels[k]),
          ...CUSTOM_ORDER_FIELD_KEYS.map((k) => CUSTOM_ORDER_FIELD_SPECS[k].formLabel),
          CUSTOM_ORDER_COPY.files,
          CUSTOM_ORDER_COPY.filesKept,
        ],
        button: CUSTOM_ORDER_COPY.button,
        notice: noticeVersion,
      }),
    )
    .digest("hex");
}

// ------------------------------------------------------------- the page

function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

const fill = (line: string, values: Record<string, string>) => line.replace(/\{(\w+)\}/g, (_, k: string) => values[k] ?? `{${k}}`);

const telHref = (phone: string) => `tel:${phone.replace(/[^0-9+]/g, "")}`;

/** The stored, inert opening: no action, fieldset disabled. Only `liveCustomOrderOpen` posts. */
export const CUSTOM_ORDER_INERT_OPEN = '<form class="nl-lead nl-custom" method="post" enctype="multipart/form-data" data-nl-custom="inert"><fieldset disabled>';

export function liveCustomOrderOpen(token: string): string {
  if (!LEAD_TOKEN_SHAPE.test(token)) return CUSTOM_ORDER_INERT_OPEN;
  return `<form class="nl-lead nl-custom" method="post" action="${CUSTOM_ORDER_POST_PATH}" enctype="multipart/form-data" data-nl-custom="live"><input type="hidden" name="${LEAD_TOKEN_FIELD}" value="${token}"><fieldset>`;
}

const AUTOCOMPLETE: Record<string, string> = { name: "name", phone: "tel", email: "email" };
const BASE_SPEC = {
  name: { control: "text", max: 100, required: true },
  phone: { control: "tel", max: 32, required: true },
  email: { control: "email", max: 254, required: false },
  message: { control: "textarea", max: 1000, required: false },
} as const;

function baseControl(key: (typeof CUSTOM_ORDER_BASE_FIELDS)[number]): string {
  const spec = BASE_SPEC[key];
  const id = `co-${key}`;
  const common = `id="${id}" name="${key}" maxlength="${spec.max}"${spec.required ? " required" : ""}${AUTOCOMPLETE[key] ? ` autocomplete="${AUTOCOMPLETE[key]}"` : ""}`;
  const input = spec.control === "textarea" ? `<textarea ${common} rows="4"></textarea>` : `<input type="${spec.control}" ${common}>`;
  return `<div class="nl-field"><label for="${id}">${esc(CUSTOM_ORDER_COPY.labels[key])}</label>${input}</div>`;
}

function orderControl(key: CustomOrderFieldKey): string {
  const spec = CUSTOM_ORDER_FIELD_SPECS[key];
  const id = `co-${key.replace(/_/g, "-")}`;
  const extra =
    spec.control === "number" ? ` min="1" max="${CUSTOM_ORDER_MAX_QUANTITY}" step="1" inputmode="numeric"` : spec.control === "date" ? "" : ` maxlength="${spec.maxLength}"`;
  return `<div class="nl-field"><label for="${id}">${esc(spec.formLabel)}</label><input type="${spec.control}" id="${id}" name="${key}"${spec.required ? " required" : ""}${extra}></div>`;
}

export const CUSTOM_ORDER_CSS = `
.custom-order .nl-lead{margin:24px 0 0;padding:24px;max-width:640px;background:var(--surface);color:var(--ink);border:1px solid var(--line);border-radius:var(--radius)}
.custom-order fieldset{display:grid;gap:16px;min-width:0;margin:0;padding:0;border:0}
.custom-order .nl-field{display:grid;gap:6px}
.custom-order label{font-weight:600}
.custom-order input,.custom-order textarea{width:100%;min-height:44px;padding:10px 12px;font:inherit;color:var(--ink);background:var(--bg);border:1px solid var(--line);border-radius:var(--radius)}
.custom-order input[type=file]{padding:8px}
.custom-order .co-pair{display:grid;gap:16px}
@media (min-width:640px){.custom-order .co-pair{grid-template-columns:1fr 1fr}}
.custom-order .nl-hp{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
.custom-order .co-help,.custom-order .nl-consent,.custom-order .nl-inert{margin:0;font-size:.95rem}
.custom-order .nl-send{min-height:48px;padding:12px 20px;font:inherit;font-weight:700;color:var(--on-accent,#fff);background:var(--accent);border:0;border-radius:var(--radius);cursor:pointer}
.custom-order fieldset[disabled] .nl-send{opacity:.6;cursor:not-allowed}`;

export interface CustomOrderPageInput {
  readonly business: string;
  readonly phone: string | null;
  /** This response's time-trap token when the form is live, else null (the inert form). */
  readonly token: string | null;
}

/** The page's `<main>` body and metadata, for `shopDocument`. `form` is true only when live. */
export function customOrderPage(input: CustomOrderPageInput): { title: string; description: string; path: string; main: string; form: boolean } {
  const business = esc(input.business);
  const live = input.token !== null && LEAD_TOKEN_SHAPE.test(input.token);
  const call = input.phone ? ` ${fill(esc(LEAD_FORM_COPY.inertCall), { business, phone: `<a href="${telHref(input.phone)}">${esc(input.phone)}</a>` })}` : "";
  const inert = live ? "" : `<p class="nl-inert">${esc(LEAD_FORM_COPY.inert)}${call}</p>`;
  const consent = `${esc(consentLine(input.business))} <a href="${LEAD_NOTICE_PATH}">${esc(LEAD_FORM_COPY.noticeLink)}</a>`;
  const [name, phone, email, message] = CUSTOM_ORDER_BASE_FIELDS.map(baseControl) as [string, string, string, string];
  const form =
    `${live ? liveCustomOrderOpen(input.token as string) : CUSTOM_ORDER_INERT_OPEN}${inert}` +
    `<div class="nl-hp" aria-hidden="true"><input type="text" name="${LEAD_HONEYPOT_FIELD}" tabindex="-1" autocomplete="off"></div>` +
    `${orderControl("garment")}<div class="co-pair">${orderControl("quantity")}${orderControl("due_date")}</div>${orderControl("sizes")}${orderControl("colors")}` +
    `<div class="nl-field"><label for="co-artwork">${esc(CUSTOM_ORDER_COPY.files)}</label><input type="file" id="co-artwork" name="${CUSTOM_ORDER_FILE_FIELD}" accept="${CUSTOM_ORDER_ACCEPT}" multiple aria-describedby="co-artwork-help"><p class="co-help" id="co-artwork-help">${esc(CUSTOM_ORDER_COPY.filesHelp)} ${esc(CUSTOM_ORDER_COPY.filesKept)}</p></div>` +
    `${message}<div class="co-pair">${name}${phone}</div>${email}` +
    `<p class="nl-consent">${consent}</p><button type="submit" class="nl-send">${esc(CUSTOM_ORDER_COPY.button)}</button></fieldset></form>`;
  return {
    title: `${CUSTOM_ORDER_COPY.title} | ${input.business}`.slice(0, 70),
    description: fill(CUSTOM_ORDER_COPY.intro, { business: input.business }).slice(0, 160),
    path: CUSTOM_ORDER_PAGE_PATH,
    form: live,
    main: `<section class="shop custom-order"><style>${CUSTOM_ORDER_CSS}</style><div class="wrap"><h1>${esc(CUSTOM_ORDER_COPY.title)}</h1><p>${fill(esc(CUSTOM_ORDER_COPY.intro), { business })}</p>${form}</div></section>`,
  };
}

/** The page with a "Custom orders" link after the Shop link in the main menu, current on the custom order page. */
export function withCustomOrderNavLink(html: string, current: boolean): string {
  const open = html.indexOf('<nav aria-label="Main">');
  if (open === -1) return html;
  const close = html.indexOf("</nav>", open);
  if (close === -1) return html;
  let nav = html.slice(open, close);
  if (nav.includes(`href="${CUSTOM_ORDER_PAGE_PATH}"`)) return html;
  if (current) nav = nav.replace(/ aria-current="page"/g, "");
  return `${html.slice(0, open)}${nav}<a href="${CUSTOM_ORDER_PAGE_PATH}"${current ? ' aria-current="page"' : ""}>${esc(CUSTOM_ORDER_COPY.navLink)}</a>${html.slice(close)}`;
}
