import type { Metadata, ResolvingMetadata } from "next";
import { TradePage, tradeMetadata } from "../_components/trade-page";

/** `/websites-for-roofers`: indexable marketing page, copy in `trade-pages-copy.ts`. */
export const dynamic = "force-static";

export async function generateMetadata(_props: unknown, parent: ResolvingMetadata): Promise<Metadata> {
  return tradeMetadata("roofers", parent);
}

export default function RoofersPage() {
  return <TradePage slug="roofers" />;
}
