#!/usr/bin/env node
// Issue #513: Safari and iOS before 16.4 cannot parse a regex lookbehind,
// `(?<=...)` or `(?<!...)`. One in a browser chunk is a syntax error there, so
// the whole chunk fails to load (the root layout in #512, /control/account in
// #513). This scans the BUILT client output, so it catches a lookbehind that
// arrives through any import chain, not only the files someone thought of.
//
// Runs as the second half of `npm run build`, which is the build Vercel runs
// for every preview and production deploy, so a lookbehind in a client chunk
// fails the deploy. Server code may keep lookbehinds: Node supports them, and
// server chunks are not under .next/static.
//
// Usage: node scripts/check-client-lookbehind.mjs [dir]   (default .next/static)
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const LOOKBEHIND = /\(\?<[=!]/g;
const dir = process.argv[2] ?? join(process.cwd(), ".next", "static");

function walk(path, out) {
  for (const name of readdirSync(path)) {
    const full = join(path, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (name.endsWith(".js") || name.endsWith(".mjs")) out.push(full);
  }
  return out;
}

let files;
try {
  files = walk(dir, []);
} catch {
  console.error(`client-lookbehind: no build output at ${dir}. Run next build first.`);
  process.exit(1);
}
if (files.length === 0) {
  console.error(`client-lookbehind: no .js files under ${dir}, so nothing was checked.`);
  process.exit(1);
}

const hits = [];
for (const file of files) {
  const text = readFileSync(file, "utf8");
  for (const m of text.matchAll(LOOKBEHIND)) {
    const at = m.index ?? 0;
    hits.push(`${relative(dir, file)}: ...${text.slice(Math.max(0, at - 40), at + 40)}...`);
  }
}

if (hits.length > 0) {
  console.error(`client-lookbehind: ${hits.length} regex lookbehind(s) in client chunks (breaks Safari/iOS < 16.4, #513):`);
  for (const h of hits.slice(0, 30)) console.error(`  ${h}`);
  process.exit(1);
}
console.log(`client-lookbehind: ${files.length} client files checked, no lookbehind.`);
