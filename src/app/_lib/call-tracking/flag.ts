/**
 * Issue #11, ADR-0049: Command call tracking, a code flag, false. While
 * false: /account shows no call tracking section and every owner action
 * refuses; no number is searched for or bought; the Twilio webhooks answer
 * 404 before reading a signature or the store; and no site shows a tracking
 * number. /ops still shows the read-only call log, which is empty.
 *
 * Flipping it is Brendan's call, in a reviewed commit, after: the Twilio
 * account is open and TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN and
 * CALL_TRACKING_WEBHOOK_ORIGIN are set in the Vercel Production environment;
 * migration 0049 is approved and applied and the postgres store is wired; the
 * compliance officer has ruled on the recording consent and notice wording
 * (`RECORDING_COPY_STATUS`); the /account section is screenshot-proven at 390
 * and 1280 (approval: visual); and a live test call has rung a test owner's
 * phone and shown in the log. Buying a number costs money, and #12 decides
 * whose account pays.
 *
 * `as boolean` keeps both branches type-checked while the value is false.
 */
export const CALL_TRACKING_LIVE = false as boolean;
