import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { DIRECTORY_BASE_PATH, DIRECTORY_BRAND } from "@/app/_lib/directory/brand";
import { BROWSE_TRADES_HEADING, SEARCH_HEADING, SEARCH_LEAD, resultsHeading } from "@/app/_lib/directory/copy";
import { directoryHref } from "@/app/_lib/directory/host";
import { tradePath } from "@/app/_lib/directory/profile";
import { cityName, parseQuery, search } from "@/app/_lib/directory/search";
import { DIRECTORY_TRADES, directoryTrade } from "@/app/_lib/directory/trades";
import { DIRECTORY_LIVE } from "../_components/launch-flags";
import { loadListed, onDirectoryHost } from "./_components/data";
import { directoryMetadata } from "./_components/meta";
import { DirectoryShell, Results, SearchForm } from "./_components/view";

/**
 * `/pros`, the directory's search (issue #125, ADR-0048). 404 until
 * `DIRECTORY_LIVE`; noindex until `DIRECTORY_INDEXABLE` too. Lists only
 * opted-in tenants with an active plan and a public site.
 */
export const dynamic = "force-dynamic";

export const metadata: Metadata = directoryMetadata(DIRECTORY_BASE_PATH, `${DIRECTORY_BRAND} | CustomerReady`, SEARCH_LEAD);

export default async function DirectorySearchPage({ searchParams }: { searchParams: Promise<{ trade?: string; place?: string }> }) {
  if (!DIRECTORY_LIVE) notFound();
  const raw = await searchParams;
  const query = parseQuery(raw);
  const searched = query.trade !== null || query.place !== null;
  const listed = searched ? await loadListed() : [];
  const profiles = searched ? search(listed, query) : [];
  const placeName = query.place ? (/^\d{5}$/.test(query.place) ? query.place : (cityName(listed, query.place) ?? query.place)) : null;
  const own = await onDirectoryHost();
  return (
    <DirectoryShell own={own}>
      <h1 className="np-h1">{SEARCH_HEADING}</h1>
      <p className="np-lead">{SEARCH_LEAD}</p>
      <SearchForm own={own} trades={DIRECTORY_TRADES} trade={query.trade} place={typeof raw.place === "string" ? raw.place.slice(0, 80) : ""} />
      {searched ? (
        <>
          <h2 className="np-h2">{resultsHeading(query.trade ? (directoryTrade(query.trade)?.label ?? null) : null, placeName)}</h2>
          <Results own={own} profiles={profiles} />
        </>
      ) : (
        <>
          <h2 className="np-h2">{BROWSE_TRADES_HEADING}</h2>
          <ul className="dir-links">
            {DIRECTORY_TRADES.map((t) => (
              <li key={t.id}>
                <a href={directoryHref(tradePath(t.id), own)}>{t.label}</a>
              </li>
            ))}
          </ul>
        </>
      )}
    </DirectoryShell>
  );
}
