import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { currentSession } from "@/app/_lib/accounts/current-session";
import { catalogView, pickablePhotos, type PickablePhoto } from "@/app/_lib/shop/catalog";
import { catalogMessage } from "@/app/_lib/shop/catalog-copy";
import { appCatalogPhotos, appCatalogStore } from "@/app/_lib/shop/catalog-wiring";
import { shopEnabled } from "@/app/_lib/shop/flag";
import { catalogAction } from "../../actions";
import { CatalogListView, ProductEditorView } from "../../editor";

/**
 * /account/shop/product/<id or "new">: one product's editor (issue #175).
 * The tenant is the session's; a product id from another tenant reads as
 * not found. Photos to pick are the owner's own approved photos, shown
 * through /account/gallery-photo (the same check every owner photo passes).
 */

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Product", robots: { index: false, follow: false } };

export default async function AccountProductPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ catalog?: string }> }) {
  if (!shopEnabled()) notFound();
  const session = await currentSession();
  if (!session) notFound();
  const [{ id }, q] = await Promise.all([params, searchParams]);
  const target = { kind: "owner", action: catalogAction, base: "/account/shop" } as const;
  const view = await catalogView(session.slug, { store: appCatalogStore() });
  if (view.kind !== "ready") return <CatalogListView view={view} target={target} backHref="/account" backLabel="Back to your account" />;
  const product = id === "new" ? null : (view.catalog.products.find((p) => p.id === id) ?? null);
  const photos: PickablePhoto[] = await pickablePhotos(session.slug, appCatalogPhotos()).catch(() => []);
  return (
    <ProductEditorView
      product={product}
      notFound={id !== "new" && product === null}
      categories={view.catalog.categories}
      photos={photos}
      thumb={(mediaId) => `/account/gallery-photo/${mediaId}`}
      target={target}
      message={catalogMessage(q.catalog)}
    />
  );
}
