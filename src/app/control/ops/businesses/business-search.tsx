"use client";

// Why this is a client component (issue #170): the Businesses list needs a
// search box, and INV-28 clause 5 allows no form under /ops except its named
// write routes, so a GET search form is out. This box filters the cards the
// server already rendered, in place, and sends nothing anywhere. With
// JavaScript off the box does nothing and the whole list stays visible.

import { useState } from "react";

export function BusinessSearch({ listId, total }: { listId: string; total: number }) {
  const [shown, setShown] = useState<number | null>(null);
  const onInput = (value: string) => {
    const needle = value.trim().toLowerCase();
    const items = document.querySelectorAll<HTMLElement>(`#${listId} [data-search]`);
    let count = 0;
    items.forEach((item) => {
      const hit = needle === "" || (item.dataset.search ?? "").includes(needle);
      item.hidden = !hit;
      if (hit) count += 1;
    });
    setShown(needle === "" ? null : count);
  };
  return (
    <div className="bz-search">
      <label htmlFor={`${listId}-q`}>Search by business name or city</label>
      <input id={`${listId}-q`} type="search" autoComplete="off" spellCheck={false} onChange={(e) => onInput(e.currentTarget.value)} />
      <span className="ops-note" role="status" aria-live="polite" style={{ margin: 0 }}>
        {shown === null ? "" : `${shown} of ${total} shown`}
      </span>
    </div>
  );
}
