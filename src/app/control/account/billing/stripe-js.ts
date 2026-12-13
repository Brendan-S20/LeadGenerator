/**
 * The browser side of embedded billing: loads the processor's script from its
 * own host (the one third-party file these pages load, and it must come from
 * there), mounts its card element, and turns every outcome into one of our own
 * words. Nothing here names the processor to the owner, and card data lives in
 * the element's own frame, never in this code or on our server.
 *
 * Script: the release named for our pinned API version 2026-08-26.dahlia.
 * Docs: https://docs.stripe.com/sdks/stripejs-versioning (named releases),
 * https://docs.stripe.com/js/custom_checkout/init (initCheckoutElementsSdk,
 * which replaced initCheckout in the dahlia release).
 */
import type { EmbeddedMount } from "@/app/_lib/billing/embedded/contract";

export const STRIPE_JS_URL = "https://js.stripe.com/dahlia/stripe.js";
export const LOAD_TIMEOUT_MS = 15_000;

/** Our tokens (src/app/control/_components/product-surface.ts) as the element's Appearance API values. */
export const APPEARANCE = {
  theme: "flat",
  variables: {
    colorPrimary: "#12684C",
    colorBackground: "#FBFAF5",
    colorText: "#122019",
    colorTextSecondary: "#55625B",
    colorTextPlaceholder: "#55625B",
    colorDanger: "#A3271F",
    fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif',
    fontSizeBase: "16px",
    spacingUnit: "4px",
    borderRadius: "8px",
    focusBoxShadow: "0 0 0 2px #FBFAF5, 0 0 0 4px #12684C",
  },
  rules: {
    ".Input": { border: "2px solid #7A877F", boxShadow: "none", padding: "12px" },
    ".Input:focus": { border: "2px solid #12684C", boxShadow: "none" },
    ".Input--invalid": { border: "2px solid #A3271F", boxShadow: "none" },
    ".Label": { fontWeight: "700", color: "#122019" },
    ".Error": { color: "#A3271F" },
  },
} as const;

/** Card only: no wallet buttons and no one-click sign-in, wherever the element lets us say never. */
export const ELEMENT_OPTIONS = {
  wallets: { applePay: "never", googlePay: "never", link: "never" },
  layout: "auto",
} as const;

export interface StripeError {
  readonly type?: string;
  readonly code?: string;
  readonly decline_code?: string;
  readonly message?: string;
  readonly payment_intent?: { readonly status?: string };
}
interface ElementLike {
  mount(target: HTMLElement): void;
  on(event: "ready" | "change" | "loaderror", handler: (e?: { complete?: boolean }) => void): void;
  destroy(): void;
}
interface ElementsLike {
  create(kind: "payment", options: unknown): ElementLike;
}
export interface StripeLike {
  initCheckoutElementsSdk(options: { clientSecret: string; elementsOptions: { appearance: unknown } }): {
    loadActions(): Promise<
      | { type: "success"; actions: { confirm(o: { returnUrl: string; redirect: "if_required" }): Promise<{ type: "success" } | { type: "error"; error: StripeError }> } }
      | { type: "error"; error: StripeError }
    >;
    createPaymentElement(options: unknown): ElementLike;
  };
  elements(options: { clientSecret: string; appearance: unknown }): ElementsLike;
  confirmPayment(o: unknown): Promise<{ error?: StripeError; paymentIntent?: { id: string; status: string } }>;
  confirmSetup(o: unknown): Promise<{ error?: StripeError; setupIntent?: { id: string; status: string } }>;
  handleNextAction(o: { clientSecret: string }): Promise<{ error?: StripeError; paymentIntent?: { id: string; status: string } }>;
}
export type StripeFactory = (publishableKey: string) => StripeLike;
declare global {
  interface Window {
    Stripe?: StripeFactory;
  }
}

export type LoadFailure = "blocked" | "offline";
export class StripeLoadError extends Error {
  constructor(readonly why: LoadFailure) {
    super(why);
  }
}

let pending: Promise<StripeFactory> | null = null;

/** Loads the script once. A failed load is not remembered, so Try again really tries again. */
export function loadStripeJs(timeoutMs = LOAD_TIMEOUT_MS): Promise<StripeFactory> {
  if (typeof window === "undefined") return Promise.reject(new StripeLoadError("blocked"));
  if (window.Stripe) return Promise.resolve(window.Stripe);
  if (navigator.onLine === false) return Promise.reject(new StripeLoadError("offline"));
  if (pending) return pending;
  pending = new Promise<StripeFactory>((resolve, reject) => {
    const script = document.createElement("script");
    const fail = () => {
      script.remove();
      pending = null;
      reject(new StripeLoadError(navigator.onLine === false ? "offline" : "blocked"));
    };
    const timer = window.setTimeout(fail, timeoutMs);
    script.src = STRIPE_JS_URL;
    script.async = true;
    script.onload = () => {
      window.clearTimeout(timer);
      if (window.Stripe) resolve(window.Stripe);
      else fail();
    };
    script.onerror = () => {
      window.clearTimeout(timer);
      fail();
    };
    document.head.appendChild(script);
  });
  return pending;
}

