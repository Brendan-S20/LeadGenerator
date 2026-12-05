"use client";

import type { FocusEvent, KeyboardEvent, MouseEvent, ReactNode, SyntheticEvent } from "react";

/**
 * The header's phone menu: a native `<details>`, so it opens and closes with
 * no JavaScript. Issue #380: on `/`, Pricing and Questions are same-page jumps,
 * so the page scrolled but the open menu stayed over the section it jumped to.
 * A tap on any link in the menu now closes it first. Issue #443: with a
 * keyboard, Escape did not close it, and tabbing out left the panel over the
 * page, hiding the controls that took focus under it. Escape now closes it and
 * returns focus to Menu, and focus moving to anything outside it closes it.
 * Issue #445: a tap on plain page text moves no focus, so the panel stayed
 * open and followed the page as it scrolled. While it is open, a press
 * anywhere outside it now closes it.
 * The server HTML is the same `<details>`; without JavaScript the menu works
 * as before.
 */
export function PhoneMenu({ children }: { children: ReactNode }) {
  function closeOnLinkTap(event: MouseEvent<HTMLDetailsElement>) {
    if ((event.target as Element).closest("a")) event.currentTarget.open = false;
  }
  function closeOnEscape(event: KeyboardEvent<HTMLDetailsElement>) {
    const details = event.currentTarget;
    if (event.key !== "Escape" || !details.open) return;
    details.open = false;
    details.querySelector("summary")?.focus();
  }
  function closeOnFocusOut(event: FocusEvent<HTMLDetailsElement>) {
    // Only when focus lands on something else on the page: a null target (the
    // window lost focus, or a tap on the panel's padding) leaves it alone.
    const next = event.relatedTarget as Node | null;
    if (next && !event.currentTarget.contains(next)) event.currentTarget.open = false;
  }
  function closeOnOutsidePress(event: SyntheticEvent<HTMLDetailsElement>) {
    // Listen only while open: the listener goes on when it opens and comes off
    // at the next toggle, which is the close however it happens.
    const details = event.currentTarget;
    if (!details.open) return;
    const doc = details.ownerDocument;
    const onPress = (press: Event) => {
      if (!details.contains(press.target as Node)) details.open = false;
    };
    doc.addEventListener("pointerdown", onPress);
    details.addEventListener("toggle", () => doc.removeEventListener("pointerdown", onPress), { once: true });
  }
  return (
    <details
      className="np-menu"
      onClick={closeOnLinkTap}
      onKeyDown={closeOnEscape}
      onBlur={closeOnFocusOut}
      onToggle={closeOnOutsidePress}
    >
      <summary>Menu</summary>
      {children}
    </details>
  );
}
