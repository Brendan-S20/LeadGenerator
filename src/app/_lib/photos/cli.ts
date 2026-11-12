import { refuseSampleTenant } from "@/app/_lib/samples/refuse";
import type { DataBackend } from "@/app/_lib/data-backend";
import { DEFAULT_CONTROL_DOMAIN } from "@/app/_lib/origin";
import { isEmailError } from "@/lib/providers/email/errors";
import type { SmtpReceipt } from "@/lib/providers/email/smtp";
import type { OwnerBytesStore as ProviderOwnerBytesStore } from "@/lib/providers/storage/types";
import { realOwnerConditionsMet, REAL_OWNER_LINK_CONDITIONS } from "./copy";
import { composeLinkEmail, plainAddress, REPLY_TO_ENV, watchedReplyTo, type PhotoEmailMessage, type PhotoEmailSender } from "./email";
import { mintPhotoLink, type MintOutcome, type TenantFacts } from "./link";
import { isProofTestTenant, PROOF_TEST_TENANT_PREFIX } from "./proof";
import { promoteOwnerPhotos, withdrawPairPartners, withdrawPartnerLine, type PromoteDeps, type PromoteOutcome } from "./promote";
import { approvePhotos, rejectPhotos, type ReviewReport } from "./review";
import { OwnerReviewNotWiredError, type ReviewTables } from "./review-tables";
import { PHOTO_LINK_TTL_DAYS } from "./token";
import type { OwnerBytesStore, PhotoTables } from "./tables";

/**
 * `scripts/photo-link.ts`, the logic. ADR-0019 decision 1; INV-14 ruling
 * 2026-09-25 (U2).
 *
 *   npm run photo-link -- <slug> [--origin https://host] [--not-a-real-owner]
 *   npm run photo-link -- <slug> --revoke
 *   npm run photo-link -- <slug> --withdraw <media-id>... --operator "First Last"
 *   npm run photo-link -- <slug> --approve <media-id>... --operator "First Last"
 *   npm run photo-link -- <slug> --reject <media-id>... --operator "First Last"
 *   npm run photo-link -- <cr-test-slug> --send-proof --to <address>
 *
 * Send proof (issue #66, U2 and U7): for a test tenant only (`./proof.ts`),
 * mints a link and sends ONE spec 9.7 link email to the operator's own test
 * inbox through the live SMTP sender, never the outbox fake, with the watched
 * reply-to. Prints the Message-ID and the From, To, Reply-To and Subject
 * headers as sent, for posting on the issue; never the link, never a secret.
 * Every refusal comes before the link row is written.
 *
 * Mint: refuses a tenant with no account attached (and a canceled one),
 * stores only the token's SHA-256 with a 14-day expiry and a 24-photo cap,
 * supersedes the tenant's older open link, and prints the URL exactly once.
 * The URL is the only secret this ever prints; everything else is counts,
 * dates and the slug the operator typed. Against the database it also
 * refuses while the ruling's U2 and U7 are unmet (the link email is slice B),
 * unless the operator states `--not-a-real-owner`, and then says so.
 *
 * Revoke: every open link for the slug dies (an operator revoke).
 *
 * Withdraw (U2, the takedown): for each media id of the slug's owner photos,
 * the stored object is removed first, then the row is marked withdrawn, a
 * terminal state, with the operator's name. Bytes first: the takedown's
 * substance is the object, and a rerun after a failure finishes both. This
 * is the only way an owner photo is taken down; never by hand in SQL.
 * Then, when the tenant has a served site, the promote runs once in the same
 * run (slice B review condition B4, as approve does): the rebuilt page drops
 * the frame, one action_log row per grant in force records the removal, and
 * the removal email goes out with notified_at stamped after the send. The
 * promote's own refusals (no sender, a QA-gate fail, B1's guards) write
 * nothing of the promote; the withdrawal stands, the media route already
 * refuses the row, and a re-run of withdraw finishes the rebuild. With
 * nothing served, the withdrawal is recorded and that is all.
 *
 * Mint, slice B: when the claimed account has an address, a transactional
 * sender carries the link email, and a watched reply-to is configured, the
 * link goes out as spec 9.7's recommended email (U7) with that reply-to (U2)
 * and is not printed. Files mode (dev) otherwise prints it once, as in slice
 * A, with the reason it was not emailed. Against the database it is never
 * printed: the mint refuses before writing a link row unless the email can
 * be sent, so no link exists for hand delivery to anyone. A send that fails
 * prints neither the link nor the body: the link is live, and the operator
 * revokes or re-mints.
 *
 * Approve and reject (ADR-0019 decision 6, `./review.ts`): named operator
 * acts. Approve makes the variants, records the approval, then runs the
 * promote once (`./promote.ts`); a promote that fails its gate leaves the
 * served site as it was and the approvals recorded, and a re-run of approve
 * retries it. Reject deletes the stored master, then marks the row.
 *
 * Exit codes: 0 done; 1 refused (the tenant, the gate, an id not found, a
 * promote that did not put the photos up or take them down); 2 usage; 3
 * could not run (a table, the promote or a sender not wired, a storage
 * failure).
 */

