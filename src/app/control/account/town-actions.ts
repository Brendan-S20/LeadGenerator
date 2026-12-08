"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { currentSession } from "@/app/_lib/accounts/current-session";
import { removeTownEvidence, saveTownEvidence } from "@/app/_lib/accounts/town-evidence";
import type { TownFormState } from "@/app/_lib/accounts/town-evidence-copy";
import { refuseSampleTenant } from "@/app/_lib/samples/refuse";

/**
 * Issue #487: the town page step's save and remove. The slug and the account
 * id are the session's, never the form's. The result comes back to the form
 * (`useActionState`), so typed words never ride in the URL.
 */
export async function townEvidenceAction(_previous: TownFormState, formData: FormData): Promise<TownFormState> {
  const session = await currentSession();
  if (!session) redirect("/account?error=signed_out" as Parameters<typeof redirect>[0]);
  refuseSampleTenant(session.slug, "claim");
  const base = { town: formData.get("town"), accountId: session.accountId };
  const result =
    formData.get("intent") === "remove"
      ? await removeTownEvidence(session.slug, base)
      : await saveTownEvidence(session.slug, {
          ...base,
          job: formData.get("job"),
          detail: formData.get("detail"),
          review: formData.get("review"),
          author: formData.get("author"),
          rating: formData.get("rating"),
          photo: formData.get("photo"),
          attested: formData.get("attest") === "on",
        });
  if (result.kind !== "error") revalidatePath("/account");
  return result;
}
