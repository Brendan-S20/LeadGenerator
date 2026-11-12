/**
 * The owner photo link's operator CLI. ADR-0019 decisions 1 and 6, INV-14
 * ruling 2026-09-25 (U2, U7).
 *
 *   npm run photo-link -- <slug> [--origin https://host] [--not-a-real-owner]
 *   npm run photo-link -- <slug> --revoke
 *   npm run photo-link -- <slug> --withdraw <media-id>... --operator "First Last"
 *   npm run photo-link -- <slug> --approve <media-id>... --operator "First Last"
 *   npm run photo-link -- <slug> --reject <media-id>... --operator "First Last"
 *   npm run photo-link -- <cr-test-slug> --send-proof --to <address>
 *
 * --send-proof (issue #66, U2 and U7) sends ONE real photo-link email through
 * the live SMTP sender (NORTHLIGHT_SMTP_*, never the outbox fake) to the
 * operator's own inbox, for a test tenant only, and prints the Message-ID and
 * headers. Run it by hand only; docs/runbooks/issue-66-acceptance.md.
 * Reads DATA_BACKEND like every store (files by default; postgres needs
 * SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY, and refuses by name whatever
 * the db provider does not carry yet). The mint emails the link when it can
 * and prints it once when it cannot; nothing else it prints is secret.
 * Approve runs the promote, and so does withdraw when a site is served (B4:
 * the takedown finishes in the same run). The logic and its tests live in
 * src/app/_lib/photos/cli.ts; this file only binds it to the process.
 */
import { selectDataBackend } from "../src/app/_lib/data-backend";
import { runPhotoLinkCli, type ProofSender } from "../src/app/_lib/photos/cli";
import { transactionalPhotoEmailSender, watchedReplyTo } from "../src/app/_lib/photos/email";
import { liveSmtpEmailFromEnv } from "../src/lib/providers/email/select";
import type { SmtpReceipt } from "../src/lib/providers/email/smtp";
import {
  accountAddress,
  ownerBytesFor,
  photoTablesFor,
  promoteDepsFor,
  reviewTablesFor,
  storeTenantFacts,
} from "../src/app/_lib/photos/wiring";

const backend = selectDataBackend();

/** The live SMTP sender only, resolving with the host's receipt. Built per run; never the outbox fake. */
function proofSender(): ProofSender {
  let receipt: SmtpReceipt | null = null;
  const live = liveSmtpEmailFromEnv(process.env, { onAccepted: (r) => (receipt = r) });
  if (live.status !== "ready") return { status: "refused", reason: live.reason };
  return {
    status: "ready",
    async send(message) {
      receipt = null;
      await live.email.send(message);
      if (receipt === null) throw new Error("the SMTP adapter reported no receipt");
      return receipt;
    },
  };
}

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
    proof: proofSender,
  },
).then(
  (code) => process.exit(code),
  (err: unknown) => {
    process.stderr.write(`failed    ${err instanceof Error ? err.name : "UnknownError"}\n`);
    process.exit(3);
  },
);