export interface PhotoLinkCliIo {
  out: (line: string) => void;
  err: (line: string) => void;
}

export interface PhotoLinkCliDeps {
  readonly backend: DataBackend;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly tables: () => PhotoTables;
  readonly tenant: TenantFacts;
  readonly bytes: () => OwnerBytesStore;
  /** Slice B: the review and site_photos action tables. Absent or not wired, approve and reject exit 3. */
  readonly review?: () => ReviewTables;
  /** Slice B: the store approve makes variants in and reject deletes from. */
  readonly reviewBytes?: () => Pick<ProviderOwnerBytesStore, "writeVariants" | "remove">;
  /** Slice B: everything the promote reads and writes. */
  readonly promote?: () => PromoteDeps;
  /** Slice B: the link email. Absent, the link is printed as in slice A. */
  readonly linkMail?: {
    readonly sender: PhotoEmailSender | null;
    readonly replyTo: string | null;
    readonly recipient: (slug: string) => Promise<string | null>;
  };
  /**
   * Issue #66: the live SMTP sender for `--send-proof`, built per run from the
   * env (`liveSmtpEmailFromEnv`). Absent, the proof exits 3.
   */
  readonly proof?: () => ProofSender;
  readonly now?: () => Date;
  readonly newId?: () => string;
  readonly random?: (size: number) => Uint8Array;
}

/** The proof's sender: ready, resolving with the host's receipt, or refused with a reason that names no secret. */
export type ProofSender =
  | { readonly status: "ready"; send(message: PhotoEmailMessage): Promise<SmtpReceipt> }
  | { readonly status: "refused"; readonly reason: string };

export const PHOTO_LINK_USAGE = [
  "usage:",
  "  photo-link <slug> [--origin https://host] [--not-a-real-owner]",
  "  photo-link <slug> --revoke",
  '  photo-link <slug> --withdraw <media-id>... --operator "First Last"',
  '  photo-link <slug> --approve <media-id>... --operator "First Last"',
  '  photo-link <slug> --reject <media-id>... --operator "First Last"',
  "  photo-link <cr-test-slug> --send-proof --to <address>",
].join("\n");

export const CONTROL_ORIGIN_ENV = "NORTHLIGHT_CONTROL_ORIGIN";

const SLUG = /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

interface Parsed {
  readonly positional: string[];
  readonly flags: Map<string, string | true>;
}

const VALUE_FLAGS = new Set(["--origin", "--operator", "--to"]);
const BOOLEAN_FLAGS = new Set(["--revoke", "--withdraw", "--approve", "--reject", "--not-a-real-owner", "--send-proof"]);

function parse(argv: readonly string[]): Parsed | string {
  const positional: string[] = [];
  const flags = new Map<string, string | true>();
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i] as string;
    if (VALUE_FLAGS.has(arg)) {
      const value = argv[i + 1];
      if (value === undefined || value.startsWith("--")) return `${arg} needs a value`;
      flags.set(arg, value);
      i += 1;
    } else if (BOOLEAN_FLAGS.has(arg)) {
      flags.set(arg, true);
    } else if (arg.startsWith("--")) {
      return `unknown flag ${arg}`;
    } else {
      positional.push(arg);
    }
  }
  return { positional, flags };
}

