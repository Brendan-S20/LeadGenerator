/**
 * Creates the Foundation product and its $149 monthly price in Stripe TEST
 * mode, then prints the environment line to set (docs/12-go-live.md, 5a).
 * Brendan runs it on his own machine; nothing in the app or CI runs it.
 *
 *   STRIPE_SECRET_KEY=sk_test_... npx tsx scripts/stripe-test-setup.ts
 *
 * Refuses a live key (sk_live_, rk_live_) before any request. Safe to run
 * twice: an existing matching test price is reused. The logic and its tests
 * are in src/lib/providers/billing/stripe-test-setup.ts. The key is read from
 * the environment for this run only and is never printed.
 */
import { ensureFoundationTestPrice, StripeTestSetupError, testSetupEnvLines } from "../src/lib/providers/billing/stripe-test-setup";

async function main(): Promise<number> {
  try {
    const result = await ensureFoundationTestPrice({ secretKey: process.env.STRIPE_SECRET_KEY });
    console.log(result.reused ? "Found the existing test price. Nothing was created." : "Created the Foundation product and its monthly test price.");
    console.log(`Product: ${result.productId}`);
    console.log("");
    console.log("Set this in Vercel (Preview and Production) and in .env.local:");
    for (const line of testSetupEnvLines(result)) console.log(`  ${line}`);
    console.log("");
    console.log("Also set, from the Stripe Dashboard (test mode):");
    console.log("  STRIPE_SECRET_KEY=<your sk_test_ key>");
    console.log("  STRIPE_WEBHOOK_SECRET=<the whsec_ secret of the /api/billing/stripe endpoint>");
    console.log("Leave BILLING_LIVE_ENABLED unset.");
    return 0;
  } catch (err) {
    console.error(err instanceof StripeTestSetupError ? err.message : "The setup failed before it finished. Nothing after the failed step was created.");
    return 1;
  }
}

main().then((code) => process.exit(code));
