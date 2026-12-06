import type { PackId } from "@/lib/industry/packs";

/**
 * Photo slots. docs/09-imagery.md.
 *
 * Imagery is the largest remaining gap between what this generates and what an
 * agency delivers, and the fix is not a better stock library. The roofer we are
 * building for has two hundred job photos on the phone in their pocket. The
 * product's job is to ask for the right eight of them, in their words, in under
 * two minutes, on that phone.
 *
 * NN/g names generic filler imagery as actively trust-destroying, so a slot that
 * cannot be filled renders as a designed panel rather than a stock substitute.
 * The ask is what makes that temporary.
 */

export type SlotKind =
  | "hero"
  | "job_before"
  | "job_after"
  | "crew"
  | "person"
  | "interior"
  | "exterior"
  | "product";

export interface PhotoSlot {
  id: string;
  kind: SlotKind;
  /** What we ask for, in the owner's words. Never "hero image asset". */
  ask: string;
  /** One line of coaching. This is the difference between a usable photo and a thumb over the lens. */
  coach: string;
  required: boolean;
  /** Slots that pair, so a before is always asked for with its after. */
  pairsWith?: string;
}

const OWNER: PhotoSlot = {
  id: "owner",
  kind: "person",
  ask: "A photo of you",
  coach: "Outside, daylight, no sunglasses. Your face on the site beats any badge on it.",
  required: true,
};