export function controlOrigin(flag: string | undefined, env: Readonly<Record<string, string | undefined>>): string | null {
  const raw = flag ?? env[CONTROL_ORIGIN_ENV] ?? `https://${env.CONTROL_DOMAIN?.trim() || DEFAULT_CONTROL_DOMAIN}`;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  if (url.pathname !== "/" || url.search || url.hash || url.username || url.password) return null;
  return url.origin;
}

function operatorName(raw: string | true | undefined): string | null {
  if (typeof raw !== "string") return null;
  const name = raw.trim().replace(/\s+/g, " ");
  if (name.length < 2 || name.length > 80 || !/\p{L}/u.test(name) || /\p{Cc}/u.test(name)) return null;
  if (["operator", "cli", "script", "system", "auto", "bot", "test", "unknown"].includes(name.toLowerCase())) return null;
  return name;
}

export async function runPhotoLinkCli(argv: readonly string[], io: PhotoLinkCliIo, deps: PhotoLinkCliDeps): Promise<number> {
  const parsed = parse(argv);
  if (typeof parsed === "string") {
    io.err(`usage     ${parsed}`);
    io.err(PHOTO_LINK_USAGE);
    return 2;
  }
  const { positional, flags } = parsed;
  const slug = positional[0];
  if (!slug || !SLUG.test(slug)) {
    io.err(PHOTO_LINK_USAGE);
    return 2;
  }
  const now = deps.now ?? (() => new Date());

  if (flags.has("--send-proof")) return runSendProof(slug, positional, flags, io, deps, now);
  if (flags.has("--to")) {
    io.err("usage     --to is only for --send-proof");
    return 2;
  }

  const verbs = ["--withdraw", "--approve", "--reject"].filter((f) => flags.has(f));
  if (verbs.length > 1) {
    io.err("usage     --withdraw, --approve and --reject are one at a time");
    return 2;
  }

  if (flags.has("--approve") || flags.has("--reject")) {
    const approving = flags.has("--approve");
    const ids = positional.slice(1);
    const operator = operatorName(flags.get("--operator"));
    if (ids.length === 0 || ids.some((id) => !UUID.test(id)) || operator === null) {
      io.err(`usage     ${approving ? "--approve" : "--reject"} takes one or more media ids (lowercase uuids) and --operator "First Last"`);
      return 2;
    }
    if (!deps.review || !deps.reviewBytes || (approving && !deps.promote)) {
      io.err("failed    review is not wired in this process");
      return 3;
    }
    let review: ReviewTables;
    try {
      review = deps.review();
    } catch (err) {
      if (err instanceof OwnerReviewNotWiredError) {
        io.err(`failed    ${err.name}: the db provider does not carry the review tables yet. Nothing was changed.`);
        return 3;
      }
      throw err;
    }
    const reviewDeps = { tables: deps.tables(), review, bytes: deps.reviewBytes(), now };
    const report = approving ? await approvePhotos(slug, ids, operator, reviewDeps) : await rejectPhotos(slug, ids, operator, reviewDeps);
    printReview(io, approving, report);
    const refusedAny = report.missing.length > 0 || report.refused.length > 0;
    if (!approving) return refusedAny ? 1 : 0;
    if (report.moved.length + report.already.length === 0) return 1;
    const outcome = await promoteOwnerPhotos(slug, deps.promote!());
    const code = printPromote(io, slug, outcome, "approve");
    return code === 0 && refusedAny ? 1 : code;
  }

  if (flags.has("--withdraw")) {
    const ids = positional.slice(1);
    const operator = operatorName(flags.get("--operator"));
    if (ids.length === 0 || ids.some((id) => !UUID.test(id)) || operator === null) {
      io.err('usage     --withdraw takes one or more media ids (lowercase uuids) and --operator "First Last"');
      return 2;
    }
    // B4: the withdraw finishes the takedown in this run, so the promote must
    // be wired before anything is removed, exactly as approve requires.
    if (!deps.promote) {
      io.err("failed    the promote is not wired in this process, so the takedown could not finish. Nothing was changed.");
      return 3;
    }
    const tables = deps.tables();
    const bytes = deps.bytes();
    const promoteDeps = deps.promote();
    // The half-pair ruling, item 5: read before anything changes, so the
    // operator is told which partner comes off and that it stays approved.
    const partners = await withdrawPairPartners(slug, ids, { tables, readServed: (s) => promoteDeps.sites.readServed(s) });
    let withdrawn = 0;
    let already = 0;
    let missing = 0;
    for (const id of ids) {
      const row = await tables.ownerMedia.getById(slug, id);
      if (!row) {
        missing += 1;
        continue;
      }
      await bytes.remove({ tenantId: row.tenantId, mediaId: row.id });
      if (row.reviewStatus === "withdrawn") {
        already += 1;
        continue;
      }
      await tables.ownerMedia.markWithdrawn(slug, row.id, { withdrawnBy: operator, at: now().toISOString() });
      withdrawn += 1;
    }
    if (withdrawn > 0 || already + missing === 0) io.out(`withdrawn ${plural(withdrawn, "photo")}: stored objects removed, rows marked withdrawn`);
    if (already > 0) io.out(`already   ${plural(already, "photo")} withdrawn (stored objects removed again)`);
    if (missing > 0) io.out(`not found ${plural(missing, "id")} (no owner photo of ${slug} has that id)`);
    if (withdrawn + already === 0) return 1;
    for (const p of partners) io.out(`pair      ${p.because}: ${withdrawPartnerLine(p)}`);

    // The media route already refuses a withdrawn row, so the photo is off
    // the public page from here. The promote takes its frame off the served
    // version, writes the action_log row on its grant and sends the removal
    // email (B4). With nothing served, the withdrawal is the whole act.
    if ((await promoteDeps.sites.readServed(slug)) === null) {
      io.out(`recorded  nothing is served for ${slug}, so no page carries the photo; the withdrawal is recorded`);
      return missing > 0 ? 1 : 0;
    }
    const outcome = await promoteOwnerPhotos(slug, promoteDeps);
    const code = printPromote(io, slug, outcome, "withdraw");
    return code === 0 && missing > 0 ? 1 : code;
  }

  if (positional.length > 1) {
    io.err(PHOTO_LINK_USAGE);
    return 2;
  }

  if (flags.has("--revoke")) {
    const { revoked } = await deps.tables().photoRequests.revokeOpen(slug, now().toISOString());
    io.out(`revoked   ${revoked} open link${revoked === 1 ? "" : "s"}`);
    return 0;
  }

  const origin = controlOrigin(flags.get("--origin") as string | undefined, deps.env);
  if (origin === null) {
    io.err("usage     --origin must be an http(s) origin with no path, e.g. http://localhost:3000");
    return 2;
  }

  const notRealOwner = flags.get("--not-a-real-owner") === true;
  if (deps.backend === "postgres" && !realOwnerConditionsMet() && !notRealOwner) {
    const unmet = Object.entries(REAL_OWNER_LINK_CONDITIONS)
      .filter(([, met]) => !met)
      .map(([name]) => name)
      .join(", ");
    io.err(`refused   a link against the database may reach a real owner, and the INV-14 ruling's conditions are unmet: ${unmet}.`);
    io.err("          They are met only when a live transactional adapter delivers the link email (a provider key and sending domain, Brendan-side),");
    io.err("          and a gallery photo's takedown writes its ledger row and notice (G1, issue #66).");
    io.err("          For a test tenant, rerun with --not-a-real-owner.");
    return 1;
  }

  // Against the database a link is only ever emailed, never printed for hand
  // delivery (integrations' recommendation, adopted by the queen 2026-09-25):
  // so the sender, the watched reply-to and the account address are checked
  // before any link row is written, and a refusal leaves nothing behind.
  if (deps.backend === "postgres") {
    const undeliverable = await whyUndeliverable(slug, deps);
    if (undeliverable !== null) {
      io.err(`refused   against the database a link is only emailed, never printed, and it cannot be emailed: ${undeliverable}. No link was minted.`);
      return 1;
    }
  }

  const outcome = await mintPhotoLink(slug, {
    tables: deps.tables(),
    tenant: deps.tenant,
    now,
    ...(deps.newId ? { newId: deps.newId } : {}),
    ...(deps.random ? { random: deps.random } : {}),
  });

  if (outcome.kind !== "minted") return printMintRefusal(io, slug, outcome);
  io.out(`minted    1 link for ${slug}; ${outcome.superseded} older open link${outcome.superseded === 1 ? "" : "s"} superseded`);
  io.out(`expires   ${outcome.expiresAt} (${PHOTO_LINK_TTL_DAYS} days), or at I'm done, ${outcome.maxPhotos} photos, a newer link, or a revoke`);
  if (notRealOwner) io.out("warning   minted under --not-a-real-owner: do not send this link to a customer (INV-14 ruling, U2 and U7)");
  return deliverLink(io, slug, `${origin}/u/${outcome.token}`, deps);
}

