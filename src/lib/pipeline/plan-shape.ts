import { z } from "zod";
import { SectionKind, SitePlan } from "@/lib/schemas/site";
import type { PackId } from "@/lib/industry/packs";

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

/** The line PLAN's user turn gains when the tenant record fixes the pack. */
export function packLine(pack: PackId): string {
  return `\n\nINDUSTRY PACK\nThis business's pack is fixed by its tenant record: ${pack}. Set "pack" to exactly "${pack}".`;
}
