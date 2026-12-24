import { z } from "zod";
import { leadFormFor, type PackId } from "@/lib/industry/packs";
import type { PracticeArea } from "@/lib/schemas/site";
import { EXTRA_LEAD_FIELDS, type LeadFieldKey } from "./contract";

/**
 * Which fields a tenant's form carries, and the zod check a post must pass
 * (ADR-0028 decisions 1 and 3).
 *
 * The form is the pack's, read through `leadFormFor` in `packs.ts`, the same
 * function the renderer and the rendered gate read, so the three cannot
 * disagree. It returns null for medical_dental (LF4), and for
 * professional_b2b when the practice area is law, insurance or financial
 * advice, or is absent (LF4's intake hold, failing closed). Null means no
 * form, so the form is never live and `/_lead` refuses.
 */
export function leadFieldsFor(pack: PackId | null, opts: { practiceArea?: PracticeArea } = {}): readonly LeadFieldKey[] | null {
  if (pack === null) return null;
  const form = leadFormFor(pack, opts.practiceArea === undefined ? {} : { practiceArea: opts.practiceArea });
  return form === null ? null : form.fields.map((f) => f.key);
}

/**
 * Trimmed and no longer than `max`. A rule piped after this one does not run
 * on a longer value: a pattern that backtracks costs seconds of CPU on a
 * hostile value, and this check runs before any rate limit (issue #908). Zod
 * runs the checks chained on one string even after `max` has failed, so the
 * pattern must be in its own `pipe`.
 */
const bounded = (max: number) =>
  z
    .string()
    .transform((s) => s.trim())
    .pipe(z.string().max(max));

const blankAsNull = (s: string) => (s === "" ? null : s);

const optional = (max: number) => bounded(max).transform(blankAsNull);

/**
 * A number copied from iPhone Contacts, a chat or a web page can carry marks
 * nobody can see (U+202D and U+202C around the number) or a typographic dash.
 * The marks are dropped and each dash becomes "-", so the number is checked,
 * and stored, as the visitor reads it. Runs after `bounded`.
 */
const asRead = (s: string) =>
  s
    .replace(/[\u00AD\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/g, "")
    .replace(/[\u2010-\u2015\u2212]/g, "-")
    .trim();

const PHONE = bounded(32).transform(asRead).pipe(
    z
      .string()
      .min(7)
      .regex(/^[0-9+().\-\s]+(?:\s*(?:x|ext\.?)\s*\d{1,6})?$/i)
      .refine((s) => (s.match(/\d/g) ?? []).length >= 7, "too few digits"),
);

/**
 * A form posts each line break as CRLF, but the box's `maxlength` counts it as
 * one (issue #908). Made LF before the length check, and stored that way. Plain
 * string replacement: no pattern sees the value, which may be long (see `bounded`).
 */
const oneCharLineBreaks = z.string().transform((s) => s.replaceAll("\r\n", "\n").replaceAll("\r", "\n"));

const RULES: Record<LeadFieldKey, z.ZodType<string | null>> = {
  name: z
    .string()
    .transform((s) => s.trim())
    .pipe(z.string().min(1).max(100)),
  phone: PHONE,
  email: optional(254).refine((s) => s === null || /^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[^\s@<>(),;:"]+$/.test(s), "email"),
  message: oneCharLineBreaks.pipe(optional(1000)),
  town_or_zip: optional(60),
  vehicle: optional(100),
};

export interface ParsedLead {
  readonly name: string;
  readonly phone: string;
  readonly email: string | null;
  readonly message: string | null;
  /** The pack's extra field, when it has one and the visitor filled it. */
  readonly extra: Readonly<Record<string, string>>;
}

/** Why the field check refused a send (issue #908): a fixed code, never the value. */
export type LeadProblem = "name_missing" | "name_long" | "phone" | "email" | "message_long" | "town_long" | "vehicle_long";

/** The code for a field `RULES` refused. Only the name can be refused both for being empty and for being long. */
function problemOf(key: LeadFieldKey, raw: string): LeadProblem {
  switch (key) {
    case "name":
      return raw.trim() === "" ? "name_missing" : "name_long";
    case "phone":
    case "email":
      return key;
    case "message":
      return "message_long";
    case "town_or_zip":
      return "town_long";
    case "vehicle":
      return "vehicle_long";
  }
}

export interface LeadRefusal {
  readonly ok: false;
  /** The first field, in form order, that failed. */
  readonly field: LeadFieldKey;
  readonly reason: LeadProblem;
}

/** The pack's fields from a posted form. Fields the pack does not name are ignored, never stored. */
export function parseLead(form: URLSearchParams, fields: readonly LeadFieldKey[]): { ok: true; lead: ParsedLead } | LeadRefusal {
  const values: Partial<Record<LeadFieldKey, string | null>> = {};
  for (const key of fields) {
    const raw = form.get(key) ?? "";
    const parsed = RULES[key].safeParse(raw);
    if (!parsed.success) return { ok: false, field: key, reason: problemOf(key, raw) };
    values[key] = parsed.data;
  }
  const name = values.name;
  const phone = values.phone;
  // Every form has both (ADR-0028 decision 1); this is for a field list that does not.
  if (typeof name !== "string") return { ok: false, field: "name", reason: "name_missing" };
  if (typeof phone !== "string") return { ok: false, field: "phone", reason: "phone" };
  const extra: Record<string, string> = {};
  for (const key of EXTRA_LEAD_FIELDS as readonly LeadFieldKey[]) {
    const v = values[key];
    if (typeof v === "string") extra[key] = v;
  }
  return { ok: true, lead: { name, phone, email: values.email ?? null, message: values.message ?? null, extra } };
}
