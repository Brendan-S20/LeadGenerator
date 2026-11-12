/**
 * The Reply-To for human-facing mail whose builder has no other address to
 * name (issue #83, Brendan 2026-11-11): `magic_link`, `receipt`, and
 * `lead_received` when the requester gave no usable email. PINNED in code to
 * the support inbox, `CONTACT_INBOX` (the support@ address), the one
 * constant that spells that address. It reads no environment variable, so
 * nothing set in a deployment can point these replies anywhere else (CR
 * Product's gate on PR #204). A sign-in link never stops sending for want of
 * a reply-to. Never an outbound sending domain (INV-8).
 *
 * Its own module so the template union (`./templates`) does not import the
 * landing page's flag file; `./validate` already does.
 */

import { CONTACT_INBOX } from "@/app/control/_components/launch-flags";

/** The support inbox, `CONTACT_INBOX`. */
export const SUPPORT_INBOX: string = CONTACT_INBOX;

/** Always `SUPPORT_INBOX`. A function, so call sites read as a rule rather than a literal. */
export function supportReplyToOf(): string {
  return SUPPORT_INBOX;
}