function printMintRefusal(io: PhotoLinkCliIo, slug: string, outcome: Exclude<MintOutcome, { kind: "minted" }>): number {
  switch (outcome.kind) {
    case "unknown_tenant":
      io.err(`refused   no tenant has the slug ${slug}`);
      return 1;
    case "unclaimed":
      io.err(`refused   ${slug} is not claimed. A photo link is minted only for a tenant with an account attached (ADR-0019 decision 1).`);
      return 1;
    case "canceled":
      io.err(`refused   ${slug} is canceled. A photo link is minted only for a claimed, active or past-due tenant.`);
      return 1;
    case "no_pack":
      io.err(`refused   ${slug} has no recorded industry pack, so there is no photo list to ask for. Generate the site first.`);
      return 1;
  }
}

// ------------------------------------------------------- issue #66 proof

/**
 * `--send-proof --to <address>`: one real photo-link email to the operator's
 * own test inbox, for a test tenant, through the live SMTP sender only. Every
 * check runs before the mint, so a refusal leaves no link row. The link goes
 * in the email and is never printed; the headers are printed so they can be
 * posted on issue #66 beside the received copy's headers.
 */
async function runSendProof(
  slug: string,
  positional: readonly string[],
  flags: ReadonlyMap<string, string | true>,
  io: PhotoLinkCliIo,
  deps: PhotoLinkCliDeps,
  now: () => Date,
): Promise<number> {
  const others = ["--revoke", "--withdraw", "--approve", "--reject", "--not-a-real-owner", "--operator"].filter((f) => flags.has(f));
  if (others.length > 0 || positional.length > 1) {
    io.err(`usage     --send-proof takes no other verb or flag (got ${others.join(", ") || "extra arguments"})`);
    return 2;
  }
  const rawTo = flags.get("--to");
  if (rawTo === undefined) {
    io.err("usage     --send-proof needs --to <address>, the operator's own test inbox");
    return 2;
  }
  const to = plainAddress(typeof rawTo === "string" ? rawTo : null);
  if (to === null) {
    io.err("usage     --to must be one plain email address");
    return 2;
  }
  const origin = controlOrigin(flags.get("--origin") as string | undefined, deps.env);
  if (origin === null) {
    io.err("usage     --origin must be an http(s) origin with no path, e.g. http://localhost:3000");
    return 2;
  }
  if (!isProofTestTenant(slug)) {
    io.err(`refused   --send-proof is only for a test tenant (a slug that starts with ${PROOF_TEST_TENANT_PREFIX}); ${slug} is not one. Nothing was sent or minted.`);
    return 1;
  }
  if (!deps.proof) {
    io.err("failed    the proof sender is not wired in this process. Nothing was sent or minted.");
    return 3;
  }
  const sender = deps.proof();
  if (sender.status === "refused") {
    io.err(`refused   the proof goes only through the live SMTP sender, and it is not configured: ${sender.reason}. Nothing was sent or minted.`);
    return 1;
  }
  const replyTo = watchedReplyTo(deps.env);
  if (replyTo === null) {
    io.err(`refused   ${REPLY_TO_ENV} is not set to a watched inbox, and U2 is that reply-to. Nothing was sent or minted.`);
    return 1;
  }

  const outcome = await mintPhotoLink(slug, {
    tables: deps.tables(),
    tenant: deps.tenant,
    now,
    ...(deps.newId ? { newId: deps.newId } : {}),
    ...(deps.random ? { random: deps.random } : {}),
  });
  if (outcome.kind !== "minted") return printMintRefusal(io, slug, outcome);
  io.out(`minted    1 link for ${slug}; ${outcome.superseded} older open link${outcome.superseded === 1 ? "" : "s"} superseded`);

  const business = (await deps.tenant.businessName(slug)) ?? slug;
  // SG1: never mail about a made-up sample (docs/03 INV-10). `isProofTestTenant`
  // already excludes every sample slug; this is the floor every send site keeps.
  refuseSampleTenant(slug, "transactional_email");
  let receipt: SmtpReceipt;
  try {
    receipt = await sender.send(composeLinkEmail({ to, replyTo, businessName: business, linkUrl: `${origin}/u/${outcome.token}` }));
  } catch (err) {
    const kind = isEmailError(err) ? err.kind : err instanceof Error ? err.name : "unknown";
    io.err(`failed    the proof email did not send (${kind}). The link is live and was not printed; revoke it with --revoke.`);
    return 3;
  }
  const h = receipt.headers;
  io.out(`proof     sent 1 photo-link email for ${slug} through the live SMTP sender; the server accepted ${plural(receipt.accepted, "recipient")}, rejected ${receipt.rejected}`);
  io.out("headers   paste these on issue #66 with the received copy's headers:");
  io.out(`Message-ID: ${receipt.messageId ?? "(the transport reported none)"}`);
  io.out(`From: ${h.from}`);
  io.out(`To: ${h.to}`);
  io.out(`Reply-To: ${h.replyTo ?? "(none)"}`);
  io.out(`Subject: ${h.subject}`);
  io.out(`link      the link inside is live for ${slug} and was not printed. Revoke it with --revoke when the proof is done.`);
  return receipt.accepted > 0 && receipt.rejected === 0 ? 0 : 1;
}

