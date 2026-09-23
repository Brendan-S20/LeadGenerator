/**
 * Fake outbound provider. Settles instantly and writes to
 * `data/outbound-outbox/` instead of sending. It is a transport behind
 * `createOutboundEmailProvider`, the same shared send path a real adapter
 * will use, so it honors the suppression gate exactly as a real one would:
 * the check is not the adapter's to implement or to forget.
 *
 * `live: false`, so it will carry placeholder copy; a real transport will not.
 */

import { OutboundError } from "./errors";
import type { OutboundLogger } from "./log";
import { writeOutboundOutbox, type OutboundOutboxOptions } from "./outbox";
import { createOutboundEmailProvider } from "./send";
import type { OutboundEmailProvider, OutboundTransport, SuppressionGate } from "./types";

export interface FakeOutboundOptions {
  /** Required, as on every outbound provider. */
  readonly gate: SuppressionGate;
  readonly logger?: OutboundLogger;
  readonly outbox?: OutboundOutboxOptions;
  readonly gateTimeoutMs?: number;
}

export function fakeOutboundEmailProvider(options: FakeOutboundOptions): OutboundEmailProvider {
  const transport: OutboundTransport = {
    name: "fake",
    live: false,
    async deliver(message, context) {
      try {
        const { messageId } = writeOutboundOutbox(message, context.recipientSource, options?.outbox);
        return { messageId };
      } catch (cause) {
        throw new OutboundError("outbox_write_failed", "Could not write the dev outbound outbox file", { cause });
      }
    },
  };

  return createOutboundEmailProvider({
    gate: options?.gate,
    transport,
    ...(options?.logger ? { logger: options.logger } : {}),
    ...(options?.gateTimeoutMs !== undefined ? { gateTimeoutMs: options.gateTimeoutMs } : {}),
  });
}
