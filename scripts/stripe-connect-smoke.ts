/**
 * Stripe Connect smoke test (issue #174, ADR-0051): create a connected
 * account, make an onboarding link, read the account back, through the real
 * adapter in `src/lib/providers/billing/stripe-connect.ts`.
 *
 *   npx tsx scripts/stripe-connect-smoke.ts              # mocked Stripe, no network
 *   STRIPE_SECRET_KEY=sk_test_... npx tsx scripts/stripe-connect-smoke.ts --live-test
 *
 * `--live-test` calls Stripe in TEST mode only: the adapter refuses a live key
 * before any request, and refuses any answer that is not `livemode: false`.
 * The key is read from the environment and never printed. Run it from a
 * machine that holds the key, never a CI worker. Output is capability flags
 * and the account id's last 4 characters, nothing else.
 */
import { stripeConnectProvider, type StripeConnectProvider } from "../src/lib/providers/billing/stripe-connect";

const ENV_MOCK = { STRIPE_SECRET_KEY: "sk_test_mocksmoke", CONTROL_DOMAIN: "customerready.app" };

function mockFetch(): typeof fetch {
  return (async (url: string | URL) => {
    const path = new URL(String(url)).pathname;
    const body =
      path === "/v1/account_links"
        ? { object: "account_link", url: "https://connect.stripe.com/setup/e/mock", expires_at: Math.floor(Date.now() / 1000) + 300 }
        : { id: "acct_1SMOKEmock", object: "account", charges_enabled: false, payouts_enabled: false, details_submitted: false, livemode: false, requirements: { disabled_reason: "requirements.past_due" } };
    return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
}

export async function runSmoke(provider: StripeConnectProvider, slug: string): Promise<{ accountId: string; steps: string[] }> {
  const steps: string[] = [];
  const created = await provider.createAccount({ tenantSlug: slug, idempotencyKey: `cr-connect-smoke:${slug}` });
  if (created.livemode) throw new Error("live-mode account under a test run");
  steps.push(`createAccount ok charges=${created.chargesEnabled} payouts=${created.payoutsEnabled} submitted=${created.detailsSubmitted}`);
  const link = await provider.createAccountLink({
    accountId: created.accountId,
    refreshUrl: "https://customerready.app/account?connect=refresh",
    returnUrl: "https://customerready.app/account?connect=return",
  });
  steps.push(`createAccountLink ok https=${link.url.startsWith("https://")}`);
  const read = await provider.retrieveAccount(created.accountId);
  steps.push(`retrieveAccount ok charges=${read.chargesEnabled} reason=${read.disabledReason ?? "none"}`);
  return { accountId: created.accountId, steps };
}

async function main(): Promise<void> {
  const live = process.argv.includes("--live-test");
  const provider = live ? stripeConnectProvider() : stripeConnectProvider({ env: ENV_MOCK, fetchImpl: mockFetch() });
  const out = await runSmoke(provider, "smoke-fixture-apparel");
  console.log(`mode=${live ? "stripe-test" : "mock"} account=...${out.accountId.slice(-4)}`);
  for (const s of out.steps) console.log(s);
}

if (process.argv[1]?.endsWith("stripe-connect-smoke.ts")) {
  main().catch((e: unknown) => {
    console.error(`smoke failed: ${(e as { kind?: string })?.kind ?? "error"}: ${(e as Error)?.message ?? ""}`);
    process.exit(1);
  });
}
