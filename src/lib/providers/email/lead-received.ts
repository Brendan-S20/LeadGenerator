/**
 * The owner's `lead_received` email, version 1 (LF3, docs/03 ruling
 * 2026-10-01, sprint ll1, Part 2). A visitor sent a quote request through the
 * owner's live site form; this tells the owner, at his account address only.
 *
 * THE WORDS ARE PINNED (docs/03, ruling 2026-10-01, sprint ll3, "The email's
 * words"). `LEAD_RECEIVED_LINES` holds them, and `lead-received.test.ts`
 * reads the ruling and holds the two equal, character for character.
 * `LEAD_RECEIVED_APPROVED` flipped true in sprint ll5 on the ruling's three
 * conditions (the defanging below, the owner's request list, this text).
 * Were it false, every send would refuse with `notice_unapproved`
 * (`./validate.ts`), in the fake and over SMTP alike; that branch stays proven
 * by `lead-received-unapproved.test.ts`. Nothing sends while the form is off.
 *
 * THE REQUEST LIST LINE. "See your requests in your account:" and the link are
 * true only once the owner's account page lists the requests (ll2 condition
 * 5). Until `LEAD_RECEIVED_REQUEST_LIST_LIVE` flips, those last two lines
 * come off and the email carries no link at all.
 *
 * DEFANGING (ll3's condition). Mail clients turn plain-text URLs into links,
 * and the owner trusts our sender. In every field the requester typed (name,
 * phone, the email as shown in the body, the extras, the message),
 * `https://` becomes `hxxps://`, `http://` becomes `hxxp://`, and each dot in
 * a domain becomes `[.]`. The requester's email stays unchanged as the
 * Reply-To header, which no client renders as a link.
 *
 * ESCAPING. The visitor's words are data, never layout. A one-line field loses
 * every control, line or paragraph separator and bidirectional override, and
 * its whitespace runs collapse to one space. The message keeps its line breaks
 * and every line is quoted with "> ", so no line a visitor types can pass for
 * one of ours (the first line, a label, the account link). The subject is
 * fixed and carries nothing the visitor typed.
 *
 * THE LINK. At most one, and only with the request list line: the owner's
 * account page, `LEAD_RECEIVED_ACCOUNT_PATH`, with no query, fragment or
 * credentials, so no `/u/`, `?k=` or tokened link can be built (the B2 rule).
 *
 * REPLY-TO. The requester's email, trimmed, only when it is one plain address.
 * Otherwise none. The message never goes to it: `to` is the owner's account
 * address, and the gate refuses a `to` equal to the requester's address.
 */

import { LEAD_EXTRA_FIELDS, LEAD_FIELD_SPECS } from "@/lib/schemas/lead";
import {
  CUSTOM_ORDER_FIELD_KEYS,
  CUSTOM_ORDER_FIELD_SPECS,
  CUSTOM_ORDER_FILE_COUNT_KEY,
  CUSTOM_ORDER_FILE_COUNT_LABEL,
  CUSTOM_ORDER_MAX_FILES,
} from "@/lib/schemas/custom-order";
import type { TransactionalEmail } from "../types";
import { supportReplyToOf } from "./support-inbox";
import { isSingleAddress, type EmailMessage, type LeadReceivedEmailData } from "./templates";

export const LEAD_RECEIVED_VERSION = 1 as const;

/**
 * Compliance's approval to send. False until the ll3 conditions hold
 * (defanging, the owner's request list, the pinned text) and the form may go
 * live (LF1 to LF10).
 */
export const LEAD_RECEIVED_APPROVED = true;

/**
 * Whether the owner's account page lists the requests (ll2 condition 5).
 * The platform flips it when that list ships; until then the email's last two
 * lines ("See your requests in your account:" and the link) come off.
 */
export const LEAD_RECEIVED_REQUEST_LIST_LIVE = true;

/** The one link the email carries: the owner's account page. */
export const LEAD_RECEIVED_ACCOUNT_PATH = "/account";

