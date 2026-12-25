import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { DIRECTORY_BRAND } from "@/app/_lib/directory/brand";
import { resultsHeading } from "@/app/_lib/directory/copy";
import { tradePath } from "@/app/_lib/directory/profile";
import { cityName, search } from "@/app/_lib/directory/search";
import { CITY_SLUG, DIRECTORY_TRADES, directoryTrade } from "@/app/_lib/directory/trades";
import { DIRECTORY_LIVE } from "../../../_components/launch-flags";
import { loadListed, onDirectoryHost } from "../../_components/data";
import { directoryMetadata } from "../../_components/meta";
import { DirectoryShell, Results, SearchForm } from "../../_components/view";

/**
 * `/pros/<trade>/<city>` (issue #125). 404 for an unknown trade, a malformed
 * city, a city no listed business names, or while `DIRECTORY_LIVE` is false.
 * So the route never serves an empty page for a made-up place.
 */
export const dynamic = "force-dynamic";

type Params = Promise<{ trade: string; city: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { trade, city } = await params;
  const t = directoryTrade(trade);
  if (!t || !CITY_SLUG.test(city)) return { robots: { index: false, follow: false } };
  return directoryMetadata(`${tradePath(t.id)}/${city}`, `${t.label} | ${DIRECTORY_BRAND}`, `${t.label} businesses listed on ${DIRECTORY_BRAND}.`);
}

export default async function DirectoryTradeCityPage({ params }: { params: Params }) {
  if (!DIRECTORY_LIVE) notFound();
  const { trade, city } = await params;
  const t = directoryTrade(trade);
  if (!t || !CITY_SLUG.test(city)) notFound();
  const listed = await loadListed();
  const name = cityName(listed, city);
  if (name === null) notFound();
  const profiles = search(listed, { trade: t.id, place: city });
  const own = await onDirectoryHost();
  return (
    <DirectoryShell own={own}>
      <h1 className="np-h1">{resultsHeading(t.label, name)}</h1>
      <SearchForm own={own} trades={DIRECTORY_TRADES} trade={t.id} place={name} />
      <Results own={own} profiles={profiles} />
    </DirectoryShell>
  );
}
