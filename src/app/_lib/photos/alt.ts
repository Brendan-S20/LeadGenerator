import type { PhotoSlot, SlotKind } from "@/lib/photos/slots";

/**
 * Alt text for an owner photo: a per-slot template plus the display name
 * (ADR-0019 decision 5), never a model describing the photo (INV-9). It names
 * what the slot asked for, which review confirms before anything renders.
 */

const PHRASE: Readonly<Record<SlotKind, string>> = {
  hero: "at work",
  job_before: "job before the work began",
  job_after: "job after the work was done",
  crew: "crew on a job",
  person: "team member",
  interior: "inside the premises",
  exterior: "outside the premises",
  product: "work",
};

export function ownerAltText(business: string, slot: PhotoSlot): string {
  const phrase = slot.id === "owner" ? "owner" : PHRASE[slot.kind];
  return `${business.trim() || "Business"} ${phrase}`;
}
