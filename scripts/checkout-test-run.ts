/**
 * Checkout test run for brendan-test-roofing, Stripe TEST mode only:
 * pay, plan change, card update, cancel. Brendan runs it on his own machine
 * once he has test-mode keys; nothing in the app, package.json or CI runs it.
 *
 *   npx tsx scripts/checkout-test-run.ts --slug brendan-test-roofing            # offline checks only
 *   npx tsx scripts/checkout-test-run.ts --slug brendan-test-roofing --execute  # the real test run
 *
 * Needs STRIPE_SECRET_KEY (sk_test_), STRIPE_PUBLISHABLE_KEY (pk_test_) and
 * STRIPE_PRICE_FOUNDATION / _GROWTH / _COMMAND (scripts/stripe-test-setup.ts
 * prints them). Refuses a live key, the production database and any other
 * slug. Without --execute it makes no network call. Logic and tests:
 * src/app/_lib/billing/embedded/checkout-test-run.ts.
 */
import { CheckoutTestRefusal, checkoutTestRefusals, runCheckoutTest } from "../src/app/_lib/billing/embedded/checkout-test-run";

async function main(argv: readonly string[]): Promise<number> {
  const at = argv.indexOf("--slug");
  const slug = at >= 0 ? (argv[at + 1] ?? "") : "";
  const execute = argv.includes("--execute");
  const refusals = checkoutTestRefusals(slug, process.env);
  if (refusals.length > 0) {
    console.error(`Refused. Nothing was called.\n- ${refusals.join("\n- ")}`);
    return 1;
  }
  if (!execute) {
    console.log("Offline checks pass. Nothing was called. Add --execute to run pay, plan change, card update and cancel in Stripe test mode.");
    return 0;
  }
  try {
    const report = await runCheckoutTest(slug, process.env, (url, init) => fetch(url, init), (line) => console.log(line));
    console.log(`Done. Test customer ${report.customerId}, subscription ${report.subscriptionId}.`);
    for (const s of report.steps) console.log(`  ${s.step}: ${s.status}`);
    return 0;
  } catch (err) {
    console.error(err instanceof CheckoutTestRefusal ? err.message : "The run failed partway. Check the test customer in the Stripe test Dashboard.");
    return 1;
  }
}

main(process.argv.slice(2)).then((code) => process.exit(code));