export const SLOTS: Record<PackId, PhotoSlot[]> = {
  trades_replacement: [
    { id: "job1_before", kind: "job_before", ask: "A job before you started", coach: "Stand back far enough to get the whole roof or wall in frame.", required: true, pairsWith: "job1_after" },
    { id: "job1_after", kind: "job_after", ask: "That same job, finished", coach: "Same spot, same angle as the before. The match is what makes it convincing.", required: true, pairsWith: "job1_before" },
    { id: "job2_before", kind: "job_before", ask: "A second job, before", coach: "Pick one in a different town if you can.", required: true, pairsWith: "job2_after" },
    { id: "job2_after", kind: "job_after", ask: "That second job, finished", coach: "Same spot, same angle as its before shot.", required: true, pairsWith: "job2_before" },
    { id: "job3_before", kind: "job_before", ask: "A third job, before", coach: "Optional, but three pairs reads as a record rather than a sample.", required: false, pairsWith: "job3_after" },
    { id: "job3_after", kind: "job_after", ask: "That third job, finished", coach: "Same spot, same angle as its before shot.", required: false, pairsWith: "job3_before" },
    { id: "crew", kind: "crew", ask: "Your crew on a job", coach: "People working, not lined up posing. A truck in the shot helps.", required: true },
    OWNER,
  ],

  trades_emergency: [
    { id: "truck", kind: "hero", ask: "Your truck, with the name on it", coach: "Parked in a driveway beats parked in a lot.", required: true },
    { id: "crew", kind: "crew", ask: "Someone working", coach: "Mid-job, real clothes, real mess. This is the photo that says you turn up.", required: true },
    OWNER,
    { id: "job1_before", kind: "job_before", ask: "A repair before you fixed it", coach: "The leak, the dead unit, the water on the floor. Get the problem itself in frame, with light on it.", required: false, pairsWith: "job1_after" },
    { id: "job1_after", kind: "job_after", ask: "That same repair, done", coach: "Same spot, same angle as the before. The match is what makes it convincing.", required: false, pairsWith: "job1_before" },
  ],

  auto_marine: [
    { id: "bays", kind: "interior", ask: "A wide shot of your bays", coach: "Tidy, lights on, doors open. Clean bays read as competence and almost nobody shows them.", required: true },
    { id: "tech1", kind: "person", ask: "A technician, named", coach: "At the bench or under a hood. We will put their name and certifications next to it.", required: true },
    { id: "tech2", kind: "person", ask: "A second technician", coach: "Two faces beats one. It says you are a shop, not one person with a phone.", required: false },
    { id: "exterior", kind: "exterior", ask: "The front of the shop with your sign", coach: "This is how people know they found the right place.", required: true },
    { id: "inspection", kind: "product", ask: "A photo from a real inspection", coach: "The kind you text a customer. Showing one of these beats describing the process.", required: false },
    OWNER,
    { id: "job1_before", kind: "job_before", ask: "A vehicle or boat before the work", coach: "The dent, the worn part or the hull, in daylight. Customer's permission first, and no plate or hull number readable.", required: false, pairsWith: "job1_after" },
    { id: "job1_after", kind: "job_after", ask: "That same vehicle or boat, finished", coach: "Same spot, same angle as the before. The match is what makes it convincing.", required: false, pairsWith: "job1_before" },
  ],

  showroom_retail: [
    { id: "showroom1", kind: "interior", ask: "A wide shot of the showroom", coach: "Stand in a corner, shoot across the room, lights on. This photo is most of the pitch.", required: true },
    { id: "showroom2", kind: "interior", ask: "A second angle of the showroom", coach: "A different part of the floor, or a display people stop at.", required: true },
    { id: "exterior", kind: "exterior", ask: "The outside with your sign and the door", coach: "People use this to find you from the parking lot.", required: true },
    { id: "installed1", kind: "product", ask: "Something you sold, installed in a local home", coach: "Customer's permission first. Say which town it is in.", required: false },
    OWNER,
    { id: "job1_before", kind: "job_before", ask: "A customer's room before you installed something", coach: "Customer's permission first. Shoot from the doorway so the whole room is in frame.", required: false, pairsWith: "job1_after" },
    { id: "job1_after", kind: "job_after", ask: "That same room, with it installed", coach: "Same doorway, same angle as the before. Say which town it is in.", required: false, pairsWith: "job1_before" },
  ],

  professional_b2b: [
    { id: "person1", kind: "person", ask: "A photo of each person who meets clients", coach: "Plain background, daylight, no stock. The individual is the product here.", required: true },
    { id: "office", kind: "interior", ask: "Where you meet people", coach: "The room a client actually sits in.", required: true },
    { id: "exterior", kind: "exterior", ask: "The building entrance", coach: "Helps somebody nervous find the door.", required: false },
    { id: "job1_before", kind: "job_before", ask: "Something you worked on, before", coach: "A client's office before a fit-out, a cluttered records room, a page before your edit. Client's written permission first, and no names, numbers or case details readable.", required: false, pairsWith: "job1_after" },
    { id: "job1_after", kind: "job_after", ask: "That same thing, after your work", coach: "Same spot, same angle as the before. The match is what makes it convincing.", required: false, pairsWith: "job1_before" },
  ],

  medical_dental: [
    { id: "doctor", kind: "person", ask: "A photo of the doctor", coach: "Plain background, daylight. This is the comfort decision and stock is worse than nothing.", required: true },
    { id: "team", kind: "crew", ask: "The team", coach: "Front desk and assistants too. They are who the patient actually meets.", required: true },
    { id: "reception", kind: "interior", ask: "The reception area", coach: "Empty, lights on, tidy. No patients in frame.", required: true },
    { id: "room", kind: "interior", ask: "A treatment room", coach: "Clean, nothing personal on the counters, no charts or screens visible.", required: true },
    { id: "exterior", kind: "exterior", ask: "The outside with your sign", coach: "Parking and the door, if you can get both.", required: false },
    { id: "job1_before", kind: "job_before", ask: "A room in your office before an update", coach: "A treatment room or the reception area before a remodel or new equipment. Empty, lights on. No patients, charts or screens in frame.", required: false, pairsWith: "job1_after" },
    { id: "job1_after", kind: "job_after", ask: "That same room, after the update", coach: "Same angle and light as the before. No patients, charts or screens in frame. The match is what makes it convincing.", required: false, pairsWith: "job1_before" },
  ],

  apparel_print: [
    { id: "work1", kind: "product", ask: "Something you printed or stitched, laid flat", coach: "Daylight, a plain table or floor, the whole garment in frame.", required: true },
    { id: "work2", kind: "product", ask: "A second piece, ideally a different garment", coach: "A hoodie, a hat, a jersey. Variety shows what you can do.", required: true },
    { id: "press", kind: "interior", ask: "The press or the machine running", coach: "Mid-job, lights on. This is the proof the work happens here.", required: false },
    { id: "exterior", kind: "exterior", ask: "The outside with your sign and the door", coach: "For people picking up an order.", required: false },
    OWNER,
    { id: "job1_before", kind: "job_before", ask: "A blank garment before you printed or stitched it", coach: "Laid flat on a plain table in daylight, the whole garment in frame.", required: false, pairsWith: "job1_after" },
    { id: "job1_after", kind: "job_after", ask: "That same garment, finished", coach: "Same table, same angle as the before. The match is what makes it convincing.", required: false, pairsWith: "job1_before" },
  ],
};

export function slotsFor(packId: PackId): PhotoSlot[] {
  return SLOTS[packId];
}

export interface Readiness {
  required: number;
  filled: number;
  /** Required slots still empty, in the order we should ask for them. */
  missing: PhotoSlot[];
  /** A before with no after, or the reverse. Half a pair is not proof. */
  brokenPairs: Array<[string, string]>;
  complete: boolean;
}

export function readiness(packId: PackId, supplied: Set<string>): Readiness {
  const slots = slotsFor(packId);
  const required = slots.filter((s) => s.required);
  const missing = required.filter((s) => !supplied.has(s.id));

  const brokenPairs: Array<[string, string]> = [];
  const seen = new Set<string>();
  for (const slot of slots) {
    if (!slot.pairsWith || seen.has(slot.id)) continue;
    seen.add(slot.id);
    seen.add(slot.pairsWith);
    const a = supplied.has(slot.id);
    const b = supplied.has(slot.pairsWith);
    if (a !== b) brokenPairs.push([slot.id, slot.pairsWith]);
  }

  return {
    required: required.length,
    filled: required.length - missing.length,
    missing,
    brokenPairs,
    complete: missing.length === 0 && brokenPairs.length === 0,
  };
}
