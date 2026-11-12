/**
 * The Reply-To for human-facing mail whose builder has no other address to
 * name (issue #83, Brendan 2026-11-11): `magic_link`, `receipt`, and
 * `lead_received` when the requester gave no usable email. The watched inbox
 * (`NORTHLIGHT_REPLY_TO`) when it is one plain address, else the support inbox
 * itself, `CONTACT_INBOX`, the one constant that spells that address. A
 * sign-in link must not stop sending because a reply-to variable is unset, so
 * this never returns null; the templates that refuse without the watched
 * inbox (the photo emails, the site notice, the operator notices) keep
 * refusing. Never an outbound sending domain (INV-8).
 *
 * Its own module so the template union (`./templates`) does not import the
 * landing page's flag file; `./validate` already does.
 */

import { CONTACT_INBOX } from "@/app/control/_components/launch-flags";
import { watchedReplyToOf } from "./templates";

/** The support inbox, `CONTACT_INBOX`. */
export const SUPPORT_INBOX: string = CONTACT_INBOX;

export function supportReplyToOf(env: Readonly<Record<string, string | undefined>> = process.env): string {
  return watchedReplyToOf(env) ?? SUPPORT_INBOX;
}
