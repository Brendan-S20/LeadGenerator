import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/**
 * The interest store, `data/interest/`. Split out of `route.ts` because a
 * Next.js Route Handler file may only export the HTTP method handlers and a
 * short, fixed list of config fields; anything else fails the build
 * ("does not match the required types of a Next.js Route"). See
 * `data/interest/README.md` for the shape written here.
 */

export interface InterestStoreRoot {
  interestRoot: string;
}

export function defaultInterestRoot(): InterestStoreRoot {
  return { interestRoot: process.env.NORTHLIGHT_INTEREST_DIR ?? join(process.cwd(), "data/interest") };
}

export interface InterestRecord {
  businessName: string;
  email: string;
  city?: string;
  submittedAt: string;
}

function fileNameFor(at: Date): string {
  const stamp = at.toISOString().replace(/[:.]/g, "-");
  const rand = Math.random().toString(36).slice(2, 8);
  return `${stamp}-${rand}.json`;
}

export function writeInterestRecord(record: InterestRecord, root: InterestStoreRoot = defaultInterestRoot()): void {
  mkdirSync(root.interestRoot, { recursive: true });
  const at = new Date(record.submittedAt);
  writeFileSync(join(root.interestRoot, fileNameFor(at)), JSON.stringify(record, null, 2) + "\n", "utf8");
}
