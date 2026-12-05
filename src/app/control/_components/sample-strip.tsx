"use client";

import type { FocusEvent, ReactNode } from "react";

/**
 * The home page's sample strip (band 4): a CSS scroll-snap row whose next
 * card always peeks in from the edge. Issue #435: Chrome scrolls a fully
 * hidden element into view when it takes focus, but leaves one that is
 * already partly visible where it is, so a keyboard user who tabbed to the
 * peeking card got a focused card almost entirely off screen. When a key puts
 * focus on a card, it now scrolls fully into the row (and the row's snap
 * lines it up). Mouse and touch focus are left alone, so a click never moves
 * the card under the pointer. The server HTML is the same `<ul>`; without
 * JavaScript the strip works as before.
 */
export function SampleStrip({ children }: { children: ReactNode }) {
  function revealKeyboardFocus(event: FocusEvent<HTMLUListElement>) {
    const target = event.target as Element;
    if (!target.matches(":focus-visible")) return;
    target.closest("li")?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }
  return (
    <ul className="smp-row" onFocus={revealKeyboardFocus}>
      {children}
    </ul>
  );
}
