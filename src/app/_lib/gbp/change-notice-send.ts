import { refuseSampleTenant } from "@/app/_lib/samples/refuse";
import type { ProfileChange } from "@/lib/providers/gbp";
import { EmailError } from "@/lib/providers/email/errors";
import { supportReplyToOf } from "@/lib/providers/email/support-inbox";
import type { TransactionalEmail } from "@/lib/providers/types";
import { renderChangeNotice } from "./change-notice";

/**
 * Sends the owner notice after a profile write (issue #64). One attempt and
 * no retry: a durable queue needs a table. The adapters refuse it while
 * `GBP_CHANGE_NOTICE_APPROVED` is false. Never throws, because the write has
 * already happened; a miss is logged with the slug and action id only.
 */
export interface ChangeNoticeSendDeps {
  sender(): TransactionalEmail | null;
  ownerAddress(slug: string): Promise<string | null>;
  businessName(slug: string): Promise<string | null>;
  accountUrl(): string;
  now(): Date;
  log(line: string): void;
}

export interface WrittenProfile {
  readonly slug: string;
  readonly actionId: string;
  readonly changes: readonly ProfileChange[];
}

export async function sendChangeNotice(written: WrittenProfile, deps: ChangeNoticeSendDeps): Promise<"sent" | "not_sent"> {
  const miss = (why: string) => {
    deps.log(`[gbp] change notice not sent for ${written.slug}, action ${written.actionId} (${why})`);
    return "not_sent" as const;
  };
  try {
    refuseSampleTenant(written.slug, "transactional_email");
    const sender = deps.sender();
    if (!sender) return miss("no_sender");
    const [to, businessName] = await Promise.all([deps.ownerAddress(written.slug), deps.businessName(written.slug)]);
    if (!to) return miss("no_owner_address");
    if (!businessName) return miss("no_business_name");
    const { subject, text } = renderChangeNotice({ businessName, changes: written.changes, changedAt: deps.now(), accountUrl: deps.accountUrl() });
    await sender.send({ to, replyTo: supportReplyToOf(), template: "gbp_profile_changed", data: { subject, text } });
    return "sent";
  } catch (error) {
    return miss(error instanceof EmailError ? error.kind : "error");
  }
}
