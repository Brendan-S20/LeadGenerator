import { redirect } from "next/navigation";
import { requireOperator } from "@/app/_lib/ops/require-operator";
import { movedTo } from "@/app/control/ops/_components/ops-nav";

/** `/ops/subscriptions` moved under its destination (issue #169, ADR-0057). The query string rides along. */
export default async function MovedPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireOperator();
  redirect(movedTo("/ops/subscriptions", await searchParams));
}
