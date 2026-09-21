"use client";

/**
 * Live business-name suggestions.
 *
 * This is a Client Component because live suggestions need a debounced call
 * on every keystroke and a list held in memory that re-renders as the visitor
 * types; a Server Component cannot do either. The result list lives only in
 * this component's React state, for the life of this page. It is never
 * written to `localStorage`, `sessionStorage`, a cookie, or any other store,
 * and it disappears the moment this page is left, which is the same
 * "request-scoped, dies with the request" rule INV-21 applies to the server
 * side of this same lookup.
 */

import { useEffect, useRef, useState, useTransition } from "react";
import { PLACE_ID_INPUT } from "@/app/_lib/confirm/fields";
import { searchPlacesAction, selectPlaceAction } from "./actions";

type Suggestion = { placeId: string; label: string };

const DEBOUNCE_MS = 250;
const MIN_QUERY_LENGTH = 2;

export function NameSearch() {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Suggestion[]>([]);
  const [pending, startTransition] = useTransition();
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (timer.current) clearTimeout(timer.current);
    const trimmed = query.trim();
    if (trimmed.length < MIN_QUERY_LENGTH) {
      setResults([]);
      return;
    }
    timer.current = setTimeout(() => {
      startTransition(() => {
        searchPlacesAction(trimmed).then(setResults).catch(() => setResults([]));
      });
    }, DEBOUNCE_MS);
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, [query]);

  return (
    <div className="name-search">
      <label htmlFor="business-name">Business name</label>
      <input
        id="business-name"
        type="text"
        autoComplete="off"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="Start typing your business name"
      />
      {pending && (
        <p className="hint" aria-live="polite">
          Searching...
        </p>
      )}
      {results.length > 0 && (
        <ul className="suggestions" aria-label="Matching businesses">
          {results.map((r) => (
            <li key={r.placeId}>
              <form action={selectPlaceAction}>
                <input type="hidden" name={PLACE_ID_INPUT} value={r.placeId} />
                <button type="submit">{r.label}</button>
              </form>
            </li>
          ))}
        </ul>
      )}
      <form action={selectPlaceAction} className="skip-form">
        <input type="hidden" name={PLACE_ID_INPUT} value="" />
        <button type="submit" className="skip">
          I do not see my business, I will enter everything myself
        </button>
      </form>
    </div>
  );
}