// ------------------------------------------------------------- slice B

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

function domainOf(address: string): string {
  return address.slice(address.lastIndexOf("@") + 1);
}

/**
 * The minted link, emailed when it can be (U2, U7) and printed only when it
 * cannot. Never both, so the email is the one message the owner gets.
 */
/** Why the link email cannot be sent for this slug, or null when it can. */
async function whyUndeliverable(slug: string, deps: PhotoLinkCliDeps): Promise<string | null> {
  const mail = deps.linkMail;
  if (!mail?.sender) return "no live transactional sender carries the link email";
  if (!mail.replyTo) return `${REPLY_TO_ENV} is not set to a watched inbox`;
  if (!(await mail.recipient(slug))) return "the claimed account has no email address";
  return null;
}

async function deliverLink(io: PhotoLinkCliIo, slug: string, url: string, deps: PhotoLinkCliDeps): Promise<number> {
  const printInstead = (reason: string) => {
    if (deps.backend === "postgres") {
      // Unreachable after the preflight above, kept as a floor: the database
      // path never prints a link.
      io.err(`failed    ${reason}; the link is live and was not printed. Revoke it with --revoke.`);
      return 3;
    }
    io.out(`not sent  ${reason}; the link is printed once instead`);
    io.out(`url       ${url}`);
    return 0;
  };
  const mail = deps.linkMail;
  if (!mail?.sender) return printInstead("no transactional sender carries the link email yet");
  if (!mail.replyTo) return printInstead(`${REPLY_TO_ENV} is not set to a watched inbox`);
  const recipient = await mail.recipient(slug);
  if (!recipient) return printInstead("the claimed account has no email address");

  const business = (await deps.tenant.businessName(slug)) ?? slug;
  // SG1: never mail about a made-up sample (docs/03 INV-10, sprint kk).
  refuseSampleTenant(slug, "transactional_email");
  try {
    await mail.sender.send(composeLinkEmail({ to: recipient, replyTo: mail.replyTo, businessName: business, linkUrl: url }));
  } catch (err) {
    io.err(`failed    the link email did not send (${err instanceof Error ? err.name : "unknown"}). The link is live and was not printed.`);
    io.err(`          Revoke it with --revoke, or mint again to supersede it.`);
    return 3;
  }
  io.out(`emailed   the link to the account address at ${domainOf(recipient)}, reply-to ${mail.replyTo}`);
  return 0;
}

