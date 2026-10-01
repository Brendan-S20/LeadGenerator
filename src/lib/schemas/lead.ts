import type { PracticeArea } from "./site";

/**
 * The quote request form on a generated site. ADR-0028 (accepted 2026-10-01),
 * compliance ruling 2026-10-01 (sprint ll1), LF1 to LF10.
 *
 * One form, its fields fixed by the pack, never chosen by a model (ADR-0007).
 * Every form has name and phone (required), email (optional) and "What do you
 * need?" (optional, 1000 characters), plus at most one extra field per pack.
 * The keys are a closed union. No rating, satisfaction, feedback or review key
 * may ever join it (INV-4): `lead.test.ts` pins that.
 *
 * This is the contract the pack, the renderer, the serve switch, the `/_lead`
 * endpoint and the rendered gate share. Its names and values are the ones the
 * platform's `src/app/_lib/leads/contract.ts` already serves under; that file
 * was written to re-export from here once this landed, and `lead.test.ts`
 * pins the two equal until it does.
 *
 * No zod and no imports with a value: the middleware (Edge) and the renderer
 * read this module, and the LF7 fence keeps both away from the store.
 */

/** Every key a lead form may carry. Closed: a new key is an ADR change. */
export const LEAD_FIELD_KEYS = ["name", "phone", "email", "message", "town_or_zip", "vehicle"] as const;
export type LeadFieldKey = (typeof LEAD_FIELD_KEYS)[number];

/** The keys every form carries, in order. */
export const LEAD_BASE_FIELDS = ["name", "phone", "email", "message"] as const satisfies readonly LeadFieldKey[];

/** The keys a pack may add, at most one (ADR-0028 decision 1). */
export const LEAD_EXTRA_FIELDS = ["town_or_zip", "vehicle"] as const satisfies readonly LeadFieldKey[];
export type LeadExtraField = (typeof LEAD_EXTRA_FIELDS)[number];

/** Required on every form. */
export const LEAD_REQUIRED_FIELDS = ["name", "phone"] as const satisfies readonly LeadFieldKey[];

export interface LeadFieldSpec {
  readonly key: LeadFieldKey;
  /**
   * The words the visible label begins with. The full label is growth's and
   * compliance's (LF9) and may add a marker such as "(optional)"; the gate
   * holds every label to its stem, so no field can be relabeled into
   * something else (a rating, INV-4).
   */
  readonly labelStem: string;
  readonly required: boolean;
  /** The control the renderer draws. */
  readonly control: "text" | "tel" | "email" | "textarea";
  /** The `maxlength` the renderer draws, the same limit the endpoint enforces. */
  readonly maxLength: number;
}

export const LEAD_FIELD_SPECS: Readonly<Record<LeadFieldKey, LeadFieldSpec>> = {
  name: { key: "name", labelStem: "Name", required: true, control: "text", maxLength: 100 },
  phone: { key: "phone", labelStem: "Phone", required: true, control: "tel", maxLength: 32 },
  email: { key: "email", labelStem: "Email", required: false, control: "email", maxLength: 254 },
  message: { key: "message", labelStem: "What do you need?", required: false, control: "textarea", maxLength: 1000 },
  town_or_zip: { key: "town_or_zip", labelStem: "Town or ZIP", required: false, control: "text", maxLength: 60 },
  vehicle: { key: "vehicle", labelStem: "Year, make and model", required: false, control: "text", maxLength: 100 },
};

/**
 * The professional practice areas whose intake waits for a compliance ruling
 * (LF4: a legal intake can carry confidential matter). Its own list, not the
 * sale hold's: the two may be released on different days.
 */
export const LEAD_INTAKE_HELD_AREAS = ["law", "insurance", "financial_advice"] as const satisfies readonly PracticeArea[];

/** Where a pack draws its form. */
export const LEAD_PLACEMENTS = ["contact", "home_close"] as const;
export type LeadPlacement = (typeof LEAD_PLACEMENTS)[number];

/** The page path the contact placement draws on. */
export const LEAD_CONTACT_PATH = "/contact";

/** The bands the contact placement draws in: the first of these on the contact page. */
export const LEAD_CONTACT_BANDS = ["contact", "showroom", "office"] as const;

/** One band of one page, as the renderer and the rendered gate both see it. */
export interface LeadSlot {
  /** The page's path. */
  readonly path: string;
  /** The band's section kind. */
  readonly sectionKind: string;
  /** True when the band is the page's last section. */
  readonly isLastSection: boolean;
}

