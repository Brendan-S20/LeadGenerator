/**
 * Issue #181: the pricing surfaces as standalone pages, for the viewport spec
 * (`plan-extras.viewport.browser.test.ts`) and the screenshot script
 * (`scripts/screenshot-shop-addon.tsx`). The landing band (cards and the
 * compare table) in its 1080px column and the /account picker in its 680px
 * column, on the product palette, with the extras as given. Test and proof
 * code only: no route imports this.
 */

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { PRODUCT_SURFACE_CSS } from "@/app/control/_components/product-surface";
import { PricingCompare } from "@/app/control/_components/pricing-compare";
import { TierLadder } from "@/app/control/_components/tier-ladder";
import type { PlanExtras } from "./plan-extras";

export type PricingPageKind = "landing" | "account";

const noop = async () => undefined;

export function pricingPageHtml(kind: PricingPageKind, extras: PlanExtras): string {
  const body =
    kind === "landing"
      ? renderToStaticMarkup(createElement(TierLadder, { anchorTo: "/start", compact: true, extras })) + renderToStaticMarkup(createElement(PricingCompare, { extras }))
      : renderToStaticMarkup(createElement(TierLadder, { onAction: noop, sale: "every_tier", shopAddon: extras.shop, extras }));
  const width = kind === "landing" ? 1080 : 680;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Pricing ${kind}</title><style>${PRODUCT_SURFACE_CSS}</style></head><body class="np"><main style="max-width:${width}px;margin:0 auto;padding:32px 16px">${body}</main></body></html>`;
}
