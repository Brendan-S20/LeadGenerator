"use server";

import { redirect } from "next/navigation";
import { currentSession } from "@/app/_lib/accounts/current-session";
import { saveOwnerAddress } from "@/app/_lib/accounts/owner-address";
import { refuseSampleTenant } from "@/app/_lib/samples/refuse";

/**
 * Issue #227: the owner address step's save. The slug and the account id are
 * the session's, never the form's; the form carries only the street and, when
 * the record has none, the city and ZIP. Back to /account with one code:
 * `saved`, or the refusal the step shows inline. The typed value never rides
 * in the URL.
 */
export async function saveOwnerAddressAction(formData: FormData): Promise<void> {
  const session = await currentSession();
  if (!session) redirect("/account?error=signed_out" as Parameters<typeof redirect>[0]);
  refuseSampleTenant(session.slug, "claim");
  const result = await saveOwnerAddress(session.slug, {
    street: formData.get("street"),
    city: formData.get("city"),
    postalCode: formData.get("postalCode"),
    accountId: session.accountId,
  });
  // Nothing to do (the rule does not apply, or a street is on record): back with no line.
  if (!result.ok && result.error === "not_needed") redirect("/account" as Parameters<typeof redirect>[0]);
  const code = result.ok ? "saved" : result.error;
  redirect(`/account?address=${code}#owner-address` as Parameters<typeof redirect>[0]);
}