function printReview(io: PhotoLinkCliIo, approving: boolean, report: ReviewReport): void {
  const verb = approving ? "approved" : "rejected";
  const tail = approving ? "variants made, approval recorded" : "stored objects removed, rows marked rejected";
  const nothingElse = report.already.length + report.missing.length + report.refused.length === 0;
  if (report.moved.length > 0 || nothingElse) io.out(`${verb.padEnd(9)} ${plural(report.moved.length, "photo")}: ${tail}`);
  if (report.already.length > 0) {
    io.out(`already   ${plural(report.already.length, "photo")} ${approving ? "approved (variants made again)" : "rejected (stored objects removed again)"}`);
  }
  if (report.missing.length > 0) io.out(`not found ${plural(report.missing.length, "id")}`);
  for (const r of report.refused) {
    const why =
      r.why === "grant_revoked"
        ? "its consent grant is revoked"
        : r.why === "approved"
          ? "it is approved and may be on the site; take it down with --withdraw"
          : `it is ${r.why}`;
    io.out(`refused   ${r.id}: ${why}`);
  }
}

/**
 * Prints what the promote did and returns the exit code. `verb` is the act
 * that ran it: approve puts photos up, withdraw takes one down (B4), and a
 * re-run of the same verb is how either finishes after a failure.
 */
