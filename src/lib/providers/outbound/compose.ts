/**
 * The only constructor of an `OutboundMessage`. INV-25 enforcement item 2:
 * the advertisement disclosure, the physical postal address and the
 * unsubscribe link are assembled here, never authored by a template, and a
 * message that lacks any of the three fails to construct.
 *
 * Construction refuses, with a typed `OutboundError`, when:
 *   - OUTBOUND_POSTAL_ADDRESS is unset, blank, a placeholder, or has no ZIP
 *     (INV-25: "A placeholder in a template is a failed build, not a TODO");
 *   - no unsubscribe token function is supplied, or it returns nothing usable;
 *   - the recipient has no usable address shape;
 *   - the sender does not name The North or CustomerReady (7704(a)(1));
 *   - the rendered text or HTML does not contain all three footer elements,
 *     which is a belt on top of the braces, checked on every message.
 *
 * Every composed message is frozen and remembered in a module-private
 * WeakSet. `send()` refuses any object not in it, so a cast, a spread copy
 * with the footer edited out, or a message rebuilt from a queue row cannot
 * be sent. Queue the template input and compose at send time.
 */

import { OutboundError } from "./errors";
import { normalizeEmail } from "./normalize";
import {
  AD_DISCLOSURE,
  OUTBOUND_TEMPLATES,
  isOutboundTemplateName,
  type BodyBlock,
  type OutboundTemplateInput,
} from "./templates";
import type { CopyStatus, OutboundMessage, RequiredFooter, SenderIdentity } from "./types";
import { assertLinkOrigin, buildUnsubscribeUrl } from "./unsubscribe";

export const POSTAL_ADDRESS_ENV = "OUTBOUND_POSTAL_ADDRESS";

export interface ComposeDeps {
  /**
   * HMAC over the normalized address with OUTBOUND_UNSUBSCRIBE_SECRET, per the
   * sprint contract. Injected so this module never holds the secret; the
   * platform's unsubscribe endpoint verifies with the same function's twin.
   */
  readonly unsubscribeToken: (normalizedEmail: string) => string | Promise<string>;
  /** Origin the unsubscribe endpoint is served from. https, or http on localhost. */
  readonly unsubscribeOrigin: string;
  /** Defaults to `process.env`. Injected so a test can prove the unset case. */
  readonly env?: Readonly<Record<string, string | undefined>>;
}

const composed = new WeakSet<object>();

/** True only for the exact object `composeOutbound` returned. */
export function isComposed(value: unknown): value is OutboundMessage {
  return typeof value === "object" && value !== null && composed.has(value);
}

const PLACEHOLDER_ADDRESS =
  /\b(todo|tbd|tba|placeholder|lorem|ipsum|example|sample|fixme|changeme|x{3,}|n\/a)\b|123 main|[<>[\]{}]/i;
const ZIP = /\b\d{5}(?:-\d{4})?\b/;
const ADDRESS_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const LINE_BREAK = /[\r\n]/;
const NAMES_US = /\b(customerready|the north)\b/i;
const IMPLIED_REPLY = /^\s*(re|fw|fwd)\s*:/i;

/**
 * Reads and checks the postal address. Throws `not_configured` rather than
 * returning a default: there is no default postal address, and there is no
 * build of a commercial message without one. Brendan supplies it.
 */
export function readPostalAddress(env: Readonly<Record<string, string | undefined>> = process.env): string {
  const raw = env[POSTAL_ADDRESS_ENV];
  if (raw === undefined || raw.trim() === "") {
    throw new OutboundError("not_configured", `${POSTAL_ADDRESS_ENV} is unset; no outbound message can be built without a physical postal address (INV-25)`);
  }
  const value = raw.trim().replace(/\s+/g, " ");
  if (PLACEHOLDER_ADDRESS.test(value)) {
    throw new OutboundError("not_configured", `${POSTAL_ADDRESS_ENV} looks like a placeholder; INV-25 treats that as a failed build`);
  }
  if (!ZIP.test(value)) {
    throw new OutboundError("not_configured", `${POSTAL_ADDRESS_ENV} has no ZIP code; a valid physical postal address is required (INV-25)`);
  }
  return value;
}

function checkSender(sender: SenderIdentity | undefined): SenderIdentity {
  if (!sender) throw new OutboundError("invalid_request", "the sender identity block is required");
  const fromName = String(sender.fromName ?? "").trim();
  const fromAddress = normalizeEmail(String(sender.fromAddress ?? ""));
  const replyTo = normalizeEmail(String(sender.replyTo ?? ""));
  for (const v of [fromName, fromAddress, replyTo]) {
    if (LINE_BREAK.test(v)) throw new OutboundError("invalid_request", "sender fields may not contain line breaks");
  }
  if (!NAMES_US.test(fromName)) {
    throw new OutboundError("invalid_request", "the from name must name The North or CustomerReady (INV-25, 7704(a)(1))");
  }
  if (!ADDRESS_SHAPE.test(fromAddress) || !ADDRESS_SHAPE.test(replyTo)) {
    throw new OutboundError("invalid_request", "the sender needs a from address and a reply-to address a person reads");
  }
  return Object.freeze({ fromName, fromAddress, replyTo });
}

