import * as actions from "./actions";
import { BillingPage } from "./billing-pages";

export const dynamic = "force-dynamic";

/** Issue #823: the account title and description, not the home page's. */
export { accountMetadata as generateMetadata } from "@/app/_lib/page-meta";

export default function Page() {
  return <BillingPage actions={actions} />;
}
