import type { Metadata, ResolvingMetadata } from "next";
import { TradePage, tradeMetadata } from "../_components/trade-page";

/** `/websites-for-hvac`: indexable marketing page, copy in `trade-pages-copy.ts`. */
export const dynamic = "force-static";

export async function generateMetadata(_props: unknown, parent: ResolvingMetadata): Promise<Metadata> {
  return tradeMetadata("hvac", parent);
}

export default function HvacPage() {
  return <TradePage slug="hvac" />;
}
