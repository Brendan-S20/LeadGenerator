import { takeSlots, type ThrottleRule, type ThrottleVerdict } from "@/app/_lib/accounts/throttle";
import { isSuppressed } from "@/app/_lib/suppression/store";
import { buildStartReceivedEmail, silentEmailLogger, transactionalEmailFromEnv, type EmailMessage } from "@/lib/providers/email";

/**
 * The automatic email after a stored /start request. It runs after the
 * response, never throws, and the request stands whatever happens here.
 *
 * Anyone can type anyone's address into a public form, so beyond the form's
 * own limits (`./submit.ts`): the words are fixed, one inbox gets at most one
 * a day, one network address causes at most three an hour, all requests
 * together at most thirty an hour, and an address on the do-not-email list
 * gets none. A limit or list that cannot be read sends nothing.
 *
 * Logs the outcome only: the privacy page says the form's log keeps only the
 * time, so the provider's own log line, which names a domain, is off.
 */
export const CONFIRM_PER_INBOX_PER_DAY = 1;
export const CONFIRM_PER_CLIENT_PER_HOUR = 3;
export const CONFIRM_TOTAL_PER_HOUR = 30;

/** One inbox, however it is spelled: case and a `+tag` dropped, and Gmail's ignored dots. */
export function inboxKey(email: string): string {
  const address = email.trim().toLowerCase();
  const at = address.lastIndexOf("@");
  const domain = address.slice(at + 1).replace(/^googlemail\.com$/, "gmail.com");
  const local = address.slice(0, at).replace(/(.)\+.*$/, "$1");
  return `${domain === "gmail.com" ? local.replace(/\./g, "") : local}@${domain}`;
}

export function confirmationThrottleRules(client: string, email: string): readonly ThrottleRule[] {
  return [
    { key: `intake-confirm:inbox:${inboxKey(email)}`, limit: CONFIRM_PER_INBOX_PER_DAY, windowSeconds: 86_400 },
    { key: `intake-confirm:client:${client}`, limit: CONFIRM_PER_CLIENT_PER_HOUR, windowSeconds: 3600 },
    { key: "intake-confirm:all", limit: CONFIRM_TOTAL_PER_HOUR, windowSeconds: 3600 },
  ];
}

export type ConfirmationOutcome = "sent" | "do_not_email" | "limited" | "no_sender" | "failed";

export interface ConfirmationDeps {
  readonly suppressed: (email: string) => Promise<boolean>;
  readonly throttle: (rules: readonly ThrottleRule[]) => Promise<ThrottleVerdict>;
  readonly sender: () => { send(message: EmailMessage): Promise<void> } | null;
  readonly log: (line: string) => void;
}

export function defaultConfirmationDeps(): ConfirmationDeps {
  return {
    suppressed: (email) => isSuppressed(email),
    throttle: (rules) => takeSlots(rules),
    sender: () => transactionalEmailFromEnv(process.env, { logger: silentEmailLogger }),
    log: (line) => console.log(line),
  };
}

export async function sendStartConfirmation(email: string, client: string, deps: ConfirmationDeps = defaultConfirmationDeps()): Promise<ConfirmationOutcome> {
  const outcome = await attempt(email, client, deps).catch((): ConfirmationOutcome => "failed");
  deps.log(`[intake] confirmation ${outcome}`);
  return outcome;
}

async function attempt(email: string, client: string, deps: ConfirmationDeps): Promise<ConfirmationOutcome> {
  if (await deps.suppressed(email)) return "do_not_email";
  const sender = deps.sender();
  if (sender === null) return "no_sender";
  if (!(await deps.throttle(confirmationThrottleRules(client, email))).ok) return "limited";
  await sender.send(buildStartReceivedEmail(email));
  return "sent";
}
