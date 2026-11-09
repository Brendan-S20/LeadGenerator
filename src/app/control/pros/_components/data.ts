import { listedCandidates, listedCandidate } from "@/app/_lib/directory/listing";
import { directoryStore } from "@/app/_lib/directory/wiring";

/** Issue #125: the routes' reads. Every request reads fresh; nothing is cached. */
export const loadListed = () => listedCandidates({ store: directoryStore() });
export const loadListedOne = (slug: string) => listedCandidate(slug, { store: directoryStore() });
