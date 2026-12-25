import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { DIRECTORY_BRAND } from "@/app/_lib/directory/brand";
import { CITIES_HEADING, resultsHeading } from "@/app/_lib/directory/copy";
import { directoryHref } from "@/app/_lib/directory/host";
import { tradePath } from "@/app/_lib/directory/profile";
import { citiesFor, search } from "@/app/_lib/directory/search";
import { DIRECTORY_TRADES, directoryTrade } from "@/app/_lib/directory/trades";
import { DIRECTORY_LIVE } from "../../_components/launch-flags";
import { loadListed, onDirectoryHost } from "../_components/data";
import { directoryMetadata } from "../_components/meta";
import { DirectoryShell, Results, SearchForm } from "../_components/view";

/** `/pros/<trade>` (issue #125). 404 for an unknown trade or while `DIRECTORY_LIVE` is false. */
export const dynamic = "force-dynamic";

type Params = Promise<{ trade: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { trade } = await params;
  const t = directoryTrade(trade);
  if (!t) return { robots: { index: false, follow: false } };
  return directoryMetadata(tradePath(t.id), `${t.label} | ${DIRECTORY_BRAND}`, `${t.label} businesses listed on ${DIRECTORY_BRAND}.`);
}

export default async function DirectoryTradePage({ params }: { params: Params }) {
  if (!DIRECTORY_LIVE) notFound();
  const { trade } = await params;
  const t = directoryTrade(trade);
  if (!t) notFound();
  const listed = await loadListed();
  const profiles = search(listed, { trade: t.id, place: null });
  const cities = citiesFor(listed, t.id);
  const own = await onDirectoryHost();
  return (
    <DirectoryShell own={own}>
      <h1 className="np-h1">{resultsHeading(t.label, null)}</h1>
      <SearchForm own={own} trades={DIRECTORY_TRADES} trade={t.id} place="" />
      {cities.length > 0 ? (
        <>
          <h2 className="np-h2">{CITIES_HEADING}</h2>
          <ul className="dir-links">
            {cities.map((c) => (
              <li key={c.slug}>
                <a href={directoryHref(`${tradePath(t.id)}/${c.slug}`, own)}>{c.name}</a>
              </li>
            ))}
          </ul>
        </>
      ) : null}
      <Results own={own} profiles={profiles} />
    </DirectoryShell>
  );
}
