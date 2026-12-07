import type { TownEvidence } from "@/lib/schemas/site";

/** Made-up per-town evidence for tests and screenshots. Not about any real business or customer. */
export function townEntry(town: string, patch: Partial<TownEvidence> = {}): TownEvidence {
  const entries: Record<string, Omit<TownEvidence, "town">> = {
    "Grosse Pointe": {
      job: "We took the old roof off a brick house. Then we rebuilt the seals around both chimneys.",
      detail: "Many homes here mix slate and shingle. We check where the two meet before we quote.",
      review: { author: "Dana K.", body: "They showed up when they said they would and the yard was clean when they left.", rating: 5 },
    },
    "Harper Woods": {
      job: "Water got in above a back bedroom. We put on a new roof and new gutters on this ranch.",
      detail: "Many ranch homes here have low attic vents. We look at them on every visit.",
      review: { author: "Luis M.", body: "Pete walked me through the photos and only did the work the roof needed.", rating: 5 },
    },
  };
  const base = entries[town] ?? entries["Grosse Pointe"]!;
  return { town, ...base, ...patch };
}
