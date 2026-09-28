/**
 * Backlog 10b: a share link for a prospect's preview.
 *
 *   npm run preview:link <slug>
 *
 * Prints the link (tenant host plus a 30-day share token, ADR-0008) to stdout
 * and nothing else there; refusals and errors go to stderr and never carry
 * the link or the token. Reads DATA_BACKEND like every store (files by
 * default), and needs PREVIEW_SHARE_SECRET. The logic and its tests live in
 * src/app/_lib/media/preview-link-cli.ts; this file only binds it to the
 * process.
 */
import { previewLinkDeps, runPreviewLinkCli } from "../src/app/_lib/media/preview-link-cli";

runPreviewLinkCli(
  process.argv.slice(2),
  {
    out: (line) => process.stdout.write(`${line}\n`),
    err: (line) => process.stderr.write(`${line}\n`),
  },
  previewLinkDeps,
).then(
  (code) => process.exit(code),
  (err: unknown) => {
    process.stderr.write(`failed    ${err instanceof Error ? err.name : "UnknownError"}\n`);
    process.exit(3);
  },
);
