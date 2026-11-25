import { isBillingError, isTierId, type StripeBillingProvider, type EmbeddedStripe, EmbeddedRefusal as StripeRefusal, type TierId, sessionOpenedByFake } from "@/lib/providers/billing";
import type { SubscriptionRecord } from "@/app/_lib/billing/store";
import { planChangeTargets } from "@/app/_lib/billing/plan-change";
import { embeddedGate } from "./gate";
import type { PreflightResult } from "./checkout-preflight";
import type { EmbeddedBillingActions, EmbeddedBillingView, EmbeddedMount, EmbeddedRefusal, EmbeddedResult, EmbeddedStep } from "./contract";

/**
 * Embedded billing, the server logic behind the nine Server Actions (ADR-0067).
 * Dependencies are passed in so a test drives it with a scripted Stripe and a
 * stub record; `src/app/control/account/billing/actions.ts` supplies the real
 * ones. Every call: the session's slug (never an argument), the gate, the
 * record's own checkout session id, then the adapter, which re-reads the
 * session and refuses unless it is this slug's test session.
 *
 * No call here writes plan state. The webhook does that.
 */
export interface EmbeddedDeps {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly session: () => Promise<{ readonly slug: string; readonly email: string } | null>;
  /** Throws for a sample tenant. */
  readonly refuseSample: (slug: string) => void;
  readonly preflight: (session: { readonly slug: string; readonly email: string }, tier: string) => Promise<PreflightResult>;
  readonly loadRecord: (slug: string) => Promise<SubscriptionRecord>;
  readonly provider: StripeBillingProvider;
  readonly stripe: EmbeddedStripe;
  readonly returnUrl: () => Promise<string>;
}

const fail = (reason: EmbeddedRefusal): { ok: false; reason: EmbeddedRefusal } => ({ ok: false, reason });
const ok = <T>(value: T): { ok: true; value: T } => ({ ok: true, value });

