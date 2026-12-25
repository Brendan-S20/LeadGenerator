/**
 * The operator's buyer-deletion CLI (compliance ruling 2026-11-12, issue
 * #177, S4): a buyer's deletion request reaching us or the owner is carried
 * out here, on the named orders of one tenant, by the same scrub the daily
 * cron runs. Prints counts only; journal the count, never the buyer's details.
 *
 *   npm run shop:buyer-delete -- --slug <tenant> --order <uuid> [--order <uuid> ...]
 *
 * Runs against whatever DATA_BACKEND names, whatever SHOP_ENABLED says. In
 * postgres mode it needs migration 0066 applied; without it the run fails
 * and changes nothing.
 */
import { scrubNamedOrders } from "../src/app/_lib/shop/buyer-scrub";
import { appStandingOrderStore } from "../src/app/_lib/shop/orders-wiring";
import { isOrderId } from "../src/lib/providers/db/shop-orders";

function parse(argv: readonly string[]): { slug: string; orders: string[] } | null {
  let slug = "";
  const orders: string[] = [];
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === "--slug") slug = argv[++i] ?? "";
    else if (a === "--order") orders.push(argv[++i] ?? "");
    else return null;
  }
  if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(slug) || orders.length === 0 || !orders.every(isOrderId)) return null;
  return { slug, orders };
}

async function main(): Promise<number> {
  const args = parse(process.argv.slice(2));
  if (!args) {
    process.stderr.write("usage: npm run shop:buyer-delete -- --slug <tenant> --order <uuid> [--order <uuid> ...]\n");
    return 2;
  }
  const result = await scrubNamedOrders(args.slug, args.orders, { store: appStandingOrderStore(), now: () => new Date() });
  if (result.status === "no_store") {
    process.stdout.write("no_store: no order store is wired in this backend; nothing changed\n");
    return 1;
  }
  process.stdout.write(`scrubbed ${result.scrubbed} of ${args.orders.length} named orders\n`);
  return 0;
}

main().then(
  (code) => process.exit(code),
  (error: unknown) => {
    process.stderr.write(`failed: ${error instanceof Error ? error.name : "UnknownError"}\n`);
    process.exit(3);
  },
);
