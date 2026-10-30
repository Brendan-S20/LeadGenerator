import { CONTACT_INBOX } from "@/app/control/_components/launch-flags";

/**
 * Issue #70: every Command tenant's named contact is the support inbox (CONTACT_INBOX)
 * (Brendan, Oct 24, 2026) unless an operator set another address for that
 * tenant in /ops. The confirmation email still goes from and replies to the
 * support address; the named contact gets its own copy.
 */
export const DEFAULT_NAMED_CONTACT = CONTACT_INBOX;

/** The one sender and reply-to of every Command service email, whatever the tenant's named contact. */
export const COMMAND_SUPPORT_ADDRESS = CONTACT_INBOX;

export function namedContactOr(override: string | null): string {
  return override ?? DEFAULT_NAMED_CONTACT;
}
