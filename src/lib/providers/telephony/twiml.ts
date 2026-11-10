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

/**
 * A plain forward to the owner's real phone: no recording, no notice, no
 * machine detection, no dial callback, so nothing is logged and no text is
 * offered. For a number whose tenant is no longer on a plan that tracks
 * calls (a downgrade or cancel), or whose plan cannot be read: the caller
 * still reaches the business and the call is never dropped.
 */
export function passthroughForwardTwiml(args: { readonly forwardTo: E164; readonly callerId: E164 }): string {
  if (!isE164(args.forwardTo) || !isE164(args.callerId)) throw new Error("passthroughForwardTwiml: numbers must be E.164");
  return `${HEAD}<Response><Dial callerId="${args.callerId}">${args.forwardTo}</Dial></Response>`;
}

/** A call to a number we do not serve: refused. Only when there is no owner phone to forward to. */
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
 * Issue #12: after a missed call, offer the caller one text. Twilio speaks
 * the prompt and waits for one key; the keypress posts to `actionUrl`. A
 * caller who presses nothing hears nothing more and the call ends. The
 * keypress is the caller's consent to that one text (issue #12, Oct 24
 * comment: "press 1 to get a text").
 */
export function textBackOfferTwiml(args: { readonly prompt: string; readonly actionUrl: string }): string {
  if (!/^https:\/\//.test(args.actionUrl)) throw new Error("textBackOfferTwiml: action must be https");
  return `${HEAD}<Response><Gather input="dtmf" numDigits="1" timeout="6" action="${x(args.actionUrl)}" method="POST"><Say>${x(args.prompt)}</Say></Gather><Hangup/></Response>`;
}

/** Says one line and hangs up: the answer to the caller's keypress. */
export function sayHangupTwiml(line: string): string {
  return `${HEAD}<Response><Say>${x(line)}</Say><Hangup/></Response>`;
}

/**
 * Issue #12: a reply to an inbound text, sent back in the webhook answer
 * (STOP confirmation, HELP). Twilio sends it from the number that was texted.
 */
export function messageTwiml(body: string): string {
  return `${HEAD}<Response><Message>${x(body)}</Message></Response>`;
}
