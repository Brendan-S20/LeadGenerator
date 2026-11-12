import type { ReactNode } from "react";
import { requireOperator } from "@/app/_lib/ops/require-operator";
import { OpsShell } from "@/app/control/ops/_components/shell";

/** Every page under here sits in the businesses destination (issue #169, `_components/ops-nav.ts`). */
export default async function Layout({ children }: { children: ReactNode }) {
  await requireOperator();
  return <OpsShell active="businesses">{children}</OpsShell>;
}
