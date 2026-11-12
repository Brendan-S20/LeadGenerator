import { transactionalEmailFromEnv } from "@/lib/providers/email/select";
import type { ReplyToEmailMessage } from "@/lib/providers/email/templates";
import { linkEmail, photosUpEmail, type EmailCopy, type PairLineHalf } from "./copy";

/**
 * The two owner photo emails. ADR-0019 decisions 1 and 4, INV-1 and INV-2,
 * INV-8, the INV-14 ruling 2026-09-25 (U2, U7, the slice B condition).
 *
 *   photo_link  the link, to the claimed account's own address, spec 9.7's
 *               recommended variant word for word (U7).
 *   photos_up   the "your photos are up" notice the promote sends, which
 *               stamps `notified_at` on the promote's action_log row (INV-2).
 *
 * TRANSACTIONAL, INV-8. Both go to a customer who claimed his site, so both
 * belong to the transactional email provider and never to the outbound tree; this module
 * imports nothing from `src/lib/providers/outbound`, and a test pins its
 * import closure.
 *
 * REPLY-TO, U2. Until slice C gives the account page a withdraw control, a
 * reply to these emails is the takedown channel ("Ask, and we take any photo
 * down"). Every message carries `replyTo`, required by the type, and it is
 * the watched inbox named by `NORTHLIGHT_REPLY_TO`; with that unset or
 * malformed nothing is composed and nothing is sent. Code cannot prove a
 * person reads the inbox: the operator who sets the variable owns that, and
 * the test asserts the address on every send equals it.
 *
 * NOWHERE ELSE. The bodies are text from the copy module and a link. No
 * message field holds an image, a media id, a storage path or an attachment;
 * the photos-up email links to the site and never embeds a photo (spec 9,
 * rule 2).
 *
 * JOIN POINT, landed (sprint 2026-09-25-s). The two message shapes declared
 * here moved verbatim into the email provider's closed union
 * (`src/lib/providers/email/templates.ts`): `photo_link` and `photos_up` are
 * members of `EmailMessage` and `TEMPLATE_NAMES`, each with a required
 * `replyTo` that the outbox record writes and a live adapter sends as
 * Reply-To. This file re-exports them under the same names.
 * `transactionalPhotoEmailSender` is the provider's `transactionalEmailFromEnv`:
 * the live SMTP adapter (`providers/email/smtp.ts`) whenever `NORTHLIGHT_SMTP_*`
 * is complete, null for a partial or malformed SMTP config, and with no SMTP
 * config the outbox fake in files mode and null under `DATA_BACKEND=postgres`,
 * because an outbox file is not delivery to a real owner (INV-2; see that
 * module's comment).
 */

export const REPLY_TO_ENV = "NORTHLIGHT_REPLY_TO";

const ADDRESS = /^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[^\s@<>(),;:"]+$/;

/** One plain address, trimmed and lowercased, or null for anything else (a list, a display name, junk). */
export function plainAddress(value: string | null | undefined): string | null {
  const raw = value?.trim().toLowerCase() ?? "";
  return raw.length <= 254 && ADDRESS.test(raw) ? raw : null;
}

/** The watched inbox, lowercased, or null when the variable is unset or not one address. */
export function watchedReplyTo(env: Readonly<Record<string, string | undefined>> = process.env): string | null {
  return plainAddress(env[REPLY_TO_ENV]);
}

export type { PhotoLinkEmailData, PhotosUpEmailData } from "@/lib/providers/email/templates";

/** The two photo members of the provider's closed union: the ones whose `replyTo` is required. */
export type PhotoEmailMessage = ReplyToEmailMessage;

/** Hands one message to the transactional provider. Resolves when the provider accepted it. */
export interface PhotoEmailSender {
  send(message: PhotoEmailMessage): Promise<void>;
}

export function emailText(copy: EmailCopy): string {
  return copy.paragraphs.join("\n\n");
}

export function composeLinkEmail(args: { to: string; replyTo: string; businessName: string; linkUrl: string }): PhotoEmailMessage {
  const copy = linkEmail(args.businessName, args.linkUrl);
  return {
    to: args.to,
    replyTo: args.replyTo,
    template: "photo_link",
    data: { businessName: args.businessName, linkUrl: args.linkUrl, subject: copy.subject, text: emailText(copy) },
  };
}

export function composePhotosUpEmail(args: {
  to: string;
  replyTo: string;
  businessName: string;
  siteUrl: string;
  added: number;
  removed: number;
  /** The half-pair ruling's pair line, decided by the caller at send time; null or absent for none. */
  pairHalf?: PairLineHalf | null;
}): PhotoEmailMessage {
  const copy = photosUpEmail(args.businessName, args.siteUrl, { added: args.added, removed: args.removed }, args.pairHalf ?? null);
  return {
    to: args.to,
    replyTo: args.replyTo,
    template: "photos_up",
    data: {
      businessName: args.businessName,
      siteUrl: args.siteUrl,
      added: args.added,
      removed: args.removed,
      subject: copy.subject,
      text: emailText(copy),
    },
  };
}

/**
 * The production sender: the transactional provider this process may use for
 * a customer (`transactionalEmailFromEnv`, the join point above). Under
 * `DATA_BACKEND=postgres` it is the SMTP adapter or null, and every caller
 * treats null as "no email can be sent", never as "skip the email".
 */
export function transactionalPhotoEmailSender(env: Readonly<Record<string, string | undefined>> = process.env): PhotoEmailSender | null {
  return transactionalEmailFromEnv(env);
}
