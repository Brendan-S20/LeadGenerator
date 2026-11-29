import * as actions from "./actions";
import { BillingPage } from "./billing-pages";

export const dynamic = "force-dynamic";

export default function Page() {
  return <BillingPage actions={actions} />;
}