/** The ll3 pins, verbatim. `{business}` is the business name on record. */
export const LEAD_RECEIVED_LINES = Object.freeze({
  subject: "New quote request from your website",
  first: "This came from the quote form on your website.",
  business: "{business} got this request.",
  replyGiven: "If you reply to this email, your reply goes to the email address they gave.",
  replyNone: "They did not give an email address we can reply to. Call or text the number above.",
  requestList: "See your requests in your account:",
});

/** LF3's fixed first line. */
export const LEAD_RECEIVED_FIRST_LINE = LEAD_RECEIVED_LINES.first;

export const LEAD_RECEIVED_SUBJECT = LEAD_RECEIVED_LINES.subject;

const SLUG = /^[a-z0-9][a-z0-9-]{0,61}[a-z0-9]$/;

/** Controls, line and paragraph separators, and bidirectional overrides and isolates. */
const UNSAFE = /[\u0000-\u001f\u007f-\u009f\u200e\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g;

/** One line of visitor text: no control or direction character, whitespace runs collapsed, trimmed. */
export function oneLine(value: string): string {
  return value.replace(UNSAFE, " ").replace(/\s+/g, " ").trim();
}

/** Any dot (or full-width or ideographic dot) between a letter or digit and a label that has a letter: a dot in a domain. */
const DOMAIN_DOT = /(?<=[\p{L}\p{N}-])[.\u3002\uff0e\uff61](?=[\p{L}\p{N}-]*\p{L})/gu;

/**
 * Domain endings written in Chinese, Japanese or Korean, from IANA's list
 * (https://data.iana.org/TLD/tlds-alpha-by-domain.txt, version 2026122400,
 * the XN-- entries decoded).
 */
const CJK_ENDINGS = new Set(
  (
    "セール 佛山 慈善 集团 在线 한국 点看 八卦 公益 公司 香格里拉 网站 移动 我爱你 联通 时尚 微博 淡马锡 ファッション ストア アマゾン 삼성 商标 商店 商城 " +
    "ポイント 新闻 家電 中文网 中信 中国 中國 娱乐 谷歌 電訊盈科 购物 クラウド 通販 网店 餐厅 网络 香港 亚马逊 食品 飞利浦 台湾 台灣 手机 澳門 닷컴 " +
    "政府 机构 组织机构 健康 招聘 大拿 みんな グーグル 世界 書籍 网址 닷넷 コム 天主教 游戏 企业 信息 嘉里大酒店 嘉里 广东 新加坡 政务"
  ).split(" "),
);

/** The label that starts here, with the invisible characters a browser drops from an address. */
const LABEL = /[\p{L}\p{M}\p{N}\p{So}\p{Default_Ignorable_Code_Point}-]*/uy;
const INVISIBLE = /\p{Default_Ignorable_Code_Point}/gu;
const CJK_OR_DIGIT_START = /^[\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}\p{scx=Hangul}\p{N}]/u;

/**
 * 。 and ｡ are dots to a browser and full stops in Chinese and Japanese. One is
 * left as typed only between sentences: the text after it starts in Chinese,
 * Japanese, Korean or with a digit, is not a domain ending, and it does not
 * follow "www". Anything else stays a dot in an address.
 */
function isFullStop(text: string, at: number): boolean {
  if (text[at] !== "\u3002" && text[at] !== "\uff61") return false;
  if (/[w\uff57]{3}$/i.test(text.slice(Math.max(0, at - 3), at))) return false;
  LABEL.lastIndex = at + 1;
  // Read the label as a browser does: look-alike letters folded, invisible characters dropped.
  const label = (LABEL.exec(text)?.[0] ?? "").replace(INVISIBLE, "").normalize("NFKC");
  return CJK_OR_DIGIT_START.test(label) && !CJK_ENDINGS.has(label);
}

/**
 * ll3's defanging, for text the requester typed: `https://` to `hxxps://`,
 * `http://` to `hxxp://` (any case), and each dot in a domain to `[.]`. A
 * decimal such as "3.5" is not a domain and is left alone, and so is a Chinese
 * or Japanese full stop between sentences (issue #954).
 */
