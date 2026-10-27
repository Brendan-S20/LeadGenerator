/**
 * Creates each tier's product and monthly price in Stripe TEST mode
 * (Foundation $149, Growth $299, Command $549), then prints the environment
 * lines to set (docs/12-go-live.md, 5a; issue #62). Brendan runs it on his
 * own machine; nothing in the app or CI runs it.
 *
 *   STRIPE_SECRET_KEY=sk_test_... npx tsx scripts/stripe-test-setup.ts
 *
 * Refuses a live key (sk_live_, rk_live_) before any request, and creates
 * nothing unless the key belongs to the CustomerReady sandbox account
 * (STRIPE_SANDBOX_ACCOUNT_ID). Safe to run twice: an existing matching test
 * price is reused. The logic and its tests are in
 * src/lib/providers/billing/stripe-test-setup.ts. The key is read from the
 * environment for this run only and is never printed.
 */
import {
  allTierEnvLines,
  ensureAllTierTestPrices,
  STRIPE_SANDBOX_ACCOUNT_ID,
  StripeTestSetupError,
} from "../src/lib/providers/billing/stripe-test-setup";

async function main(): Promise<number> {
  try {
    const results = await ensureAllTierTestPrices({ secretKey: process.env.STRIPE_SECRET_KEY, expectAccount: STRIPE_SANDBOX_ACCOUNT_ID });
    for (const [tier, result] of Object.entries(results)) {
      console.log(`${tier}: ${result.reused ? "found the existing test price, nothing created" : "created the product and its monthly test price"} (product ${result.productId})`);
    }
    console.log("");
    console.log("Set these in Vercel (Preview, and Production only when Brendan says) and in .env.local:");
    for (const line of allTierEnvLines(results)) console.log(`  ${line}`);
    console.log("");
    console.log("Also set, from the Stripe Dashboard (test mode):");
    console.log("  STRIPE_SECRET_KEY=<your sk_test_ key>");
    console.log("  STRIPE_WEBHOOK_SECRET=<the whsec_ secret of the /api/billing/stripe endpoint>");
    console.log("To sell Growth and Command in test mode: BILLING_TEST_TIERS_OPEN=true (Preview only).");
    console.log("Leave BILLING_LIVE_ENABLED unset.");
    return 0;
  } catch (err) {
    console.error(err instanceof StripeTestSetupError ? err.message : "The setup failed before it finished. Nothing after the failed step was created.");
    return 1;
  }
}

main().then((code) => process.exit(code));
