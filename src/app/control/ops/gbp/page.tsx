import { requireOperator } from "@/app/_lib/ops/require-operator";
import { appGbpStore } from "@/app/_lib/gbp/wiring";
import { opsManagerView } from "@/app/_lib/gbp/views";
import { GbpManagerOps } from "./view";

/**
 * Business Profile manager invitations, acceptance and recent profile writes,
 * read only. Dark behind
 * GBP_ENABLED: not in the nav, and with the flag off it reads nothing.
 */
export default async function OpsGbpPage() {
  await requireOperator();
  const view = await opsManagerView({ store: appGbpStore() }).catch(() => ({ kind: "unavailable" as const }));
  return <GbpManagerOps view={view} />;
}
