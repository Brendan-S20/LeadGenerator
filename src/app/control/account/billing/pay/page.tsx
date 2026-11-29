import * as actions from "../actions";
import { PayPage } from "../billing-pages";

export const dynamic = "force-dynamic";

export default async function Page({ searchParams }: { searchParams: Promise<{ tier?: string | string[] }> }) {
  const { tier } = await searchParams;
  return <PayPage actions={actions} tier={typeof tier === "string" ? tier : undefined} />;
}
