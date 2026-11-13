import { CONTACT_INBOX } from "@/app/control/_components/launch-flags";
import { TRANSACTIONAL_FROM_ADDRESS } from "@/lib/providers/email/templates";

/**
 * Issue #70: every Command tenant's named contact is the support inbox (CONTACT_INBOX)
 * (Brendan, Oct 24, 2026) unless an operator set another address for that
 * tenant in /ops. The confirmation email replies to the support address; the
 * named contact gets its own copy.
 */
export const DEFAULT_NAMED_CONTACT = CONTACT_INBOX;

/**
 * The one reply-to of every Command service email, whatever the tenant's named
 * contact, and the calendar file's organizer. Until issue #83 it was the From
 * too (Brendan, Oct 24, 2026, "send as support@").
 */
export const COMMAND_SUPPORT_ADDRESS = CONTACT_INBOX;

/**
 * The From address of every Command service email: since issue #83 (Brendan,
 * 2026-11-11) every transactional send goes From `CustomerReady
 * <hello@customerready.app>`, and the reply-to stays `COMMAND_SUPPORT_ADDRESS`.
 */
export const COMMAND_SENDER_ADDRESS = TRANSACTIONAL_FROM_ADDRESS;

export function namedContactOr(override: string | null): string {
  return override ?? DEFAULT_NAMED_CONTACT;
}
