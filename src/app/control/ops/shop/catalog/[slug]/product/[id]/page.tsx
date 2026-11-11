import { notFound } from "next/navigation";
import { requireOperator } from "@/app/_lib/ops/require-operator";
import { loadProspect } from "@/app/_lib/sites/store";
import { catalogView, pickablePhotos, type PickablePhoto } from "@/app/_lib/shop/catalog";
import { catalogMessage } from "@/app/_lib/shop/catalog-copy";
import { appCatalogPhotos, appCatalogStore } from "@/app/_lib/shop/catalog-wiring";
import { shopEnabled } from "@/app/_lib/shop/flag";
import { CatalogListView, ProductEditorView } from "@/app/control/account/shop/editor";
import { opsCatalogTarget } from "../../target";

/**
 * /ops/shop/catalog/<slug>/product/<id or "new">: one product, as the owner
 * edits it (issue #175). Photo thumbnails come from the operator's own
 * owner-photo route, /ops/uploads/<slug>/<media id>.
 */

export const dynamic = "force-dynamic";

const SLUG = /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/;

export default async function OpsProductPage({ params, searchParams }: { params: Promise<{ slug: string; id: string }>; searchParams: Promise<{ catalog?: string }> }) {
  await requireOperator();
  const [{ slug, id }, q] = await Promise.all([params, searchParams]);
  if (!shopEnabled() || !SLUG.test(slug) || !(await loadProspect(slug))) notFound();
  const target = await opsCatalogTarget(slug);
  const view = await catalogView(slug, { store: appCatalogStore() });
  if (view.kind !== "ready") return <CatalogListView view={view} target={target} backHref="/ops/shop/catalog" backLabel="All shop catalogs" />;
  const product = id === "new" ? null : (view.catalog.products.find((p) => p.id === id) ?? null);
  const photos: PickablePhoto[] = await pickablePhotos(slug, appCatalogPhotos()).catch(() => []);
  return (
    <ProductEditorView
      product={product}
      notFound={id !== "new" && product === null}
      categories={view.catalog.categories}
      photos={photos}
      thumb={(mediaId) => `/ops/uploads/${slug}/${mediaId}`}
      target={target}
      message={catalogMessage(q.catalog)}
    />
  );
}
