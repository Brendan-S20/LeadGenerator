import { notFound } from "next/navigation";
import { requireOperator } from "@/app/_lib/ops/require-operator";
import { loadProspect } from "@/app/_lib/sites/store";
import { catalogView } from "@/app/_lib/shop/catalog";
import { catalogMessage } from "@/app/_lib/shop/catalog-copy";
import { appCatalogStore } from "@/app/_lib/shop/catalog-wiring";
import { shopEnabled } from "@/app/_lib/shop/flag";
import { CatalogListView } from "@/app/control/account/shop/editor";
import { opsCatalogTarget } from "./target";

/**
 * /ops/shop/catalog/<slug>: one tenant's products, for onboarding help
 * (issue #175). The owner's own editor, posting to the named write route.
 */

export const dynamic = "force-dynamic";

const SLUG = /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/;

export default async function OpsTenantCatalogPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ catalog?: string }> }) {
  await requireOperator();
  const [{ slug }, q] = await Promise.all([params, searchParams]);
  if (!shopEnabled() || !SLUG.test(slug) || !(await loadProspect(slug))) notFound();
  const view = await catalogView(slug, { store: appCatalogStore() });
  return (
    <CatalogListView
      view={view}
      target={await opsCatalogTarget(slug)}
      message={catalogMessage(q.catalog)}
      backHref="/ops/shop/catalog"
      backLabel="All shop catalogs"
      title={`Products: ${slug}`}
    />
  );
}
