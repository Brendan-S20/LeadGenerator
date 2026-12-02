import type { TrackingNumberRow } from "@/lib/providers/db/call-tracking";

/**
 * Issue #12 / #68: whether a signed delivery may act on a tracking number.
 *
 * A valid signature only proves which Twilio account sent the delivery. The
 * number it names is filed under one client (`number.slug`), and that is the
 * client the routes act for, so the account must be that client's own:
 *
 *   - the delivery's AccountSid is the account the number lives in
 *     (`number.providerAccount`), and
 *   - that account is our main account (numbers bought before #12), or a
 *     subaccount whose open texting account is filed under the same client.
 *
 * A number filed under one client but sitting in another client's
 * subaccount is refused, as is a subaccount no client holds, a closed one,
 * or any failure to read the owner. Fail closed: false.
 */

export interface SubaccountOwnerRow {
  readonly slug: string;
  readonly subaccountSid: string | null;
  readonly closedAt: string | null;
}

/** The open texting account that names a subaccount, whichever tenant holds it (`SmsStore.accountBySubaccount`). */
export type SubaccountOwnerLookup = (subaccountSid: string) => Promise<SubaccountOwnerRow | null>;

export async function numberServesAccount(
  number: TrackingNumberRow,
  accountSid: string | null,
  env: Readonly<Record<string, string | undefined>>,
  ownerOf: SubaccountOwnerLookup | undefined,
): Promise<boolean> {
  if (!accountSid || number.providerAccount !== accountSid) return false;
  const main = env.TWILIO_ACCOUNT_SID;
  if (main && accountSid === main) return true;
  if (!ownerOf) return false;
  try {
    const owner = await ownerOf(accountSid);
    return owner !== null && owner.closedAt === null && owner.subaccountSid === accountSid && owner.slug === number.slug;
  } catch {
    return false;
  }
}
