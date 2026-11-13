import { requireOperator } from "@/app/_lib/ops/require-operator";
import { currentWriteSession, opsSessionCookieValue } from "@/app/_lib/ops/write-session";
import { opsCsrfToken } from "@/app/_lib/ops/csrf";
import { listOpenChangeRequests, listRecentDoneChangeRequests } from "@/app/_lib/ops/change-requests";
import { ChangeRequestQueue } from "@/app/control/ops/change-requests/queue";

export default async function OpsChangeRequestsPage() {
  await requireOperator();
  const [rows, done, write, cookie] = await Promise.all([
    listOpenChangeRequests(),
    listRecentDoneChangeRequests(),
    currentWriteSession(),
    opsSessionCookieValue(),
  ]);
  const csrf = write && cookie ? opsCsrfToken(cookie) : null;
  return <ChangeRequestQueue rows={rows} done={done} write={Boolean(write)} csrf={csrf} />;
}
