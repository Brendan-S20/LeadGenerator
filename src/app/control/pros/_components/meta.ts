import type { Metadata } from "next";
import { canonicalUrl } from "@/app/_lib/page-meta";
import { DIRECTORY_INDEXABLE, DIRECTORY_LIVE } from "../../_components/launch-flags";

/**
 * Issue #125: every directory page is `noindex, nofollow` until both
 * `DIRECTORY_LIVE` and `DIRECTORY_INDEXABLE` are on, and self-canonical
 * always (Brendan, 2026-11-09).
 */
export function directoryIndexable(flags = { live: DIRECTORY_LIVE, indexable: DIRECTORY_INDEXABLE }): boolean {
  return flags.live && flags.indexable;
}

export function directoryMetadata(
  path: string,
  title: string,
  description: string,
  flags = { live: DIRECTORY_LIVE, indexable: DIRECTORY_INDEXABLE },
): Metadata {
  const index = directoryIndexable(flags);
  return {
    title,
    description,
    alternates: { canonical: canonicalUrl(path) },
    robots: index ? { index: true, follow: true } : { index: false, follow: false },
  };
}
