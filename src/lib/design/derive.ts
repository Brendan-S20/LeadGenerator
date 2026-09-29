import type { PackId } from "@/lib/industry/packs";
import type { ThemeId } from "./themes";
import {
  accentIdsFor,
  MOTIFS,
  RHYTHMS,
  type PresentationRecord,
  type AxisId,
} from "./variation";

/**
 * Derivation. ADR-0010, INV-17 and INV-18.
 *
 * `derivePresentation` is the whole of the mechanism: a pure function from the
 * tenant's stable identity to one option id per axis. No model call, no network,
 * no clock, no randomness, no database. The same seed returns the same
 * presentation permanently, which is what makes a preview reproducible and what
 * makes the golden test below meaningful.
 *
 * The seed is the tenant's slug in Phase 1, and that is not a stopgap. The
 * median outbound prospect has four confirmed facts and no photography at the
 * moment the preview is generated, so anything richer than identity is absent
 * exactly when it is needed. Photo and logo derived selection waits on storage,
 * on EXIF stripping, and on the INV-6 ruling recorded in `docs/03-compliance.md`.
 */

/* -------------------------------------------------------------------------- */
/* Hash                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * FNV-1a with a murmur3 finalizer.
 *
 * FNV alone has poor avalanche in the low bits, which matters here because
 * rendezvous compares whole hash values across option ids that differ by a few
 * characters. The finalizer is what makes `"...:accent:navy"` and
 * `"...:accent:pine"` land far apart. Thirty two bits is ample: the comparison
 * is between two or three values, not a hash table.
 *
 * Written out rather than imported so that no dependency upgrade can silently
 * restyle the fleet. The golden test pins the output.
 */
export function hash32(input: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    /* FNV prime, 16777619, as shifts so the multiply stays in 32 bits. */
    h = (h + ((h << 1) + (h << 4) + (h << 7) + (h << 8) + (h << 24))) >>> 0;
  }
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b) >>> 0;
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35) >>> 0;
  h ^= h >>> 16;
  return h >>> 0;
}

/* -------------------------------------------------------------------------- */
/* Rendezvous                                                                  */
/* -------------------------------------------------------------------------- */

/**
 * Highest random weight selection: the option maximizing
 * `hash(seed + ":" + axisId + ":" + optionId)`.
 *
 * **A modulus is forbidden on these axes and this is the reason.** With
 * `hash(seed) % n`, appending a fourth accent reshuffles every existing
 * tenant's site, because every remainder changes. With rendezvous, appending an
 * option moves only the roughly one tenant in four who now hash higher on the
 * new id, and removing an option moves only that option's holders. The
 * difference is the difference between a set that can grow after launch and one
 * that cannot.
 *
 * Ties break on the option id, so the result never depends on set order.
 */
export function rendezvous(seed: string, axisId: AxisId, optionIds: readonly string[]): string {
  if (optionIds.length === 0) throw new Error(`No options on axis "${axisId}"`);
  let bestId = "";
  let bestWeight = -1;
  for (const id of optionIds) {
    const weight = hash32(`${seed}:${axisId}:${id}`);
    if (weight > bestWeight || (weight === bestWeight && id < bestId)) {
      bestWeight = weight;
      bestId = id;
    }
  }
  return bestId;
}

/* -------------------------------------------------------------------------- */

/**
 * The tenant's presentation.
 *
 * Returns ids. Never a hex value, a pixel, a font stack, a ratio or markup, and
 * it performs no arithmetic on tokens. Every path from here to the screen runs
 * through a set in `variation.ts` that a person built and a machine verified.
 * That is INV-18, and it is what keeps ADR-0007's bound on the model's design
 * authority intact while the fleet still looks like a fleet of different
 * businesses.
 *
 * `pack` narrows the accent set to the accents built for that pack (sprint kk,
 * docs/05 8.1.1). Optional so a caller that has no pack derives exactly what it
 * always did; every production caller has one and should pass it.
 */
export function derivePresentation(seed: string, themeId: ThemeId, pack?: PackId): PresentationRecord {
  return {
    theme: themeId,
    /* The pack filter, docs/05 8.1.1. Rendezvous over the filtered set: a
       tenant whose unfiltered pick survives the filter keeps it exactly, and
       only the holders of a filtered option move, onto their next highest. */
    accent: rendezvous(seed, "accent", accentIdsFor(themeId, pack)),
    motif: rendezvous(seed, "motif", MOTIFS[themeId].options.map((o) => o.id)),
    rhythm: rendezvous(seed, "rhythm", RHYTHMS.options.map((o) => o.id)),
  };
}
