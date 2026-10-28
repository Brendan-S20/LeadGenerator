import { requireOperator } from "@/app/_lib/ops/require-operator";
import { currentWriteSession, opsSessionCookieValue } from "@/app/_lib/ops/write-session";
import { opsCsrfToken } from "@/app/_lib/ops/csrf";
import { listOpenChangeRequests } from "@/app/_lib/ops/change-requests";
import { ChangeRequestsQueue } from "./view";

export default async function OpsChangeRequestsPage() {
  await requireOperator();
  const [rows, write, cookie] = await Promise.all([listOpenChangeRequests(), currentWriteSession(), opsSessionCookieValue()]);
  const csrf = write && cookie ? opsCsrfToken(cookie) : null;
  return <ChangeRequestsQueue rows={rows} csrf={csrf} />;
}
