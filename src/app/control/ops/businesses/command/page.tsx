import { requireOperator } from "@/app/_lib/ops/require-operator";
import { currentWriteSession, opsSessionCookieValue } from "@/app/_lib/ops/write-session";
import { opsCsrfToken } from "@/app/_lib/ops/csrf";
import { loadOpsCommandView } from "@/app/_lib/ops/command-service";
import { CALL_TRACKING_LIVE } from "@/app/_lib/call-tracking/flag";
import { opsSpikesIfLive } from "@/app/_lib/sms/ops";
import { smsStore } from "@/app/_lib/sms/wiring";
import { CommandServiceOps } from "@/app/control/ops/command/view";
import { OpsSpikesSection } from "./spikes-section";

/** /ops/businesses/command (was /ops/command; issue #169). Issue #70: the Command refresh queue, call times and bookings, named contacts and ad landing pages. Issue #12: usage spikes across tenants, read only. */
export default async function OpsCommandPage() {
  await requireOperator();
  const [view, write, cookie, spikes] = await Promise.all([loadOpsCommandView(), currentWriteSession(), opsSessionCookieValue(), opsSpikesIfLive(CALL_TRACKING_LIVE, smsStore)]);
  const csrf = write && cookie ? opsCsrfToken(cookie) : null;
  return (
    <>
      <CommandServiceOps view={view} write={Boolean(write)} csrf={csrf} />
      {spikes ? <OpsSpikesSection view={spikes} timeZone="America/Detroit" /> : null}
    </>
  );
}
