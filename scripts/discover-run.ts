/**
 * Watch a DISCOVER crawl locally.
 *
 *   npm run discover -- <url> [slug]
 *
 * Streams one line per event (robots, each page, each admitted candidate, each
 * refusal by reason code), then a summary and where candidates.json landed.
 * The URL you type is echoed once on this terminal and never written anywhere;
 * the record on disk is exactly what `writeCandidates` writes for any caller.
 *
 * Exit codes: 0 written, 1 dropped (no candidates), 2 usage or refused origin,
 * 3 Maps content hit, 4 unexpected. See docs/11-running-locally.md, "Watching
 * a crawl locally". The logic and its tests live in
 * src/lib/pipeline/discover/cli.ts; this file only binds it to the process.
 */
import { relative } from "node:path";
import { runDiscoverCli } from "../src/lib/pipeline/discover/cli";

runDiscoverCli(
  process.argv.slice(2),
  {
    out: (line) => process.stdout.write(`${line}\n`),
    err: (line) => process.stderr.write(`${line}\n`),
  },
  {
    displayPath: (p) => {
      const rel = relative(process.cwd(), p);
      return rel && !rel.startsWith("..") ? rel : p;
    },
  },
).then(
  (code) => process.exit(code),
  (err: unknown) => {
    // Name only: an unexpected error's message could quote the typed URL.
    process.stderr.write(`failed    ${err instanceof Error ? err.name : "UnknownError"}\n`);
    process.exit(4);
  },
);
