import { z } from "zod";
import { BusinessFacts } from "./site";

/**
 * Sample businesses: made up, labeled, and inert. docs/03-compliance.md,
 * INV-10, ruling 2026-09-29 (sprint kk), SG1 to SG9.
 *
 * A sample is a business that does not exist, rendered by the production
 * pipeline so a visitor can see what the product makes. The harm INV-9 exists
 * for runs backwards here: a page that reads as a real business, a real
 * customer of ours or a real result, when none of them exists. So a sample
 * record carries `sample: true` (the SG1 flag, on `BusinessFacts`), every
 * claim, checkout, publish, photo link, transactional and outbound path
 * refuses a flagged record, and the values that could reach a real person
 * (a phone line, an inbox, a licence, someone else's mark) are fictional by
 * construction (SG3) and checked here rather than by eye.
 *
 * This module holds the shared contract. The pipeline refuses a sample on the
 * publish surface and gates SG3 in `runQaGate`; the app's paths call
 * `refuseSample` with their own path name.
 */

/** SG4(a), verbatim. Rendered from the flag, never authored. */
export const SAMPLE_LABEL = "Sample site. The business and everything about it are made up.";

/** SG4(b): `<title>`, `og:title` and `og:description` begin with this. */
export const SAMPLE_TITLE_PREFIX = "Sample: ";

/** SG6: beside the button of a form that renders on a sample and sends nothing. */
export const SAMPLE_FORM_NOTE = "This is a sample. Nothing you type here is sent.";

/**
 * Every path SG1 names, plus billing, which the brief to this office named
 * separately from checkout. A new money or mail path adds its name here in the
 * same commit that adds its refusal.
 */
export const SAMPLE_REFUSED_PATHS = [
  "claim",
  "checkout",
  "billing",
  "publish",
  "photo_link",
  "transactional_email",
  "outbound",
  "tenant_store",
] as const;
export type SampleRefusedPath = (typeof SAMPLE_REFUSED_PATHS)[number];

export class SampleRecordRefusal extends Error {
  readonly name = "SampleRecordRefusal";
  readonly path: SampleRefusedPath;
  constructor(path: SampleRefusedPath) {
    super(
      `Refused: a sample record (sample: true) may not reach the ${path} path. A sample is a made-up business ` +
        "shown on /samples only; nobody can claim it, pay for it, publish it, send it a photo link or mail it. " +
        "docs/03 INV-10, ruling 2026-09-29 (sprint kk), SG1.",
    );
    this.path = path;
  }
}

export function isSampleRecord(facts: { readonly sample?: boolean } | null | undefined): boolean {
  return facts?.sample === true;
}

/** Throws `SampleRecordRefusal` when handed a sample. Call it first, before anything is read or written. */
export function refuseSample(facts: { readonly sample?: boolean } | null | undefined, path: SampleRefusedPath): void {
  if (isSampleRecord(facts)) throw new SampleRecordRefusal(path);
}

/* -------------------------------------------------------------------------- */
/* SG3: contact and credential values are fictional by construction            */
/* -------------------------------------------------------------------------- */

/**
 * Metro Detroit area codes. SG3 allows "any Metro Detroit area code"; these are
 * Detroit and the inner Wayne suburbs (313), Oakland (248 and its 947
 * overlay), Macomb (586) and western and downriver Wayne (734).
 */
export const METRO_DETROIT_NPAS = ["313", "248", "947", "586", "734"] as const;

/** `(NPA) 555-01xx`, the NANPA fictional block 555-0100 to 555-0199, nothing else. */
const SAMPLE_PHONE = /^\((\d{3})\) 555-01(\d{2})$/;

/** RFC 2606 names, and nothing that merely ends in one of them as a label. */
const RESERVED_EMAIL_DOMAIN = /@(?:example\.com|example\.net|example\.org|(?:[a-z0-9-]+\.)*[a-z0-9-]+\.example)$/i;

/** Exactly `SAMPLE-` and digits. Never ten digits (a LARA number's shape) and never a LARA prefix. */
const SAMPLE_LICENCE = /^SAMPLE-\d{1,6}$/;

/** Every string value in a record, keys excluded, so a field named `certifications` is not itself a hit. */
function stringValues(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.flatMap(stringValues);
  if (value && typeof value === "object") return Object.values(value).flatMap(stringValues);
  return [];
}

