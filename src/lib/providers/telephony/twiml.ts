import { isE164, type E164 } from "./types";

/**
 * The TwiML this app answers with (ADR-0049). Built from typed inputs only:
 * every number is checked as E.164 and every spoken line is escaped, so no
 * caller-supplied text reaches the markup unescaped.
 *
 * Forwarding: `<Dial>` to the owner's phone, with the caller ID the owner
 * chose (the caller's number, or the tracking number so the owner knows the
 * call came from the site). `<Number machineDetection>` asks Twilio whether a
 * person or a voicemail box picked up the owner's leg, which is how a call is
 * logged as `voicemail` without this app recording anything. The dial's
 * `action` reports how the forward ended.
 *
 * Recording: only when the owner turned it on. The notice is spoken to the
 * caller first, then the dial records from the moment the owner answers.
 * With recording off there is no `<Say>` and no `record` attribute.
 */

const XML_ESC: Readonly<Record<string, string>> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" };
const x = (s: string) => s.replace(/[&<>"']/g, (c) => XML_ESC[c]!);

const HEAD = '<?xml version="1.0" encoding="UTF-8"?>';

/** Seconds the owner's phone rings before the call counts as missed. */
export const DIAL_TIMEOUT_SECONDS = 20;

export interface ForwardTwiml {
  readonly forwardTo: E164;
  readonly callerId: E164;
  /** Where Twilio posts the dial's outcome. */
  readonly dialActionUrl: string;
  /** Where Twilio posts whether a person or a machine answered the owner's leg. */
  readonly amdCallbackUrl: string;
  /** The notice spoken before a recorded call; null when recording is off. */
  readonly recordingNotice: string | null;
}

export function forwardTwiml(args: ForwardTwiml): string {
  if (!isE164(args.forwardTo) || !isE164(args.callerId)) throw new Error("forwardTwiml: numbers must be E.164");
  const record = args.recordingNotice !== null;
  const say = record ? `<Say>${x(args.recordingNotice!)}</Say>` : "";
  const dialAttrs = [
    `callerId="${args.callerId}"`,
    `timeout="${DIAL_TIMEOUT_SECONDS}"`,
    `action="${x(args.dialActionUrl)}"`,
    'method="POST"',
    ...(record ? ['record="record-from-answer-dual"'] : []),
  ].join(" ");
  const numberAttrs = [
    'machineDetection="Enable"',
    `amdStatusCallback="${x(args.amdCallbackUrl)}"`,
    'amdStatusCallbackMethod="POST"',
  ].join(" ");
  return `${HEAD}<Response>${say}<Dial ${dialAttrs}><Number ${numberAttrs}>${args.forwardTo}</Number></Dial></Response>`;
}

/** A call to a number we do not serve, or while the feature is off at the tenant: refused, never forwarded. */
export function rejectTwiml(): string {
  return `${HEAD}<Response><Reject/></Response>`;
}

/** The end of a forwarded call. */
export function hangupTwiml(): string {
  return `${HEAD}<Response><Hangup/></Response>`;
}

/** An empty answer, for a status callback that needs no instructions. */
export function emptyTwiml(): string {
  return `${HEAD}<Response/>`;
}

/**
 * A bare forward: the call rings the owner's own phone with nothing logged,
 * detected or recorded, and no callback. For a tracking number whose tenant is
 * no longer on a plan that tracks calls, or whose plan cannot be read: a
 * customer calling a number printed on the site still reaches the business,
 * and is never dropped.
 */
export function plainForwardTwiml(args: { readonly forwardTo: E164; readonly callerId: E164 }): string {
  if (!isE164(args.forwardTo) || !isE164(args.callerId)) throw new Error("plainForwardTwiml: numbers must be E.164");
  return `${HEAD}<Response><Dial callerId="${args.callerId}" timeout="${DIAL_TIMEOUT_SECONDS}">${args.forwardTo}</Dial></Response>`;
}
