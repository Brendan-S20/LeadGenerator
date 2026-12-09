/**
 * Outbound email provider types. INV-8, INV-25.
 *
 * INV-8 SEPARATION, ABSOLUTE. This tree (`providers/outbound/`) and the
 * transactional tree (`providers/email/`) are two different systems on two
 * different providers and two different sets of sending domains. Neither
 * imports the other, no cold template ever lands in `email/`, and no
 * transactional template ever lands here. `separation.test.ts` reads both
 * directories' import graphs and fails the suite on any crossing; that test
 * is the lint rule ADR-0005 promises.
 *
 * `SuppressionGate` is declared here, fixed by the queen's sprint contract
 * (2026-09-23-j): the platform-engineer's append-only suppression store
 * implements it, and the provider cannot be built without one.
 */

import type { OutboundTemplateName } from "./templates";

/**
 * The suppression list, as the send path sees it. The implementation owns
 * storage; this module owns the rule that it is asked, on the normalized
 * recipient, immediately before every hand-off to a sender.
 *
 * `email` is always already normalized by `normalizeEmail` when `send()`
 * calls this. An implementation should normalize again on its own reads and
 * writes anyway, because the unsubscribe endpoint writes through it too.
 */
export interface SuppressionGate {
  isSuppressed(email: string): Promise<boolean>;
}

/**
 * Where the recipient address came from, declared per send so the INV-8
 * acceptable-use question ("is this a purchased list, scraped contact
 * data?") stays answerable for every message. Closed on purpose: there is
 * no `"unknown"`, and a list row whose origin nobody can name cannot be
 * mailed. Adding a member is a compliance-officer review, not a code edit.
 *
 * - `owner_provided`: the owner gave us the address (the interest form, a
 *   reply, a call they initiated).
 * - `own_site_crawl`: published on the business's own website, found by the
 *   INV-23 crawler. Never a directory, never Maps (INV-22).
 * - `operator_verified`: an operator confirmed it by hand against a source
 *   with read, recorded terms (the fresh-prospecting conditions in docs/03).
 * - `owner_customer`: a past customer of a business we serve, added by that
 *   business's owner in /account with the owner's statement that the person
 *   was a real customer (issue #65, review requests only). Never a purchased
 *   or scraped list: the owner types or uploads each address.
 */
export const RECIPIENT_SOURCES = ["owner_provided", "own_site_crawl", "operator_verified", "owner_customer"] as const;

export type RecipientSource = (typeof RECIPIENT_SOURCES)[number];

const RECIPIENT_SOURCE_SET: ReadonlySet<string> = new Set<string>(RECIPIENT_SOURCES);

/** Runtime half of the closed enum, for a value that crossed an untyped boundary. */
export function isRecipientSource(value: unknown): value is RecipientSource {
  return typeof value === "string" && RECIPIENT_SOURCE_SET.has(value);
}

/**
 * Who the message says it is from. INV-25, 15 U.S.C. 7704(a)(1): the from
 * name names The North or CustomerReady, and reply-to is a mailbox a person
 * reads. `composeOutbound` refuses a sender that does not name us.
 */
export interface SenderIdentity {
  readonly fromName: string;
  readonly fromAddress: string;
  readonly replyTo: string;
}

/**
 * The three CAN-SPAM elements INV-25 enforcement item 2 requires, assembled
 * by `composeOutbound` and never by a template. A message without all three
 * cannot be constructed.
 */
export interface RequiredFooter {
  /**
   * 7704(a)(5)(A)(i): clear and conspicuous identification as an
   * advertisement. Per template, from the template's own `disclosure`; the
   * composer refuses one that does not say "advertisement" and name us.
   */
  readonly adDisclosure: string;
  /** 7704(a)(5)(A)(iii): a valid physical postal address, from OUTBOUND_POSTAL_ADDRESS. */
  readonly postalAddress: string;
  /**
   * The business's own postal address, on a message sent for a business
   * (issue #65): it is the CAN-SPAM sender. Absent on our own messages.
   */
  readonly businessAddress?: string;
  /** 7704(a)(3)(A): the opt-out mechanism, HMAC-tokened, never expiring. */
  readonly unsubscribeUrl: string;
}

