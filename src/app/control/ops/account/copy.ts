import type { PasswordChangeResult } from "@/app/_lib/ops/password-change";
import { OPERATOR_PASSWORD_MAX_LENGTH, OPERATOR_PASSWORD_MIN_LENGTH, PASSWORD_REFUSAL_TEXT } from "@/app/_lib/ops/operator-password";

/**
 * The words on /ops/account (ADR-0029 decision 8). Operator-facing, plain.
 * Each result code the password change redirects with has exactly one line;
 * the page shows nothing for a code not in this table.
 */

export const ACCOUNT_RESULT_TEXT: Readonly<Record<PasswordChangeResult, string>> = {
  changed: "Password changed. Every other session for this account is signed out. This one stays signed in.",
  revoke_failed:
    "Password changed, but signing out your other sessions failed. Run npm run ops-account -- rotate --email with your address to sign them out.",
  mismatch: "The two new passwords did not match. Nothing changed.",
  refused: "That did not work. Nothing changed.",
  unavailable: "Password change is not available on this deployment yet. Nothing changed.",
  failed: "The new password could not be saved. Nothing changed.",
  ...PASSWORD_REFUSAL_TEXT,
};

/** The results that report a completed change, shown as a status rather than an alert. */
export const ACCOUNT_RESULT_OK: ReadonlySet<PasswordChangeResult> = new Set(["changed"]);

export const ACCOUNT_AUDIT_FAILED = "The change was made, but the audit row was not written. Tell the queen.";

export const PASSWORD_RULES_HELP = `${OPERATOR_PASSWORD_MIN_LENGTH} to ${OPERATOR_PASSWORD_MAX_LENGTH} characters. A short sentence works. Not a common password, and not containing the part of your email before the @ or the word customerready.`;

export const PASSWORD_CHANGE_NOTE = "Changing it signs you out everywhere else. This session stays signed in.";

export const READ_ONLY_NOTE =
  "You are signed in with the shared read-only key. Your own account needs an operator sign-in with your email and password.";

export const NO_EMAIL_NOTE = "No email yet. Run npm run ops-account -- set-email --email <address> with your name, in your own terminal.";
