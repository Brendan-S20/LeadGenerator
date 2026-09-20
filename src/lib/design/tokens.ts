/**
 * The scale. One set of values, used by every theme. docs/05-design-system.md.
 *
 * These are emitted as CSS custom properties at render time so a theme can only
 * choose from them, not around them.
 */

export const SPACE = [4, 8, 12, 16, 24, 32, 48, 64, 96, 128] as const;

export const TYPE = {
  display: { min: 34, max: 60, lh: 1.06, ls: "-0.025em" },
  h2: { min: 24, max: 36, lh: 1.15, ls: "-0.015em" },
  h3: { min: 19, max: 22, lh: 1.25, ls: "-0.01em" },
  lead: { min: 18, max: 20, lh: 1.55, ls: "0" },
  body: { min: 16, max: 17, lh: 1.6, ls: "0" },
  small: { min: 14, max: 14, lh: 1.5, ls: "0" },
  eyebrow: { min: 12, max: 12, lh: 1.2, ls: "0.1em" },
} as const;

export type Density = "tight" | "normal" | "open";

export const DENSITY: Record<Density, { band: [number, number]; gap: number }> = {
  tight: { band: [32, 56], gap: 16 },
  normal: { band: [48, 80], gap: 24 },
  open: { band: [64, 112], gap: 32 },
};

/** Fluid clamp between the mobile and desktop end of a scale step. */
export function fluid(min: number, max: number): string {
  const slope = ((max - min) / (1280 - 390)) * 100;
  const intercept = min - (slope * 390) / 100;
  return `clamp(${min}px, ${intercept.toFixed(2)}px + ${slope.toFixed(3)}vw, ${max}px)`;
}
