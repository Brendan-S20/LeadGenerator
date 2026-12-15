import { defaultDeliveryDeps, defaultOwnerAccountAddress } from "@/app/_lib/leads/delivery";
import { SMS_USAGE_BILLING_FROM, SMS_USAGE_BILLING_LIVE } from "./flag";
import { recordingNotifier, type SmsNotice, type SmsNotifier } from "./notify";

/**
 * Issue #12: the owner's emails for a new inbound text and for 80% of an
 * allowance. The plumbing only. Brendan approved the words of both on Dec 15,
 * 2026 (tests hold them). Nothing can be sent:
 * `SMS_OWNER_NOTICE_WORDING_APPROVED` is false and no mailer exists (the
 * transactional templates are a closed union, INV-8). Turning this on takes
 * two templates in that union and a mailer over them.
 *
 * The usage email says extra use is not charged, so it is refused once usage
 * billing is on. Billing needs new approved words first.
 *
 * Neither email carries the customer's number or what they wrote.
 */
export const SMS_OWNER_NOTICE_WORDING_APPROVED = false as boolean;

export interface NoticeMail {
  readonly to: string;
  readonly subject: string;
  readonly text: string;
}

export interface OwnerNoticeDeps {
  readonly approved: boolean;
  /** Extra use is billed, or has a date to start. The usage email would then be untrue. */
  readonly usageBilled: boolean;
  /** Null until the templates exist. */
  readonly mailer: ((mail: NoticeMail) => Promise<void>) | null;
  /** The owner's account address, never the claim form's. */
  readonly ownerAddress: (slug: string) => Promise<string | null>;
  /** The business name on record, or null. */
  readonly businessName: (slug: string) => Promise<string | null>;
  /** The owner's account page. */
  readonly accountUrl: () => string;
  readonly log: (line: string) => void;
}

export type OwnerNotice = Extract<SmsNotice, { kind: "owner_inbound" | "owner_usage" }>;

const count = (n: number): string => n.toLocaleString("en-US");

/** Approved and exact, both. Changing either needs Brendan's yes. */
export function noticeWords(n: OwnerNotice, to: { readonly business: string; readonly accountUrl: string }): { readonly subject: string; readonly text: string } {
  if (n.kind === "owner_inbound") {
    return { subject: `New text for ${to.business}`, text: `A customer sent a text to your business number. Read it and reply in your account: ${to.accountUrl}` };
  }
  const unit = n.resource === "texts" ? "texts" : "call minutes";
  return {
    subject: `You have used 80% of this month's ${unit}`,
    text: `${to.business} has used ${count(n.used)} of the ${count(n.included)} ${unit} included this billing period. Nothing stops when you pass ${count(n.included)}. Extra ${unit} are not charged. See your usage: ${to.accountUrl}`,
  };
}

export type NoticeResult = "sent" | "not_approved" | "usage_billed" | "no_mailer" | "no_owner" | "no_business" | "failed";

export async function sendOwnerNotice(n: OwnerNotice, deps: OwnerNoticeDeps): Promise<NoticeResult> {
  if (!deps.approved) return "not_approved";
  if (n.kind === "owner_usage" && deps.usageBilled) return "usage_billed";
  if (deps.mailer === null) return "no_mailer";
  try {
    const to = await deps.ownerAddress(n.slug);
    if (to === null) return "no_owner";
    const business = await deps.businessName(n.slug);
    if (!business) return "no_business";
    await deps.mailer({ to, ...noticeWords(n, { business, accountUrl: deps.accountUrl() }) });
    return "sent";
  } catch {
    deps.log(`[sms] ${n.kind} email not sent`);
    return "failed";
  }
}

export function defaultOwnerNoticeDeps(): OwnerNoticeDeps {
  return {
    approved: SMS_OWNER_NOTICE_WORDING_APPROVED,
    usageBilled: SMS_USAGE_BILLING_LIVE || SMS_USAGE_BILLING_FROM !== null,
    mailer: null,
    ownerAddress: (slug) => defaultOwnerAccountAddress(slug),
    businessName: (slug) => defaultDeliveryDeps().businessName(slug),
    accountUrl: () => defaultDeliveryDeps().accountUrl(),
    log: (line) => console.warn(line),
  };
}

/** Records every notice as before, and hands the owner's two to the email path. */
export function ownerNotifier(deps: () => OwnerNoticeDeps = defaultOwnerNoticeDeps): SmsNotifier {
  const record = recordingNotifier();
  return {
    async ownerInbound({ slug, at }) {
      await record.ownerInbound({ slug, at });
      await sendOwnerNotice({ kind: "owner_inbound", slug, at: at.toISOString() }, deps());
    },
    async ownerUsage(a) {
      await record.ownerUsage(a);
      await sendOwnerNotice({ kind: "owner_usage", ...a }, deps());
    },
    supportSpike: (a) => record.supportSpike(a),
  };
}