export function defang(value: string): string {
  return value
    .replace(/https:\/\//gi, "hxxps://")
    .replace(/http:\/\//gi, "hxxp://")
    .replace(DOMAIN_DOT, (dot: string, at: number, text: string) => (isFullStop(text, at) ? dot : "[.]"));
}

/** A visitor's block of text: line breaks kept, every other unsafe character a space, each line quoted. */
export function quotedBlock(value: string): string[] {
  return value
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => `> ${line.replace(UNSAFE, " ").replace(/[ \t]+$/, "")}`.trimEnd());
}

/** The account link rule: http or https, the account path, nothing else. */
export function isAccountLinkOnly(link: unknown): link is string {
  if (typeof link !== "string") return false;
  let url: URL;
  try {
    url = new URL(link);
  } catch {
    return false;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return false;
  if (url.username || url.password || url.search || url.hash) return false;
  return url.pathname === LEAD_RECEIVED_ACCOUNT_PATH && link === `${url.origin}${LEAD_RECEIVED_ACCOUNT_PATH}`;
}

/** The facts the email is composed from: everything in the payload but the words. */
export type LeadReceivedFacts = Omit<LeadReceivedEmailData, "subject" | "text">;

/** Why these facts cannot compose the email, or null. Never quotes a value. */
export function leadReceivedFactsProblem(f: LeadReceivedFacts): string | null {
  const text = (v: unknown, max: number, min = 1) => typeof v === "string" && oneLine(v).length >= min && [...v].length <= max;
  if (typeof f.tenantSlug !== "string" || !SLUG.test(f.tenantSlug)) return "needs a tenant slug";
  if (!text(f.businessName, 200)) return "needs the business name";
  if (!(f.receivedAt instanceof Date) || Number.isNaN(f.receivedAt.getTime())) return "needs the time it was received";
  if (!text(f.name, LEAD_FIELD_SPECS.name.maxLength)) return "needs the requester's name";
  if (!text(f.phone, LEAD_FIELD_SPECS.phone.maxLength)) return "needs the requester's phone";
  if (f.email !== null && !text(f.email, LEAD_FIELD_SPECS.email.maxLength)) return "carries an email only as text within its limit";
  if (f.message !== null && (typeof f.message !== "string" || [...f.message].length > LEAD_FIELD_SPECS.message.maxLength)) {
    return "carries a message only as text within its limit";
  }
  if (f.extra === null || typeof f.extra !== "object" || Array.isArray(f.extra)) return "carries extra fields as an object";
  for (const [key, value] of Object.entries(f.extra)) {
    const max = extraMax(key);
    if (max === null) return "carries only the pack's extra fields";
    if (!text(value, max, 0)) return "carries extra fields as text within their limits";
  }
  if (f.extra[CUSTOM_ORDER_FILE_COUNT_KEY] !== undefined && !/^[0-9]$/.test(f.extra[CUSTOM_ORDER_FILE_COUNT_KEY] as string)) return "carries the artwork file count as a number";
  if (!isAccountLinkOnly(f.accountUrl)) return "carries only the account link";
  return null;
}

/**
 * The longest value an extra key may hold, or null for a key no form has: the
 * pack's one extra field (ADR-0028), or a custom order field and the artwork
 * file count (issue #178, ADR-0059).
 */
function extraMax(key: string): number | null {
  if ((LEAD_EXTRA_FIELDS as readonly string[]).includes(key)) return LEAD_FIELD_SPECS[key as (typeof LEAD_EXTRA_FIELDS)[number]].maxLength;
  if ((CUSTOM_ORDER_FIELD_KEYS as readonly string[]).includes(key)) return CUSTOM_ORDER_FIELD_SPECS[key as (typeof CUSTOM_ORDER_FIELD_KEYS)[number]].maxLength;
  if (key === CUSTOM_ORDER_FILE_COUNT_KEY) return String(CUSTOM_ORDER_MAX_FILES).length;
  return null;
}

/** The requester's address for Reply-To, or null: trimmed, and only when it is one plain address. */
export function requesterReplyTo(email: string | null): string | null {
  if (email === null) return null;
  const trimmed = email.trim();
  return isSingleAddress(trimmed) ? trimmed : null;
}

/** One requester-typed field for the body: escaped to one line, then defanged. */
const typed = (value: string) => defang(oneLine(value));

/**
 * The subject and plain text for these facts. Throws, and nothing is built, on
 * facts that cannot compose. `requestList` defaults to
 * `LEAD_RECEIVED_REQUEST_LIST_LIVE`; the send gate re-composes with the default.
 */
export function leadReceivedCopy(
  f: LeadReceivedFacts,
  opts: { requestList?: boolean } = {},
): { subject: string; text: string } {
  const problem = leadReceivedFactsProblem(f);
  if (problem) throw new Error(`lead_received ${problem}.`);
  const replyTo = requesterReplyTo(f.email);
  const lines = [
    LEAD_RECEIVED_LINES.first,
    "",
    LEAD_RECEIVED_LINES.business.replace("{business}", oneLine(f.businessName)),
    "",
    `${LEAD_FIELD_SPECS.name.labelStem}: ${typed(f.name)}`,
    `${LEAD_FIELD_SPECS.phone.labelStem}: ${typed(f.phone)}`,
  ];
  if (f.email !== null && oneLine(f.email) !== "") lines.push(`${LEAD_FIELD_SPECS.email.labelStem}: ${typed(f.email)}`);
  for (const key of LEAD_EXTRA_FIELDS) {
    const value = f.extra[key];
    if (value !== undefined && oneLine(value) !== "") lines.push(`${LEAD_FIELD_SPECS[key].labelStem}: ${typed(value)}`);
  }
  // Issue #178: a custom order's fields, then how many artwork files came with
  // it. The files themselves never ride in the email, and neither do their
  // names (the buyer typed those too); the owner opens them in the account.
  for (const key of CUSTOM_ORDER_FIELD_KEYS) {
    const value = f.extra[key];
    if (value !== undefined && oneLine(value) !== "") lines.push(`${CUSTOM_ORDER_FIELD_SPECS[key].ownerLabel}: ${typed(value)}`);
  }
  const files = f.extra[CUSTOM_ORDER_FILE_COUNT_KEY];
  if (files !== undefined && files !== "0") lines.push(`${CUSTOM_ORDER_FILE_COUNT_LABEL}: ${files}`);
  if (f.message !== null && f.message.trim() !== "") lines.push(LEAD_FIELD_SPECS.message.labelStem, ...quotedBlock(f.message).map(defang));
  lines.push("", replyTo ? LEAD_RECEIVED_LINES.replyGiven : LEAD_RECEIVED_LINES.replyNone);
  if (opts.requestList ?? LEAD_RECEIVED_REQUEST_LIST_LIVE) lines.push("", LEAD_RECEIVED_LINES.requestList, f.accountUrl);
  return { subject: LEAD_RECEIVED_LINES.subject, text: lines.join("\n") };
}

export interface LeadReceivedInput extends LeadReceivedFacts {
  /** The tenant owner's account address. The only recipient. */
  readonly ownerAccountEmail: string;
}

/**
 * The message for one request. Throws on facts that cannot compose or an owner
 * address that is not one plain address. Reply-To is the requester's own email
 * when given and one plain address (LF3); otherwise the support inbox
 * (`supportReplyToOf`, issue #83, pinned to support@).
 */
export function buildLeadReceivedEmail(input: LeadReceivedInput): EmailMessage {
  const { ownerAccountEmail, ...facts } = input;
  const to = ownerAccountEmail.trim();
  if (!isSingleAddress(to)) throw new Error("lead_received goes to one plain account address.");
  const { subject, text } = leadReceivedCopy(facts);
  const replyTo = requesterReplyTo(facts.email) ?? supportReplyToOf();
  const data: LeadReceivedEmailData = { ...facts, extra: { ...facts.extra }, subject, text };
  return { to, replyTo, template: "lead_received", data };
}

/**
 * Builds and sends through the transactional sender, and nothing else: the
 * parameter is a `TransactionalEmail`, so an outbound provider cannot be
 * passed (INV-8, LF3). Refused with `notice_unapproved` while
 * `LEAD_RECEIVED_APPROVED` is false.
 */
export async function sendLeadReceivedEmail(sender: TransactionalEmail, input: LeadReceivedInput): Promise<void> {
  await sender.send(buildLeadReceivedEmail(input));
}
