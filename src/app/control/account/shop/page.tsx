import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { currentSession } from "@/app/_lib/accounts/current-session";
import { catalogView } from "@/app/_lib/shop/catalog";
import { catalogMessage } from "@/app/_lib/shop/catalog-copy";
import { appCatalogStore } from "@/app/_lib/shop/catalog-wiring";
import { shopEnabled } from "@/app/_lib/shop/flag";
import { catalogAction } from "./actions";
import { CatalogListView } from "./editor";

/**
 * /account/shop: the owner's products (issue #175). A 404 while SHOP_ENABLED
 * is off, before any read, and for a visitor who is not signed in.
 */

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Products", robots: { index: false, follow: false } };

export default async function AccountShopPage({ searchParams }: { searchParams: Promise<{ catalog?: string }> }) {
  if (!shopEnabled()) notFound();
  const session = await currentSession();
  if (!session) notFound();
  const q = await searchParams;
  const view = await catalogView(session.slug, { store: appCatalogStore() });
  return (
    <CatalogListView
      view={view}
      target={{ kind: "owner", action: catalogAction, base: "/account/shop" }}
      message={catalogMessage(q.catalog)}
      backHref="/account"
      backLabel="Back to your account"
    />
  );
}
