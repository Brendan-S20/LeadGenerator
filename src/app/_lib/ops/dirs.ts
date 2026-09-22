import { existsSync, readdirSync } from "node:fs";

/**
 * Two directory reads the console does over and over. Missing directory means
 * an empty list, never a throw: a fresh checkout has no `data/interest/` until
 * the first submission lands, and an operator console that 500s because
 * nothing has happened yet is a broken console.
 */

/** File names (not paths) of the `.json` files directly inside `dir`, sorted. */
export function jsonFileNames(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".json"))
    .map((entry) => entry.name)
    .sort();
}

/** Names of the directories directly inside `dir`, sorted. */
export function subdirectoryNames(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
}
