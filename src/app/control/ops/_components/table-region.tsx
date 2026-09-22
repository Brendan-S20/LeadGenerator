import type { ReactNode } from "react";

/**
 * A dense table in a horizontally scrollable region, with its note outside
 * the scroll box.
 *
 * Two things this exists to get right, both found by looking at the rendered
 * page at 390px rather than at the code:
 *
 *   1. A `<caption>` inside a scrolling container takes the table's width,
 *      not the container's, so at phone width its text was clipped by the
 *      scroll box instead of wrapping. The note lives outside the box and is
 *      tied to it by `aria-labelledby`, which also gives the region its
 *      accessible name.
 *   2. A scrollable region that is not focusable cannot be scrolled by
 *      keyboard alone. `tabIndex={0}` on a named `role="region"` is the
 *      standard fix and is why these tables are reachable without a mouse.
 */
export function TableRegion({
  id,
  note,
  children,
}: {
  id: string;
  note: ReactNode;
  children: ReactNode;
}) {
  return (
    <>
      <p className="ops-note" id={`${id}-note`}>
        {note}
      </p>
      <div className="ops-scroll" role="region" aria-labelledby={`${id}-note`} tabIndex={0}>
        {children}
      </div>
    </>
  );
}
