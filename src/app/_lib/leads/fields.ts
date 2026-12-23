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

const PHONE = bounded(32).pipe(
    z
      .string()
      .min(7)
      .regex(/^[0-9+().\-\s]+(?:\s*(?:x|ext\.?)\s*\d{1,6})?$/i)
      .refine((s) => (s.match(/\d/g) ?? []).length >= 7, "too few digits"),
);

const RULES: Record<LeadFieldKey, z.ZodType<string | null>> = {
  name: z
    .string()
    .transform((s) => s.trim())
    .pipe(z.string().min(1).max(100)),
  phone: PHONE,
  email: optional(254).refine((s) => s === null || /^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[^\s@<>(),;:"]+$/.test(s), "email"),
  message: optional(1000),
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

/** The pack's fields from a posted form. Fields the pack does not name are ignored, never stored. */
export function parseLead(form: URLSearchParams, fields: readonly LeadFieldKey[]): { ok: true; lead: ParsedLead } | { ok: false } {
  const values: Partial<Record<LeadFieldKey, string | null>> = {};
  for (const key of fields) {
    const raw = form.get(key) ?? "";
    const parsed = RULES[key].safeParse(raw);
    if (!parsed.success) return { ok: false };
    values[key] = parsed.data;
  }
  const name = values.name;
  const phone = values.phone;
  if (typeof name !== "string" || typeof phone !== "string") return { ok: false };
  const extra: Record<string, string> = {};
  for (const key of EXTRA_LEAD_FIELDS as readonly LeadFieldKey[]) {
    const v = values[key];
    if (typeof v === "string") extra[key] = v;
  }
  return { ok: true, lead: { name, phone, email: values.email ?? null, message: values.message ?? null, extra } };
}
