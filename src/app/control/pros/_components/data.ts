import { headers } from "next/headers";
import { isDirectoryHost } from "@/app/_lib/directory/host";
import { listedCandidates, listedCandidate } from "@/app/_lib/directory/listing";
import { directoryStore } from "@/app/_lib/directory/wiring";

/** Issue #125: the routes' reads. Every request reads fresh; nothing is cached. */
export const loadListed = () => listedCandidates({ store: directoryStore() });
export const loadListedOne = (slug: string) => listedCandidate(slug, { store: directoryStore() });

/** Whether this request arrived on the directory's own domain, where links carry no `/pros`. */
export async function onDirectoryHost(): Promise<boolean> {
  const host = ((await headers()).get("host") ?? "").split(":")[0]?.toLowerCase() ?? "";
  return isDirectoryHost(host);
}
