/**
 * The owner photo link's operator CLI. ADR-0019 decision 1, INV-14 ruling
 * 2026-09-25 (U2).
 *
 *   npm run photo-link -- <slug> [--origin https://host] [--not-a-real-owner]
 *   npm run photo-link -- <slug> --revoke
 *   npm run photo-link -- <slug> --withdraw <media-id>... --operator "First Last"
 *
 * Reads DATA_BACKEND like every store (files by default; postgres needs
 * SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY and, until the db provider
 * carries the photo tables, refuses by name). The mint prints the link once;
 * nothing else it prints is secret. The logic and its tests live in
 * src/app/_lib/photos/cli.ts; this file only binds it to the process.
 */
import { selectDataBackend } from "../src/app/_lib/data-backend";
import { runPhotoLinkCli } from "../src/app/_lib/photos/cli";
import { ownerBytesFor, photoTablesFor, storeTenantFacts } from "../src/app/_lib/photos/wiring";

const backend = selectDataBackend();

runPhotoLinkCli(
  process.argv.slice(2),
  {
    out: (line) => process.stdout.write(`${line}\n`),
    err: (line) => process.stderr.write(`${line}\n`),
  },
  {
    backend,
    env: process.env,
    tables: () => photoTablesFor(backend),
    tenant: storeTenantFacts(backend),
    bytes: () => ownerBytesFor(backend),
  },
).then(
  (code) => process.exit(code),
  (err: unknown) => {
    process.stderr.write(`failed    ${err instanceof Error ? err.name : "UnknownError"}\n`);
    process.exit(3);
  },
);
