import { z } from "zod";
import { SectionKind, SitePlan, type BusinessFacts } from "@/lib/schemas/site";
import { pack as packOf, SECTION_FACTS, type PackId } from "@/lib/industry/packs";
import { populatedFields } from "./qa";

/**
 * PLAN's response contract, and the only shape repairs it allows.
 *
 * 2026-11-14, cr-test-roofing (CR #66): with the assistant prefill gone, the
 * live model returned a plan with no tone, theme or pack, a page with no path
 * or navLabel, and sections as objects instead of kind strings. The fix is to
 * send the exact schema (`anthropic.ts`: structured outputs, else an auto tool,
 * else text; never a forced tool_choice) and retry once with the
 * zod issues. This module is the narrow repair in front of `SitePlan.parse`:
 * it maps only what is unambiguously the same value in another wrapper, and it
 * never supplies a value the model did not give. Tone, theme and pack are
 * never defaulted; pack comes from the tenant record or from the model.
 */

/** The plan schema for a run. A tenant whose record names its pack gets a plan that may only carry that pack. */
export function planSchemaFor(pack?: PackId) {
  return pack ? SitePlan.extend({ pack: z.enum([pack]) }) : SitePlan;
}

const SECTION_KINDS: ReadonlySet<string> = new Set(SectionKind.options);

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * A section given as an object is the kind it names, when it names exactly one
 * valid kind under `kind` or `type`. Two different names, or a name that is not
 * a section kind, is left as it was for the schema to refuse.
 */
function sectionKindOf(section: unknown): unknown {
  if (!isRecord(section)) return section;
  const named = [section.kind, section.type].filter((v): v is string => typeof v === "string");
  const distinct = [...new Set(named)];
  if (distinct.length === 1 && SECTION_KINDS.has(distinct[0]!)) return distinct[0];
  return section;
}

/**
 * Repairs that change no meaning: a section object that names its kind becomes
 * the kind string, and `nav_label` is read as `navLabel` when `navLabel` is
 * absent. Anything else passes through untouched. A valid plan is returned
 * unchanged, so the fixture and handoff channels parse exactly as before.
 */
export function normalizePlanShape(raw: unknown): unknown {
  if (!isRecord(raw) || !Array.isArray(raw.pages)) return raw;
  const pages = raw.pages.map((page) => {
    if (!isRecord(page)) return page;
    const out: Record<string, unknown> = { ...page };
    if (out.navLabel === undefined && typeof out.nav_label === "string") {
      out.navLabel = out.nav_label;
      delete out.nav_label;
    }
    if (Array.isArray(out.sections)) out.sections = out.sections.map(sectionKindOf);
    return out;
  });
  return { ...raw, pages };
}

/**
 * What the tenant brings to the home page beyond the confirmed record. Today
 * one thing: whether a Growth or Command owner (active or past due) has owner
 * gallery pairs (issue #66). The caller works that out from the plan and the
 * pairs table (`ownerGalleryAvailable`, `src/app/_lib/owner-gallery/store.ts`);
 * this module only reads the answer, so Foundation and an owner with no pairs
 * pass nothing and get exactly what they got before.
 */
export interface HomeSectionOptions {
  readonly ownerGalleryPairs?: boolean;
}

/**
 * The pack's required home sections, split by whether the record can back
 * them: a section whose only source is a field the record does not carry
 * (gallery with no gallery, pricing with no price ranges) cannot be written
 * truthfully, so it waits for the owner (issue #225). One with no backing
 * field list (reviews, hero, process) is always required.
 *
 * The exception is a gallery the owner's own pairs fill (issue #66, the
 * read-only review of 2026-11-15): with `ownerGalleryPairs` the section is
 * `served`, not waiting. It is still not written, since the record holds no
 * job for copy to describe (INV-9); the serve path adds the band and draws the
 * pairs into it (`serveWithOwnerGalleryAt`). A record that does carry gallery
 * jobs writes the section as before.
 */
export function requiredHomeSections(
  pack: PackId,
  facts: BusinessFacts,
  options: HomeSectionOptions = {},
): { write: SectionKind[]; waiting: Array<{ kind: SectionKind; fields: readonly string[] }>; served: SectionKind[] } {
  const known = populatedFields(facts);
  const write: SectionKind[] = [];
  const waiting: Array<{ kind: SectionKind; fields: readonly string[] }> = [];
  const served: SectionKind[] = [];
  for (const kind of packOf(pack).required) {
    const backing = SECTION_FACTS[kind];
    const unbacked = backing !== undefined && backing.length > 0 && !backing.some((f) => known.has(f));
    if (unbacked && kind === "gallery" && options.ownerGalleryPairs === true) served.push(kind);
    else if (unbacked) waiting.push({ kind, fields: backing });
    else write.push(kind);
  }
  return { write, waiting, served };
}

/**
 * The lines PLAN's user turn gains when the tenant record fixes the pack: the
 * pack, the home sections it requires, the ones that wait for the owner's
 * data, and the service-page FAQ rule, so the plan meets the QA gate the first
 * time (issue #225). Sent only on the live path with a tenant vertical; the
 * fixture and handoff prompts never carry it.
 */
export function packLine(pack: PackId, facts?: BusinessFacts, options: HomeSectionOptions = {}): string {
  const lines = [`\n\nINDUSTRY PACK\nThis business's pack is fixed by its tenant record: ${pack}. Set "pack" to exactly "${pack}".`];
  if (facts) {
    const { write, waiting, served } = requiredHomeSections(pack, facts, options);
    lines.push(`HOME PAGE SECTIONS THIS PACK REQUIRES: ${write.join(", ")}. Put every one of them on the home page "/".`);
    if (waiting.length > 0) {
      lines.push(
        `LEFT OUT UNTIL THE OWNER ADDS THE DATA: ${waiting.map((w) => `${w.kind} (no ${w.fields.join(" or ")} on record)`).join(", ")}. Do not plan these sections; nothing may be invented for them.`,
      );
    }
    if (served.length > 0) {
      lines.push(`ADDED WHEN THE PAGE IS SERVED, FROM THE OWNER'S OWN PHOTO PAIRS: ${served.join(", ")}. Do not plan these sections; nothing is written for them.`);
    }
    lines.push('SERVICE PAGES: every page other than "/", "/about" and "/contact" includes an "faq" section.');
  }
  return lines.join("\n");
}
