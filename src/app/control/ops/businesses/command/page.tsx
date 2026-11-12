import { requireOperator } from "@/app/_lib/ops/require-operator";
import { currentWriteSession, opsSessionCookieValue } from "@/app/_lib/ops/write-session";
import { opsCsrfToken } from "@/app/_lib/ops/csrf";
import { loadOpsCommandView } from "@/app/_lib/ops/command-service";
import { CommandServiceOps } from "@/app/control/ops/command/view";

/** /ops/businesses/command (was /ops/command; issue #169). Issue #70: the Command refresh queue, call times and bookings, named contacts and ad landing pages. */
export default async function OpsCommandPage() {
  await requireOperator();
  const [view, write, cookie] = await Promise.all([loadOpsCommandView(), currentWriteSession(), opsSessionCookieValue()]);
  const csrf = write && cookie ? opsCsrfToken(cookie) : null;
  return <CommandServiceOps view={view} write={Boolean(write)} csrf={csrf} />;
}
