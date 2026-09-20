import { z } from "zod";
import { THEME_IDS } from "@/lib/design/themes";

/**
 * Structured output contracts for the generation pipeline.
 *
 * Models return zod-validated JSON, never free-form HTML. A parse failure is a
 * bug in the schema, not something to regex around. Most generated-quality
 * problems are schema problems: the model is filling a field we should not have
 * asked for, or we left room to invent where an enum belonged.
 */

export const SectionKind = z.enum([
  "hero",
  "services",
  "about",
  "proof",
  "faq",
  "service_area",
  "contact",
  "cta",
]);
export type SectionKind = z.infer<typeof SectionKind>;

/**
 * Every claim carries the business_facts field it came from. The QA gate
 * rejects any claim whose source field is absent from the confirmed record.
 * This is the mechanism behind INV-9.
 */
export const Claim = z.object({
  text: z.string().min(1),
  sourceField: z.string().min(1),
});
export type Claim = z.infer<typeof Claim>;

/** A titled item. Services, proof points, and FAQ entries are all this shape. */
export const Item = z.object({
  title: z.string().min(1).max(90),
  text: z.string().max(400).optional(),
});
export type Item = z.infer<typeof Item>;

export const Section = z.object({
  kind: SectionKind,
  /** Small uppercase label above the heading. Themes that use eyebrows render it. */
  eyebrow: z.string().max(24).optional(),
  heading: z.string().min(1).max(120),
  body: z.string().max(1200).optional(),
  claims: z.array(Claim).default([]),
  /** Structured entries. Preferred over bullets wherever an item has a title. */
  items: z.array(Item).max(6).default([]),
  /** Plain list, for things with no title of their own such as a place list. */
  bullets: z.array(z.string().max(200)).max(12).default([]),
  imageSlot: z.string().optional(),
  cta: z.object({ label: z.string().max(40), href: z.string() }).optional(),
});
export type Section = z.infer<typeof Section>;

export const SitePage = z.object({
  path: z.string().regex(/^\/[a-z0-9\-\/]*$/),
  title: z.string().min(1).max(70),
  metaDescription: z.string().min(50).max(160),
  sections: z.array(Section).min(1).max(8),
});
export type SitePage = z.infer<typeof SitePage>;

export const SitePlan = z.object({
  tone: z.enum(["plainspoken", "established", "premium", "technical"]),
  /**
   * The model's entire design authority: pick one theme. It does not choose
   * colors, type, or layout. See docs/05-design-system.md section 1.
   */
  theme: z.enum(THEME_IDS),
  pages: z
    .array(
      z.object({
        path: z.string(),
        title: z.string(),
        // Short label for the menu. The page title is written for a search
        // result and is far too long to sit in a nav bar.
        navLabel: z.string().min(1).max(20),
        purpose: z.string(),
        sections: z.array(SectionKind).min(1),
      }),
    )
    // One page is a legitimate answer. A business we know four facts about gets
    // a short honest site, and forcing a three page minimum is an instruction to
    // invent two pages of material. Found by the bare-listing fixture.
    .min(1)
    .max(8),
});
export type SitePlan = z.infer<typeof SitePlan>;

/** The confirmed record. The only legitimate input to generation. ADR-0003. */
export const BusinessFacts = z.object({
  tenantId: z.string().uuid(),
  legalName: z.string(),
  displayName: z.string(),
  phone: z.string().optional(),
  email: z.string().email().optional(),
  street: z.string().optional(),
  city: z.string().optional(),
  region: z.string().optional(),
  postalCode: z.string().optional(),
  serviceArea: z.array(z.string()).default([]),
  hours: z.record(z.string()).optional(),
  services: z.array(z.object({ name: z.string(), description: z.string().optional() })).default([]),
  description: z.string().optional(),
  differentiators: z.array(z.string()).default([]),
  yearFounded: z.number().int().optional(),
  licenses: z.array(z.object({ kind: z.string(), number: z.string().optional() })).default([]),
});
export type BusinessFacts = z.infer<typeof BusinessFacts>;
