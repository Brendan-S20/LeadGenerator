import type { LinkTransport, SendLinkRefusal } from "@/app/_lib/ops/photo-link-send";

/**
 * Issue #219: the words on /ops/uploads/link. Operator-facing, plain, no em
 * dashes. Typed as a full Record over the refusal union, so a new refusal in
 * `src/app/_lib/ops/photo-link-send.ts` fails the typecheck until it has words.
 */

export const REFUSAL_MESSAGE: Readonly<Record<SendLinkRefusal, string>> = {
  unknown_tenant: "No tenant has that slug.",
  unclaimed: "This tenant is not claimed. A photo link goes only to a claimed account.",
  canceled: "This tenant is canceled. A photo link goes only to a claimed, active or past-due tenant.",
  no_pack: "This tenant has no industry pack yet, so there is no photo list to ask for. Generate the site first.",
  sample: "This is a made-up sample site. Nobody owns it, so no link is sent for it.",
  no_sender: "No live email sender is configured in this deployment, so the link cannot be emailed. Nothing was minted.",
  no_reply_to: "NORTHLIGHT_REPLY_TO is not set, so the email would have no watched inbox to reply to. Nothing was minted.",
  malformed_reply_to: "NORTHLIGHT_REPLY_TO is not one plain email address, so the email would have no watched inbox to reply to. Nothing was minted.",
  no_recipient: "The claimed account has no email address. Nothing was minted.",
  real_owner_gate:
    "A link may reach a real owner, and the INV-14 conditions for that are not met yet. Until they are, the console sends only to a test tenant whose slug starts with cr-test-.",
  not_a_real_owner_unstated: "Tick the statement that this is a test tenant, not a real owner, then send again. Nothing was minted.",
};

/** The banner for `?result=` after a POST. Refusals reuse their own words. */
export const LINK_RESULT_MESSAGE: Readonly<Record<string, string>> = {
  ...REFUSAL_MESSAGE,
  sent: "Photo link sent. The details are below. The link itself is never shown.",
  not_sent:
    "A link was minted, but the email did not send. The link is live and was not shown. Revoke it below, or send again to replace it.",
  failed: "The send stopped with an error. Check the operator audit row, and revoke below if a link may exist.",
  not_wired: "Nothing was changed: the photo link store is not wired in this process.",
  revoked: "Revoked.",
  revoke_failed: "The revoke stopped with an error. Nothing may have changed; try again.",
};

export const TRANSPORT_LABEL: Readonly<Record<LinkTransport, string>> = {
  smtp: "SMTP (the live transactional sender)",
  resend: "Resend",
  outbox: "Dev outbox file (delivers nothing)",
};
