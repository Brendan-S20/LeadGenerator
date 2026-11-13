/**
 * The owner photo link's operator CLI. ADR-0019 decisions 1 and 6, INV-14
 * ruling 2026-09-25 (U2, U7).
 *
 *   npm run photo-link -- <slug> [--origin https://host] [--not-a-real-owner]
 *   npm run photo-link -- <slug> --revoke
 *   npm run photo-link -- <slug> --withdraw <media-id>... --operator "First Last"
 *   npm run photo-link -- <slug> --approve <media-id>... --operator "First Last"
 *   npm run photo-link -- <slug> --reject <media-id>... --operator "First Last"
 *
 * Reads DATA_BACKEND like every store (files by default; postgres needs
 * SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY, and refuses by name whatever
 * the db provider does not carry yet). The mint emails the link when it can
 * and prints it once when it cannot; nothing else it prints is secret.
 * Approve runs the promote, and so does withdraw when a site is served (B4:
 * the takedown finishes in the same run). The logic and its tests live in
 * src/app/_lib/photos/cli.ts; this file only binds it to the process.
 */
import { selectDataBackend } from "../src/app/_lib/data-backend";
import { runPhotoLinkCli } from "../src/app/_lib/photos/cli";
import { transactionalPhotoEmailSender, watchedReplyTo } from "../src/app/_lib/photos/email";
import {
  accountAddress,
  ownerBytesFor,
  photoTablesFor,
  promoteDepsFor,
  reviewTablesFor,
  storeTenantFacts,
} from "../src/app/_lib/photos/wiring";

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
    review: () => reviewTablesFor(backend),
    reviewBytes: () => ownerBytesFor(backend),
    promote: () => promoteDepsFor(backend),
    linkMail: { sender: transactionalPhotoEmailSender(), replyTo: watchedReplyTo(process.env), recipient: accountAddress },
  },
).then(
  (code) => process.exit(code),
  (err: unknown) => {
    process.stderr.write(`failed    ${err instanceof Error ? err.name : "UnknownError"}\n`);
    process.exit(3);
  },
);
