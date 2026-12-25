import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { DIRECTORY_BRAND } from "@/app/_lib/directory/brand";
import { buildProfile, profileJsonLd, profilePath } from "@/app/_lib/directory/profile";
import { DIRECTORY_LIVE } from "../../../_components/launch-flags";
import { loadListedOne, onDirectoryHost } from "../../_components/data";
import { directoryMetadata } from "../../_components/meta";
import { DirectoryShell, ProfileView } from "../../_components/view";

/**
 * `/pros/b/<slug>`, a business profile (issue #125, ADR-0048). 404 while
 * `DIRECTORY_LIVE` is false, and for any tenant that is not listed right now:
 * withdrawn, plan not active (past_due, canceled, none), site not public, or
 * no confirmed facts. Self-canonical, and links out to the tenant's site.
 */
export const dynamic = "force-dynamic";

const SLUG = /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/;

type Params = Promise<{ slug: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { slug } = await params;
  if (!DIRECTORY_LIVE || !SLUG.test(slug)) return { robots: { index: false, follow: false } };
  const candidate = await loadListedOne(slug);
  const profile = candidate ? buildProfile(candidate) : null;
  if (!profile) return { robots: { index: false, follow: false } };
  return directoryMetadata(
    profilePath(slug),
    `${profile.name} | ${DIRECTORY_BRAND}`,
    `${profile.name}, ${profile.trade.label}${profile.place ? ` in ${profile.place}` : ""}.`,
  );
}

export default async function DirectoryProfilePage({ params }: { params: Params }) {
  if (!DIRECTORY_LIVE) notFound();
  const { slug } = await params;
  if (!SLUG.test(slug)) notFound();
  const candidate = await loadListedOne(slug);
  const profile = candidate ? buildProfile(candidate) : null;
  if (!candidate || !profile) notFound();
  const own = await onDirectoryHost();
  return (
    <DirectoryShell own={own}>
      <ProfileView profile={profile} jsonLd={profileJsonLd(profile, candidate)} />
    </DirectoryShell>
  );
}