/**
 * Outbound copy belongs to growth. A template whose words have not been
 * through growth review is `placeholder_pending_growth_review`, and a live
 * transport refuses it; only the fake will carry it.
 */
export type CopyStatus = "placeholder_pending_growth_review" | "approved";

declare const composedBrand: unique symbol;

/**
 * A fully assembled outbound message. The brand makes an object literal of
 * this type unspellable outside `composeOutbound`, and `send()` also checks
 * at runtime that the exact object was produced by the composer, so a cast,
 * a spread copy, or a deserialized queue row is refused. Queue the template
 * input, never the message: compose at send time.
 *
 * There is no raw-html path. `html` and `text` are rendered by the composer
 * from the template's structured blocks, with every value escaped.
 */
export interface OutboundMessage {
  readonly [composedBrand]: true;
  readonly template: OutboundTemplateName;
  /** Always normalized (trimmed, lowercased). */
  readonly to: string;
  readonly sender: SenderIdentity;
  readonly subject: string;
  readonly text: string;
  readonly html: string;
  readonly footer: RequiredFooter;
  /**
   * RFC 8058 one-click: a mail client POSTs `List-Unsubscribe=One-Click` to
   * the same URL, which `/api/unsubscribe` accepts without a page.
   */
  readonly headers: { readonly "List-Unsubscribe": string; readonly "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" };
  readonly copyStatus: CopyStatus;
}

/**
 * What `send()` resolves to. A suppressed recipient is a refusal, not an
 * error: it resolves, it does not throw, and TypeScript makes the caller
 * look at `sent` before it can read a `messageId`. Infrastructure failures
 * throw `OutboundError`.
 */
export type OutboundSendResult =
  | { readonly sent: true; readonly messageId: string }
  | { readonly sent: false; readonly reason: "suppressed" };

/**
 * The business a send is about, as INV-10 SG1 needs it: the record's sample
 * flag. The shape is structural so this tree never imports the site schema.
 * A sample carries `sample: true` by construction (`SampleBusinessFacts` will
 * not load one without it) and `send()` refuses it before anything else
 * happens.
 *
 * Required, and a boolean (docs/03 INV-10, sprint kk3, condition O-SG1): an
 * optional flag let `prospect: {}` compile and pass, which left the refusal
 * resting on the caller. Now `{}` does not compile, a live transport refuses
 * any prospect whose flag is not a boolean at runtime (the belt for a cast),
 * and `send-sites.test.ts` pins that every non-test send passes a value read
 * from the store, never a literal. A real record's stored `BusinessFacts`
 * leave the flag absent, so the store read that feeds a send must carry it
 * as a boolean (the owner of that read decides where; see the journal).
 */
export interface OutboundProspect {
  readonly sample: boolean;
}

export interface OutboundSendArgs {
  readonly message: OutboundMessage;
  readonly recipientSource: RecipientSource;
  /** Required: every send names the prospect it is about, so a sample is refused (docs/03 INV-10, SG1). */
  readonly prospect: OutboundProspect;
}

/**
 * The outbound provider. Every implementation is built by
 * `createOutboundEmailProvider` (`./send`), which requires a
 * `SuppressionGate` and owns the check, so no adapter can skip it: the gate
 * sits in the shared send path, and an adapter is only ever a transport
 * behind it.
 */
export interface OutboundEmailProvider {
  readonly kind: "outbound";
  /** The transport's `live`, so a caller that claims before sending can see an unapproved-copy refusal coming. */
  readonly live: boolean;
  send(args: OutboundSendArgs): Promise<OutboundSendResult>;
}

/**
 * What an adapter implements. Deliberately not exported from `./index`: a
 * transport has no suppression check of its own, so the only way to reach
 * one is through `createOutboundEmailProvider`, which wraps it in the gate.
 */
export interface OutboundTransport {
  readonly name: string;
  /** True for anything that can put mail in a real inbox. A live transport refuses placeholder copy. */
  readonly live: boolean;
  deliver(message: OutboundMessage, context: { readonly recipientSource: RecipientSource }): Promise<{ messageId: string }>;
}