export function createEmbeddedService(deps: EmbeddedDeps): EmbeddedBillingActions & { startPayment(tier: string, termsAccepted?: boolean): Promise<EmbeddedResult<EmbeddedMount>> } {
  type Ctx = { slug: string; email: string; publishableKey: string; record: SubscriptionRecord };

  async function guard(): Promise<{ ok: true; value: Ctx } | { ok: false; reason: EmbeddedRefusal }> {
    const session = await deps.session();
    if (!session) return fail("signed_out");
    const gate = embeddedGate(session.slug, deps.env);
    if (!gate.open) return fail(gate.why === "slug_not_allowed" ? "not_allowed" : "not_enabled");
    try {
      deps.refuseSample(session.slug);
    } catch {
      return fail("not_allowed");
    }
    return ok({ slug: session.slug, email: session.email, publishableKey: gate.publishableKey, record: await deps.loadRecord(session.slug) });
  }

  /** The record's own session, for a plan that exists. Never a browser value; a fake session is refused. */
  function ownSession(ctx: Ctx): string | null {
    const id = ctx.record.activeSessionId;
    if (!id || sessionOpenedByFake(id)) return null;
    return id;
  }

  const guarded = async <T>(run: (ctx: Ctx) => Promise<EmbeddedResult<T>>): Promise<EmbeddedResult<T>> => {
    const g = await guard();
    if (!g.ok) return g;
    try {
      return await run(g.value);
    } catch (err) {
      return fail(refusalOf(err));
    }
  };

  function refusalOf(err: unknown): EmbeddedRefusal {
    if (err instanceof StripeRefusal) {
      if (err.code === "not_ours" || err.code === "ended" || err.code === "setup_mismatch" || err.code === "not_past_due" || err.code === "no_open_invoice") return "not_allowed";
      return "unavailable";
    }
    if (isBillingError(err) && (err as { stripeCode?: string }).stripeCode === "card_declined") return "card_declined";
    return "unavailable";
  }

  const mount = (ctx: Ctx, clientSecret: string): EmbeddedMount => ({ publishableKey: ctx.publishableKey, clientSecret });
  const holdsPlan = (r: SubscriptionRecord) => r.state === "active" || r.state === "past_due";

  return {
    readView: () =>
      guarded(async (ctx) => {
        const r = ctx.record;
        const base = { test: true, currency: "usd", planTargets: [] as readonly TierId[] };
        const sessionId = ownSession(ctx);
        if (!holdsPlan(r) || !sessionId) {
          // A paid checkout the webhook has not applied yet reads as confirming.
          const recent = r.state === "claimed" || r.state === "canceled" ? await deps.provider.recentCheckoutsFor(ctx.slug) : [];
          const confirming = recent.some((c) => c.paid && c.sessionId !== r.activeSessionId);
          const view: EmbeddedBillingView = { ...base, state: confirming ? "confirming" : r.state === "canceled" ? "canceled" : "none", tier: r.tier, cancelAt: null, nextChargeAt: null, card: null, amountDueCents: null };
          return ok(view);
        }
        const d = await deps.stripe.read(sessionId, ctx.slug);
        const view: EmbeddedBillingView = {
          ...base,
          state: r.state === "past_due" ? "past_due" : "active",
          tier: r.tier,
          cancelAt: d.cancelAt?.toISOString() ?? null,
          nextChargeAt: d.nextChargeAt?.toISOString() ?? null,
          card: d.card,
          amountDueCents: d.amountDueCents,
          currency: d.currency,
          planTargets: r.state === "active" ? planChangeTargets(r).map((t) => t.id) : [],
        };
        return ok(view);
      }),

    startPayment: (tier: string, termsAccepted = false) =>
      guarded(async (ctx) => {
        if (!isTierId(tier)) return fail("invalid_plan");
        if (holdsPlan(ctx.record)) return fail("already_subscribed");
        // CustomerReady's own Terms box stands in for Stripe's hosted checkbox (ADR-0067).
        if (termsAccepted !== true) return fail("not_allowed");
        const pre = await deps.preflight({ slug: ctx.slug, email: ctx.email }, tier);
        if (!pre.ok) return fail(pre.error === "invalid_tier" ? "invalid_plan" : "not_allowed");
        const recent = await deps.provider.recentCheckoutsFor(ctx.slug);
        if (recent.some((c) => c.paid && c.sessionId !== pre.subscription.activeSessionId)) return fail("already_subscribed");
        const open = recent.find((c) => c.status === "open");
        if (open) {
          // Only an embedded session for this very tier is reused. A hosted one (no uiMode) is somebody's other checkout.
          if (open.uiMode !== "elements" || open.tier !== pre.tier) return fail("checkout_open");
          const secret = await deps.stripe.reopen(open.sessionId, ctx.slug);
          return secret ? ok(mount(ctx, secret)) : fail("checkout_open");
        }
        const opened = await deps.stripe.openSession({ slug: ctx.slug, tier: pre.tier, returnUrl: await deps.returnUrl(), dedupeScope: pre.subscription.activeSessionId ?? "none", termsAccepted: true });
        return ok(mount(ctx, opened.clientSecret));
      }),

    cancelPlan: () =>
      guarded(async (ctx) => {
        const sessionId = ownSession(ctx);
        if (!holdsPlan(ctx.record) || !sessionId) return fail("not_allowed");
        await deps.stripe.owns(sessionId, ctx.slug);
        try {
          const done = await deps.provider.subscriptions.cancel({ sessionId, timing: "at_period_end" });
          await deps.stripe.stampCancel(sessionId, ctx.slug);
          return ok({ cancelAt: done.effectiveAt.toISOString() });
        } catch (err) {
          if (isBillingError(err) && err.code === "pending_charges") return fail("pending_charges");
          throw err;
        }
      }),

    undoCancel: () =>
      guarded(async (ctx) => {
        const sessionId = ownSession(ctx);
        if (!holdsPlan(ctx.record) || !sessionId) return fail("not_allowed");
        const done = await deps.stripe.undoCancel(sessionId, ctx.slug);
        return ok({ nextChargeAt: done.nextChargeAt?.toISOString() ?? null });
      }),

    previewPlan: (tier: string) =>
      guarded(async (ctx) => {
        const target = planTarget(ctx, tier);
        const sessionId = ownSession(ctx);
        if (!target || !sessionId) return fail("invalid_plan");
        await deps.stripe.owns(sessionId, ctx.slug);
        try {
          const p = await deps.provider.subscriptions.previewPlanChange({ sessionId, tier: target });
          return ok({ from: p.fromTier, to: p.toTier, direction: p.direction, chargeNowCents: p.chargeNowCents, creditCents: p.creditCents, currency: p.currency, prorationDate: p.prorationDate.toISOString() });
        } catch (err) {
          const mapped = planRefusal(err);
          if (mapped) return fail(mapped);
          throw err;
        }
      }),

    changePlan: (tier: string, prorationDate: string) =>
      guarded<EmbeddedStep>(async (ctx) => {
        const target = planTarget(ctx, tier);
        const sessionId = ownSession(ctx);
        if (!target || !sessionId) return fail("invalid_plan");
        const when = new Date(prorationDate);
        if (typeof prorationDate !== "string" || Number.isNaN(when.getTime())) return fail("preview_expired");
        await deps.stripe.owns(sessionId, ctx.slug);
        try {
          await deps.provider.subscriptions.changePlan({ sessionId, tier: target, prorationDate: when });
          return ok({ kind: "done" } as const);
        } catch (err) {
          if (isBillingError(err) && err.code === "preview_expired") return fail("preview_expired");
          const declined = isBillingError(err) && (err as { stripeCode?: string }).stripeCode === "card_declined";
          // The change was sent and is waiting on a payment: either the bank asks for 3D Secure or the card was refused.
          if (isBillingError(err) && (err.code === "payment_failed" || err.code === "plan_not_changeable" || declined)) {
            const step = await deps.stripe.pendingPlanStep(sessionId, ctx.slug, target);
            if (step && step !== "declined") return ok({ kind: "needs_action", mount: mount(ctx, step.secret) } as const);
            if (step === "declined" || declined || err.code === "payment_failed") return fail("card_declined");
            return fail("not_allowed");
          }
          const mapped = planRefusal(err);
          if (mapped) return fail(mapped);
          throw err;
        }
      }),

    startCardUpdate: () =>
      guarded(async (ctx) => {
        const sessionId = ownSession(ctx);
        if (!holdsPlan(ctx.record) || !sessionId) return fail("not_allowed");
        return ok(mount(ctx, await deps.stripe.startCardUpdate(sessionId, ctx.slug)));
      }),

    finishCardUpdate: (setupIntentId: string) =>
      guarded(async (ctx) => {
        const sessionId = ownSession(ctx);
        if (!holdsPlan(ctx.record) || !sessionId) return fail("not_allowed");
        return ok(await deps.stripe.finishCardUpdate(sessionId, ctx.slug, setupIntentId));
      }),

    startPastDuePayment: () =>
      guarded(async (ctx) => {
        const sessionId = ownSession(ctx);
        if (ctx.record.state !== "past_due" || !sessionId) return fail("not_allowed");
        return ok(mount(ctx, await deps.stripe.pastDueSecret(sessionId, ctx.slug)));
      }),
  };

  /** A tier from the allowlist that this owner's plan may move to (the existing rule), else null. */
  function planTarget(ctx: Ctx, tier: string): TierId | null {
    if (!isTierId(tier) || ctx.record.state !== "active") return null;
    return planChangeTargets(ctx.record).find((t) => t.id === tier)?.id ?? null;
  }

  function planRefusal(err: unknown): EmbeddedRefusal | null {
    if (!isBillingError(err)) return null;
    if (err.code === "tier_not_for_sale" || err.code === "same_tier") return "invalid_plan";
    if (err.code === "plan_not_changeable") return "not_allowed";
    return "unavailable";
  }
}