export interface SampleViolation {
  readonly field: string;
  readonly detail: string;
}

/**
 * SG3 as a mechanical check over a sample's facts. Empty means every value that
 * could reach a real line, inbox, licence register or mark holder is fictional
 * by construction. The street is the one SG3 value no pattern can check: it is
 * recorded, with the check behind it, in the fixture's README (SG2, SG9).
 */
export function sampleFactViolations(facts: BusinessFacts): SampleViolation[] {
  const out: SampleViolation[] = [];
  const add = (field: string, detail: string) => out.push({ field, detail });

  if (facts.sample !== true) add("sample", "A sample record carries sample: true, the SG1 flag every money and mail path refuses on.");

  if (!facts.phone) {
    add("phone", "A sample carries a phone in the fictional block, so the page shows a number that rings nobody rather than none.");
  } else {
    const m = SAMPLE_PHONE.exec(facts.phone);
    if (!m) add("phone", `"${facts.phone}" is not (NPA) 555-0100 to 555-0199. NANPA reserves only that block as fictional.`);
    else if (!(METRO_DETROIT_NPAS as readonly string[]).includes(m[1]!)) {
      add("phone", `Area code ${m[1]} is not a Metro Detroit area code (${METRO_DETROIT_NPAS.join(", ")}).`);
    }
  }

  if (facts.email && !RESERVED_EMAIL_DOMAIN.test(facts.email)) {
    add("email", `"${facts.email}" is not at example.com, example.net, example.org or a .example domain (RFC 2606).`);
  }

  facts.licenses.forEach((licence, i) => {
    if (licence.number !== undefined && !SAMPLE_LICENCE.test(licence.number)) {
      add(`licenses[${i}].number`, `"${licence.number}" is not SAMPLE- followed by digits. A real-shaped licence number is somebody's licence.`);
    }
  });

  if (facts.certifications.length > 0) {
    add("certifications", "A sample carries no certification, real or invented. An invented one is INV-9's named harm; a real one is someone else's mark.");
  }
  if (facts.insuranceAccepted.length > 0) add("insuranceAccepted", "A sample names no insurer.");
  if (facts.financing !== undefined) {
    add("financing", "Financing reaches a sample only through the INV-13 structured component and names no lender, so the free-text field stays empty.");
  }

  facts.people.forEach((person, i) => {
    if (person.credential !== undefined) {
      add(`people[${i}].credential`, "A sample's people carry no credential line: a credential is a licence or a certification, and SG3 allows neither outside the SAMPLE- licence.");
    }
  });

  // The same harm in prose. A description, a bio or a differentiator that says
  // certified, accredited, award or licensed carries a credential the fields
  // above were kept clear of. The licence line's own `kind` is the one
  // exception, and it is only ever paired with a SAMPLE- number.
  const text = stringValues({ ...facts, licenses: [] }).join("\n");
  const credential = /\b(certif\w*|accredit\w*|awards?|award-winning|licensed|licensure|bonded|member of|a\+ rated|bbb)\b/i.exec(text);
  if (credential) {
    add("text", `"${credential[0]}" appears in the sample's facts. A sample states no credential, award or membership in any field.`);
  }

  // Brands carried are the one place a real manufacturer's mark would sit on a
  // made-up store and read as a dealer relationship. A sample carries only its
  // own house lines, named with its own name, which the SG2 check already
  // cleared.
  const own = facts.displayName.split(/\s+/)[0]!.toLowerCase();
  facts.brands.forEach((brand, i) => {
    if (!brand.toLowerCase().startsWith(own)) {
      add(`brands[${i}]`, `"${brand}" is not the sample's own house line. A sample names no real or invented third-party brand.`);
    }
  });

  return out;
}

/**
 * A sample's facts as the sample loader reads them: the ordinary record, the
 * flag set, and SG3 clean. A failure names the field.
 */
export const SampleBusinessFacts = BusinessFacts.superRefine((facts, ctx) => {
  for (const v of sampleFactViolations(facts)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: [v.field], message: `SG3: ${v.detail}` });
  }
});
export type SampleBusinessFacts = z.infer<typeof SampleBusinessFacts>;
