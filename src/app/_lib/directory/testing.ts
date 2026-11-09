import { memoryDirectory, type DirectoryFacts } from "@/lib/providers/db/directory";

/** Issue #125 test fixtures: made-up businesses, never a real tenant. */
export function factsFor(name: string, over: Partial<DirectoryFacts> = {}): DirectoryFacts {
  return {
    displayName: name,
    phone: "(734) 555-0142",
    city: "Ann Arbor",
    region: "MI",
    postalCode: "48104",
    serviceArea: ["Ann Arbor", "Ypsilanti", "Saline"],
    hours: { monday: "8 AM to 5 PM", tuesday: "8 AM to 5 PM" },
    services: [{ name: "Roof replacement", description: "Tear off and replace asphalt shingle roofs." }],
    licenses: [{ kind: "Michigan residential builder license", number: "2101234567" }],
    yearFounded: 2004,
    ...over,
  };
}

export const T0 = new Date("2026-11-09T12:00:00Z");

/** A store with `slugs` opted in as roofing, active plans, and facts. */
export async function seededStore(slugs: Record<string, DirectoryFacts>, trade = "roofing") {
  const subscription: Record<string, string | null> = {};
  for (const slug of Object.keys(slugs)) subscription[slug] = "active";
  const store = memoryDirectory({ facts: slugs, subscription });
  for (const slug of Object.keys(slugs)) await store.optIn(slug, { trade, statement: "I agree.", by: "owner:x", at: T0, publicNow: true });
  return store;
}

export const allPublic = async () => true;