export type SecretKind = "checkout" | "setup" | "payment";

/** Which kind of secret the server sent, from its own prefix. Anything else is refused. */
export function secretKind(clientSecret: string): SecretKind | null {
  if (clientSecret.startsWith("cs_")) return "checkout";
  if (clientSecret.startsWith("seti_")) return "setup";
  if (clientSecret.startsWith("pi_")) return "payment";
  return null;
}

export type ConfirmOutcome =
  | { readonly kind: "success"; readonly setupIntentId?: string }
  | { readonly kind: "declined" }
  | { readonly kind: "auth_failed" }
  | { readonly kind: "invalid" }
  | { readonly kind: "failed" };

const AUTH_CODES = new Set(["payment_intent_authentication_failure", "setup_intent_authentication_failure"]);
/** A refused second confirm on a payment already in one of these has been sent: it is never "nothing was charged". */
const SENT_STATUSES = new Set(["processing", "succeeded", "requires_capture"]);

/** Sorts a processor error into our states. The processor's own message is never shown. */
export function classifyError(error: StripeError | undefined): ConfirmOutcome {
  if (!error) return { kind: "failed" };
  if (error.code === "payment_intent_unexpected_state") return SENT_STATUSES.has(error.payment_intent?.status ?? "") ? { kind: "success" } : { kind: "failed" };
  if (error.code && AUTH_CODES.has(error.code)) return { kind: "auth_failed" };
  if (error.type === "validation_error") return { kind: "invalid" };
  if (error.type === "card_error" || error.decline_code) return { kind: "declined" };
  return { kind: "failed" };
}

export function isTestKey(publishableKey: string): boolean {
  return publishableKey.startsWith("pk_test_");
}

/** A page of ours to come back to, never anything else. Card-only payments do not redirect, so this is the rare fallback. */
export function returnUrl(origin: string): string {
  return `${origin}/account/billing?return=1`;
}

export interface PaymentHandle {
  confirm(): Promise<ConfirmOutcome>;
  destroy(): void;
}

export interface MountOptions {
  readonly factory: StripeFactory;
  readonly mount: EmbeddedMount;
  /** "pay" confirms a payment (a checkout or a payment secret); "setup" saves a card. */
  readonly purpose: "pay" | "setup";
  readonly container: HTMLElement;
  readonly origin: string;
  readonly onReady: () => void;
  readonly onComplete: (complete: boolean) => void;
  readonly onLoadError: () => void;
}

/** Mounts the card element for this secret and returns the one thing the page needs: confirm. Throws on a secret it does not know. */
export async function mountPayment(o: MountOptions): Promise<PaymentHandle> {
  const kind = secretKind(o.mount.clientSecret);
  if (!kind || (o.purpose === "setup") !== (kind === "setup")) throw new StripeLoadError("blocked");
  const stripe = o.factory(o.mount.publishableKey);
  const url = returnUrl(o.origin);
  let element: ElementLike;
  let confirm: () => Promise<ConfirmOutcome>;

  if (kind === "checkout") {
    const checkout = stripe.initCheckoutElementsSdk({ clientSecret: o.mount.clientSecret, elementsOptions: { appearance: APPEARANCE } });
    const loaded = await checkout.loadActions();
    if (loaded.type !== "success") throw new StripeLoadError("blocked");
    element = checkout.createPaymentElement(ELEMENT_OPTIONS);
    confirm = async () => {
      const r = await loaded.actions.confirm({ returnUrl: url, redirect: "if_required" });
      return r.type === "success" ? { kind: "success" } : classifyError(r.error);
    };
  } else {
    const elements = stripe.elements({ clientSecret: o.mount.clientSecret, appearance: APPEARANCE });
    element = elements.create("payment", ELEMENT_OPTIONS);
    confirm = async () => {
      if (kind === "setup") {
        const r = await stripe.confirmSetup({ elements, confirmParams: { return_url: url }, redirect: "if_required" });
        return r.error ? classifyError(r.error) : { kind: "success", setupIntentId: r.setupIntent?.id };
      }
      const r = await stripe.confirmPayment({ elements, confirmParams: { return_url: url }, redirect: "if_required" });
      return r.error ? classifyError(r.error) : { kind: "success" };
    };
  }

  element.on("ready", () => o.onReady());
  element.on("loaderror", () => o.onLoadError());
  element.on("change", (e) => o.onComplete(e?.complete === true));
  element.mount(o.container);
  return { confirm, destroy: () => element.destroy() };
}

/** The bank's own check for a charge we already made (plan change). Resolves to the same outcomes. */
export async function runNextAction(factory: StripeFactory, mount: EmbeddedMount): Promise<ConfirmOutcome> {
  if (secretKind(mount.clientSecret) !== "payment") return { kind: "failed" };
  const r = await factory(mount.publishableKey).handleNextAction({ clientSecret: mount.clientSecret });
  return r.error ? classifyError(r.error) : { kind: "success" };
}
