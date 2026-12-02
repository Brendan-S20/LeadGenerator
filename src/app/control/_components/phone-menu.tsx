"use client";

import type { MouseEvent, ReactNode } from "react";

/**
 * The header's phone menu: a native `<details>`, so it opens and closes with
 * no JavaScript. Issue #380: on `/`, Pricing and Questions are same-page jumps,
 * so the page scrolled but the open menu stayed over the section it jumped to.
 * A tap on any link in the menu now closes it first. The server HTML is the
 * same `<details>`; without JavaScript the menu works as before.
 */
export function PhoneMenu({ children }: { children: ReactNode }) {
  function closeOnLinkTap(event: MouseEvent<HTMLDetailsElement>) {
    if ((event.target as Element).closest("a")) event.currentTarget.open = false;
  }
  return (
    <details className="np-menu" onClick={closeOnLinkTap}>
      <summary>Menu</summary>
      {children}
    </details>
  );
}
