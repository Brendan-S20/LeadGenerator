import * as actions from "../actions";
import { PayPage } from "../billing-pages";

export const dynamic = "force-dynamic";

/** Issue #823: the account title and description, not the home page's. */
export { accountMetadata as generateMetadata } from "@/app/_lib/page-meta";

export default async function Page({ searchParams }: { searchParams: Promise<{ tier?: string | string[] }> }) {
  const { tier } = await searchParams;
  return <PayPage actions={actions} tier={typeof tier === "string" ? tier : undefined} />;
}
