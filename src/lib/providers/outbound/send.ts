/**
 * The shared send path. INV-25 enforcement item 1: the suppression check
 * lives here, inside `send()`, immediately before the hand-off to a
 * transport, and every outbound provider (the fake today, a real adapter
 * later) is built by this one function. An adapter is only ever a
 * `OutboundTransport` behind it, so no adapter can skip the check, and there
 * is no constructor without a gate.
 *
 * Order inside `send()`, each step refusing before the next:
 *   0. a sample record is refused (docs/03 INV-10, ruling 2026-09-29, SG1):
 *      `refuseSample` on the prospect's facts throws `SampleRecordRefusal`
 *      before any check, any suppression read and any transport call. Only
 *      pure derivations for the log line run ahead of it;
 *   1. the message was produced by `composeOutbound` (footer guaranteed);
 *   2. the recipient source is a member of the closed enum;
 *   2b. `owner_customer` pairs with the review templates and nothing else
 *      (compliance ruling on #65): a customer list never feeds a pitch;
 *   3. the recipient is normalized and has an address shape;
 *   4. a live transport only carries a send that names its prospect with a
 *      boolean sample flag (the type requires one; this is the runtime belt
 *      for a cast, so a real inbox never gets mail step 0 could not see, and
 *      `{}` or a flagless record is refused, O-SG1), and only growth-approved
 *      copy;
 *   5. the gate is asked about the normalized address, with a deadline, and
 *      any answer other than a plain `false` stops the send. `true` resolves
 *      to the typed refusal; a throw, a timeout, or a non-boolean throws
 *      `suppression_unavailable`. Fail closed, always;
 *   6. only then, the transport delivers, with a deadline.
 */

import { isSampleRecord, refuseSample } from "@/lib/schemas/sample";
import { isComposed } from "./compose";
import { OutboundError, isOutboundError, type OutboundErrorKind } from "./errors";
import { defaultOutboundLogger, outboundDomainOf, type OutboundLogger, type OutboundOutcome } from "./log";
import { normalizeEmail } from "./normalize";
import { isOutboundTemplateName } from "./templates";
import {
  isRecipientSource,
  type OutboundEmailProvider,
  type OutboundSendArgs,
  type OutboundSendResult,
  type OutboundTransport,
  type SuppressionGate,
} from "./types";

export const DEFAULT_GATE_TIMEOUT_MS = 5_000;
export const DEFAULT_DELIVER_TIMEOUT_MS = 15_000;

export interface OutboundProviderOptions {
  /** Required. There is no way to build a provider without one. */
  readonly gate: SuppressionGate;
  readonly transport: OutboundTransport;
  readonly logger?: OutboundLogger;
  readonly gateTimeoutMs?: number;
  readonly deliverTimeoutMs?: number;
}

const ADDRESS_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function withTimeout<T>(work: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new OutboundError("timeout", `${what} exceeded ${ms}ms`)), ms);
  });
  return Promise.race([work, deadline]).finally(() => clearTimeout(timer));
}

/** O-SG1: an object whose `sample` is `true` or `false`. Absent, null, a string or a number is not a flag. */
function hasBooleanSampleFlag(prospect: unknown): boolean {
  return typeof prospect === "object" && prospect !== null && typeof (prospect as { sample?: unknown }).sample === "boolean";
}

export function createOutboundEmailProvider(options: OutboundProviderOptions): OutboundEmailProvider {
  const gate = options?.gate as SuppressionGate | null | undefined;
  if (!gate || typeof gate.isSuppressed !== "function") {
    throw new OutboundError("not_configured", "an outbound provider cannot be built without a SuppressionGate (INV-25)");
  }
  const transport = options.transport;
  if (!transport || typeof transport.deliver !== "function") {
    throw new OutboundError("not_configured", "an outbound provider needs a transport");
  }
  const log = options.logger ?? defaultOutboundLogger;
  const gateTimeoutMs = options.gateTimeoutMs ?? DEFAULT_GATE_TIMEOUT_MS;
  const deliverTimeoutMs = options.deliverTimeoutMs ?? DEFAULT_DELIVER_TIMEOUT_MS;

  return {
    kind: "outbound",
    live: transport.live,

    async send(args: OutboundSendArgs): Promise<OutboundSendResult> {
      const message = args?.message;
      const rawTo = isComposed(message) ? message.to : "";
      const to = normalizeEmail(rawTo);
      const source = isRecipientSource(args?.recipientSource) ? args.recipientSource : "invalid";
      const template = isComposed(message) && isOutboundTemplateName(message.template) ? message.template : "unknown";

      const record = (outcome: OutboundOutcome, errorKind?: OutboundErrorKind) =>
        log({
          template,
          toDomain: outboundDomainOf(to),
          recipientSource: source,
          transport: transport.name,
          at: new Date().toISOString(),
          outcome,
          ...(errorKind ? { errorKind } : {}),
        });
      const fail = (kind: OutboundErrorKind, text: string, cause?: unknown): never => {
        record("failed", kind);
        throw new OutboundError(kind, text, cause === undefined ? {} : { cause });
      };

      // Step 0, SG1. The flag, not the slug: every sample's facts carry it
      // (SampleBusinessFacts refuses to load one without it) and saveProspect
      // refuses a sample's slug, so no stored prospect is a sample without it.
      const prospect = args?.prospect;
      if (isSampleRecord(prospect)) record("refused_sample");
      refuseSample(prospect, "outbound");

      if (!isComposed(message)) {
        return fail("not_composed", "outbound messages must be built by composeOutbound; this one was not");
      }
      if (source === "invalid") {
        return fail("invalid_request", "recipientSource must be owner_provided, own_site_crawl, operator_verified, or owner_customer");
      }
      // Compliance ruling on #65: an owner's customer list feeds the review templates and nothing else.
      if ((source === "owner_customer") !== (message.template === "review_request" || message.template === "review_reminder")) {
        return fail("invalid_request", "owner_customer addresses take the review request templates only, and those templates take only owner_customer addresses");
      }
      if (!ADDRESS_SHAPE.test(to)) {
        return fail("invalid_request", "the recipient needs a usable email address");
      }
      if (transport.live && !hasBooleanSampleFlag(prospect)) {
        return fail("invalid_request", "a live send names its prospect with a boolean sample flag, so a sample can be refused (INV-10 SG1, O-SG1)");
      }
      if (transport.live && message.copyStatus !== "approved") {
        return fail("copy_not_approved", "this template's copy is placeholder pending growth review; a live transport will not carry it");
      }

      let suppressed: unknown;
      try {
        suppressed = await withTimeout(Promise.resolve().then(() => gate.isSuppressed(to)), gateTimeoutMs, "suppression check");
      } catch (cause) {
        return fail("suppression_unavailable", "the suppression check did not answer; nothing was sent", cause);
      }
      if (suppressed === true) {
        record("refused_suppressed");
        return { sent: false, reason: "suppressed" };
      }
      if (suppressed !== false) {
        return fail("suppression_unavailable", "the suppression check answered with something other than a boolean; nothing was sent");
      }

      try {
        const { messageId } = await withTimeout(
          Promise.resolve().then(() => transport.deliver(message, { recipientSource: source })),
          deliverTimeoutMs,
          "delivery",
        );
        record("sent");
        return { sent: true, messageId };
      } catch (cause) {
        if (isOutboundError(cause)) {
          record("failed", cause.kind);
          throw cause;
        }
        return fail("transport", "delivery failed", cause);
      }
    },
  };
}
