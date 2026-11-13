import { readServedSite, loadProspect } from "@/app/_lib/sites/store";
import { defaultEligibilityDeps, leadFormState, type LeadSurface, type LeadFormState } from "@/app/_lib/leads/eligibility";
import { issueLeadToken } from "@/app/_lib/leads/token";
import { CUSTOM_ORDER_PAGE_PATH } from "@/lib/schemas/custom-order";
import type { CustomOrderFileStore } from "@/lib/providers/db/custom-order-files";
import { customOrderEligibilityDeps } from "./custom-order-handler";
import { CUSTOM_ORDER_PACK, customOrderPage, customOrdersOn, withCustomOrderNavLink } from "./custom-order";
import { appCustomOrderFileStore } from "./custom-order-wiring";
import { shopEnabled } from "./flag";
import { shopDocument } from "./storefront";

/**
 * Issue #178: `/shop/custom-order` on an apparel_print site, built per request
 * inside the site's own chrome, like the shop's pages (ADR-0054).
 *
 *   - Not a custom order request at all (the route carries on to its 404)
 *     unless SHOP_ENABLED is exactly `true` and the served site's pack is
 *     apparel_print.
 *   - The form is drawn inert (no action, fieldset disabled, the quote form's
 *     own "not taking requests" line and the phone) unless custom orders are
 *     on (SHOP_ENABLED and CUSTOM_ORDER_INTAKE_APPROVED), the artwork store is
 *     wired, and ADR-0028's conditions make the form live for this request.
 *     Only then does the page carry this response's time-trap token and get
 *     `form-action 'self'`.
 *
 * Today that is never: CUSTOM_ORDER_INTAKE_APPROVED is false, SHOP_ENABLED is
 * unset, and every tenant request is a preview.
 */

export interface CustomOrderServeDeps {
  readonly shopOn: boolean;
  readonly intakeOn: boolean;
  pack(slug: string): Promise<string | null>;
  business(slug: string): Promise<{ name: string; phone: string | null } | null>;
  state(slug: string, surface: LeadSurface): Promise<LeadFormState>;
  files(): CustomOrderFileStore | null;
  now(): Date;
}

export function defaultCustomOrderServeDeps(): CustomOrderServeDeps {
  return {
    shopOn: shopEnabled(),
    intakeOn: customOrdersOn(),
    pack: async (slug) => (await readServedSite(slug))?.inputs?.plan.pack ?? null,
    business: async (slug) => {
      const record = await loadProspect(slug);
      return record ? { name: record.facts.displayName, phone: record.facts.phone ?? null } : null;
    },
    state: (slug, surface) => leadFormState(slug, customOrderEligibilityDeps(defaultEligibilityDeps(surface))),
    files: () => appCustomOrderFileStore(),
    now: () => new Date(),
  };
}

let override: CustomOrderServeDeps | undefined;

/** Test hook. `undefined` restores the real deps. */
export function setCustomOrderServeDepsForTests(deps: CustomOrderServeDeps | undefined): void {
  override = deps;
}

export const customOrderServeDeps = (): CustomOrderServeDeps => override ?? defaultCustomOrderServeDeps();

/** True when this tenant's site shows the custom order page: the shop is on and the pack is apparel_print. */
export async function customOrdersShown(slug: string, deps: CustomOrderServeDeps = customOrderServeDeps()): Promise<boolean> {
  if (!deps.shopOn) return false;
  try {
    return (await deps.pack(slug)) === CUSTOM_ORDER_PACK;
  } catch {
    return false;
  }
}

export type CustomOrderServe = { readonly kind: "page"; readonly html: string; readonly live: boolean } | { readonly kind: "error" };

/** The custom order page for this request, or null when the path is not it or the page does not serve for this tenant. */
export async function serveCustomOrderPage(
  slug: string,
  path: string,
  home: string,
  surface: LeadSurface,
  deps: CustomOrderServeDeps = customOrderServeDeps(),
): Promise<CustomOrderServe | null> {
  if (path !== CUSTOM_ORDER_PAGE_PATH) return null;
  if (!(await customOrdersShown(slug, deps))) return null;
  let business: { name: string; phone: string | null } | null;
  let token: string | null = null;
  try {
    business = await deps.business(slug);
    if (business === null) return null;
    if (deps.intakeOn && deps.files() !== null) {
      const state = await deps.state(slug, surface);
      if (state.live && state.pack === CUSTOM_ORDER_PACK) token = issueLeadToken(slug, state.secret, deps.now());
    }
  } catch {
    return { kind: "error" };
  }
  const page = customOrderPage({ business: business.name, phone: business.phone, token });
  const html = shopDocument(home, page);
  if (html === null) return null;
  return { kind: "page", html: withCustomOrderNavLink(html, true), live: page.form };
}

/** A page with the "Custom orders" menu link when this tenant shows the custom order page; unchanged otherwise. */
export async function serveWithCustomOrderLink(html: string, slug: string, deps: CustomOrderServeDeps = customOrderServeDeps()): Promise<string> {
  return (await customOrdersShown(slug, deps)) ? withCustomOrderNavLink(html, false) : html;
}