function checkLink(href: string, what: string): string {
  try {
    assertLinkOrigin(href);
    return new URL(href).toString();
  } catch {
    throw new OutboundError("invalid_request", `${what} must be an absolute https URL`);
  }
}

interface Rendered {
  readonly subject: string;
  readonly blocks: readonly BodyBlock[];
  readonly copyStatus: CopyStatus;
  readonly sender: SenderIdentity;
}

function renderTemplate(input: OutboundTemplateInput): Rendered {
  switch (input.template) {
    case "preview_invite": {
      const sender = checkSender(input.data?.sender);
      const previewUrl = checkLink(String(input.data?.previewUrl ?? ""), "previewUrl");
      const data = { previewUrl, sender };
      const def = OUTBOUND_TEMPLATES.preview_invite;
      return { subject: def.subject(data), blocks: def.body(data), copyStatus: def.copyStatus, sender };
    }
    default: {
      const unreachable: never = input.template;
      throw new OutboundError("unknown_template", `Unknown outbound template: ${String(unreachable)}`);
    }
  }
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function renderText(blocks: readonly BodyBlock[], footer: RequiredFooter): string {
  const body = blocks.map((b) => (b.kind === "paragraph" ? b.text : `${b.label}: ${b.href}`));
  const foot = [footer.adDisclosure, footer.postalAddress, `Unsubscribe: ${footer.unsubscribeUrl}`];
  return [...body, "--", ...foot].join("\n\n") + "\n";
}

function renderHtml(blocks: readonly BodyBlock[], footer: RequiredFooter): string {
  const body = blocks.map((b) =>
    b.kind === "paragraph"
      ? `<p>${escapeHtml(b.text)}</p>`
      : `<p><a href="${escapeHtml(b.href)}">${escapeHtml(b.label)}</a></p>`,
  );
  const foot = [
    `<p>${escapeHtml(footer.adDisclosure)}</p>`,
    `<p>${escapeHtml(footer.postalAddress)}</p>`,
    `<p><a href="${escapeHtml(footer.unsubscribeUrl)}">Unsubscribe</a> ${escapeHtml(footer.unsubscribeUrl)}</p>`,
  ];
  return [
    "<!doctype html>",
    '<html><body style="font-family:Arial,Helvetica,sans-serif;font-size:16px;line-height:1.5;color:#1a1a1a">',
    ...body,
    '<hr style="border:0;border-top:1px solid #cccccc">',
    '<div style="font-size:14px;color:#444444">',
    ...foot,
    "</div>",
    "</body></html>",
  ].join("\n");
}

export async function composeOutbound(input: OutboundTemplateInput, deps: ComposeDeps): Promise<OutboundMessage> {
  if (!deps || typeof deps.unsubscribeToken !== "function") {
    throw new OutboundError("not_configured", "an unsubscribe token function is required to build any outbound message");
  }
  const postalAddress = readPostalAddress(deps.env ?? process.env);

  if (!input || !isOutboundTemplateName(input.template)) {
    throw new OutboundError("unknown_template", `Unknown outbound template: ${String(input?.template)}`);
  }

  const to = normalizeEmail(String(input.to ?? ""));
  if (!ADDRESS_SHAPE.test(to)) {
    throw new OutboundError("invalid_request", "the recipient needs a usable email address");
  }

  const rendered = renderTemplate(input);
  if (LINE_BREAK.test(rendered.subject) || IMPLIED_REPLY.test(rendered.subject)) {
    throw new OutboundError("invalid_request", "a subject may not carry a line break or imply prior correspondence (INV-25)");
  }

  let token: unknown;
  try {
    token = await deps.unsubscribeToken(to);
  } catch (cause) {
    throw new OutboundError("not_configured", "the unsubscribe token function failed", { cause });
  }
  if (typeof token !== "string" || token.length < 16 || /\s/.test(token) || token.toLowerCase().includes(to)) {
    throw new OutboundError("not_configured", "the unsubscribe token function returned no usable token");
  }

  let unsubscribeUrl: string;
  try {
    unsubscribeUrl = buildUnsubscribeUrl({ origin: deps.unsubscribeOrigin, normalizedEmail: to, token });
  } catch (cause) {
    throw new OutboundError("not_configured", "unsubscribeOrigin must be an https origin", { cause });
  }

  const footer: RequiredFooter = Object.freeze({ adDisclosure: AD_DISCLOSURE, postalAddress, unsubscribeUrl });
  const text = renderText(rendered.blocks, footer);
  const html = renderHtml(rendered.blocks, footer);

  for (const element of [footer.adDisclosure, footer.postalAddress, footer.unsubscribeUrl]) {
    if (!element || !text.includes(element) || !html.includes(escapeHtml(element))) {
      throw new OutboundError("invalid_request", "a required footer element did not render; refusing to construct the message");
    }
  }

  const message = Object.freeze({
    template: input.template,
    to,
    sender: rendered.sender,
    subject: rendered.subject,
    text,
    html,
    footer,
    headers: Object.freeze({
      "List-Unsubscribe": `<${unsubscribeUrl}>`,
      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" as const,
    }),
    copyStatus: rendered.copyStatus,
  }) as unknown as OutboundMessage;

  composed.add(message);
  return message;
}
