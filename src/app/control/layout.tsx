import type { ReactNode } from "react";
import { PRODUCT_SURFACE_CSS } from "./_components/product-surface";

/**
 * Wraps every route under `/control` (the middleware rewrite target for the
 * control domain, `src/middleware.ts`) in the CustomerReady product surface:
 * one hand built palette and type scale, injected once here rather than
 * repeated in every page's own `<style>` tag. See
 * `src/app/control/_components/product-surface.ts` for the palette itself
 * and `docs/05-design-system.md` "10. The product surface" for why it is
 * not a tenant theme.
 *
 * The root layout (`src/app/layout.tsx`) still owns `<html>` and `<body>`;
 * this layout only adds the `.np` scope inside them, so a route outside
 * `/control` (the tenant renderer at `/site/*`) never inherits any of it.
 */
export default function ControlLayout({ children }: { children: ReactNode }) {
  return (
    <div className="np">
      <style>{PRODUCT_SURFACE_CSS}</style>
      {children}
    </div>
  );
}