/**
 * Whether the form may be drawn in this band (ADR-0028 decision 1, compliance
 * ll4 item 4). The renderer draws it in the first band on a page where this is
 * true, once per page; the rendered gate refuses a form anywhere it is false.
 * One function, so the two cannot disagree.
 * - `contact`: a contact, showroom or office band on the contact page. A site
 *   with no `/contact` page (a one-page site) uses its home page instead, so
 *   every site of a pack with a form carries one on a page it has.
 * - `home_close`: the home page's last section, when it is a `cta` band. The
 *   form sits below that band's actions, so a call stays the primary action.
 */
export function leadFormGoesHere(form: Pick<LeadForm, "placements">, sitePaths: readonly string[], slot: LeadSlot): boolean {
  const contactPage = sitePaths.includes(LEAD_CONTACT_PATH) ? LEAD_CONTACT_PATH : "/";
  if (form.placements.includes("contact") && slot.path === contactPage && (LEAD_CONTACT_BANDS as readonly string[]).includes(slot.sectionKind)) return true;
  return form.placements.includes("home_close") && slot.path === "/" && slot.sectionKind === "cta" && slot.isLastSection;
}

/** A pack's form as packs.ts declares it (ADR-0028 decision 1). */
export interface LeadFormDecl {
  /** Every field, in order: the four base fields, then at most one extra. */
  readonly fields: readonly LeadFieldKey[];
  readonly placements: readonly LeadPlacement[];
  /** The button. Never "Submit"; it passes the pack's CTA bans and the offer scan (LF9). */
  readonly button: string;
}

/** A pack's form, resolved: every field with its spec. */
export interface LeadForm {
  readonly fields: readonly LeadFieldSpec[];
  readonly placements: readonly LeadPlacement[];
  readonly button: string;
}

/** Why a declaration is not a form ADR-0028 allows, or null when it is one. */
export function leadFormDeclProblem(decl: LeadFormDecl): string | null {
  const base = decl.fields.slice(0, LEAD_BASE_FIELDS.length);
  if (base.join(",") !== LEAD_BASE_FIELDS.join(",")) return "the four base fields, in order, come first";
  const extras = decl.fields.slice(LEAD_BASE_FIELDS.length);
  if (extras.length > 1) return "at most one extra field";
  if (extras.some((e) => !(LEAD_EXTRA_FIELDS as readonly string[]).includes(e))) return "the extra field is not on the closed list";
  if (decl.placements.length === 0) return "no placement";
  if (/\bsubmit\b/i.test(decl.button) || decl.button.trim() === "") return "the button is empty or Submit";
  return null;
}

/** Resolves a pack's declaration. Throws on one ADR-0028 does not allow, so a malformed pack fails at load and in tests. */
export function resolveLeadForm(decl: LeadFormDecl): LeadForm {
  const problem = leadFormDeclProblem(decl);
  if (problem) throw new Error(`A lead form declaration ADR-0028 does not allow: ${problem}.`);
  return { fields: decl.fields.map((k) => LEAD_FIELD_SPECS[k]), placements: decl.placements, button: decl.button };
}

/* -------------------------------------------------------------------------- */
/* The markup contract                                                        */
/* -------------------------------------------------------------------------- */

/** The endpoint, on the tenant's own host. */
export const LEAD_PATH = "/_lead";
/** The attribute on the one lead form, "inert" as stored and "live" on a live response. Any other form is refused. */
export const LEAD_FORM_ATTR = "data-nl-lead";
/** The honeypot: off-screen, `aria-hidden`, `tabindex=-1`, `autocomplete=off`. A value means a bot. */
export const LEAD_HONEYPOT_FIELD = "website";
/** The per-response time-trap token, a hidden input only the live opening carries. */
export const LEAD_TOKEN_FIELD = "nl_t";
/** The attribute on the consent line's element, directly above the button (LF2). Its text comes from compliance. */
export const LEAD_CONSENT_ATTR = "data-nl-lead-consent";

/**
 * The sentinel: the exact opening a stored page's form has (decision 2). No
 * `action`, a disabled fieldset. The serve switch swaps every occurrence for
 * `liveLeadFormOpen(token)` on a live response and on no other. The renderer
 * writes exactly this string.
 */
export const LEAD_FORM_INERT_OPEN = '<form class="nl-lead" method="post" data-nl-lead="inert"><fieldset disabled>';

/** A time-trap token is `<13 digits>.<43 base64url>`; nothing else is ever put into the page. */
export const LEAD_TOKEN_SHAPE = /^\d{13}\.[A-Za-z0-9_-]{43}$/;

/** The live opening: posts to this origin's `/_lead`, carries this response's token, fieldset enabled. */
export function liveLeadFormOpen(token: string): string {
  return `<form class="nl-lead" method="post" action="${LEAD_PATH}" data-nl-lead="live"><input type="hidden" name="${LEAD_TOKEN_FIELD}" value="${token}"><fieldset>`;
}