function printPromote(io: PhotoLinkCliIo, slug: string, outcome: PromoteOutcome, verb: "approve" | "withdraw"): number {
  const rerun = `--${verb}`;
  const withdrawing = verb === "withdraw";
  const notifyLine = (n: { rows: number; notified: boolean; error?: string }) => {
    if (n.rows === 0) return;
    if (n.notified) io.out(`notified  the owner by email; ${plural(n.rows, "action_log row")} stamped notified_at`);
    else io.out(`not sent  the owner's email failed (${n.error ?? "unknown"}); ${plural(n.rows, "action_log row")} left unnotified. Re-run ${rerun} to send it.`);
  };
  for (const s of "skipped" in outcome ? outcome.skipped : []) io.out(`skipped   ${s.mediaId}: ${s.why.replace(/_/g, " ")}`);
  switch (outcome.kind) {
    case "promoted":
      io.out(`promoted  ${slug}: ${plural(outcome.added.length, "photo")} put up, ${outcome.removed.length} taken down; the new version is served`);
      notifyLine(outcome.notify);
      return outcome.notify.notified ? 0 : 1;
    case "unchanged":
      io.out(
        withdrawing
          ? `unchanged ${slug}: the served site did not carry the withdrawn photo; it shows ${plural(outcome.placed.length, "owner photo")}`
          : `unchanged ${slug}: the served site already shows ${plural(outcome.placed.length, "owner photo")}; nothing new to put up`,
      );
      notifyLine(outcome.notify);
      return outcome.notify.notified ? 0 : 1;
    case "qa_failed":
      io.out(
        withdrawing
          ? `qa failed the rebuild failed the gate with ${plural(outcome.findings.length, "blocker")}; the served site is unchanged and still carries the frame. The withdrawal stands; re-run --withdraw once the cause is fixed`
          : `qa failed the promote failed the gate with ${plural(outcome.findings.length, "blocker")}; the served site is unchanged, the approvals stand`,
      );
      for (const f of outcome.findings.slice(0, 10)) io.out(`          ${f.rule} at ${f.where}`);
      return 1;
    case "stale":
      io.out(`stale     another promote changed the served site first; re-run ${rerun}`);
      return 1;
    case "refused": {
      if (outcome.reason === "no_served_site") {
        io.out(`recorded  ${outcome.detail}`);
        return 0;
      }
      const code =
        outcome.reason === "no_email_sender" || outcome.reason === "no_reply_to" || outcome.reason === "variants_unreadable" || outcome.reason === "owner_ledger_pending"
          ? 3
          : 1;
      if (!withdrawing) {
        io.out(`not up    ${outcome.detail}`);
        return code;
      }
      // The promote swapped nothing. The withdrawal and the byte removal stand,
      // and the media route refuses the row, so the photo is not served; the
      // page keeps an empty frame, with no ledger row or email, until a re-run.
      io.out(`not done  the served site was not rebuilt: ${outcome.detail}`);
      io.out(`          The withdrawal is recorded and the photo is no longer served, but the page keeps its frame. Re-run ${rerun} to finish.`);
      return code;
    }
  }
}
