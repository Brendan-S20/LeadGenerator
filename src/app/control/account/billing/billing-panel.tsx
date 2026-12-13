"use client";
// A client component because change, cancel, undo and the card forms act in the browser and wait on the server's own record.
import { useEffect, useRef, useState } from "react";
import type { EmbeddedBillingActions, EmbeddedBillingView } from "@/app/_lib/billing/embedded/contract";
import { brandName, BILLING, cardExpiry, longDate, money, PAY, refusalLine, TEST_BANNER, type PlanFacts } from "./copy";
import { CardForm } from "./card-form";
import { ChangePlan } from "./change-plan";
import { waitForView } from "./settle";
import type { StripeFactory } from "./stripe-js";

export interface BillingPanelProps {
  readonly initial: EmbeddedBillingView;
  readonly plans: Readonly<Record<string, PlanFacts>>;
  readonly actions: EmbeddedBillingActions;
  readonly loader?: () => Promise<StripeFactory>;
  readonly pollMs?: number;
  readonly pollMaxMs?: number;
}

type Mode = "none" | "card" | "paynow" | "cancel";

const CARD_LINES = {
  working: BILLING.cardWorking,
  declined: BILLING.declined,
  authFailed: BILLING.authFailed,
  failed: BILLING.cardFailed,
  blocked: BILLING.blocked,
  offline: BILLING.offline,
  loading: "Getting the card form ready.",
  retry: BILLING.retry,
};
const PAY_LINES = { ...CARD_LINES, failed: BILLING.tryLater, confirmFailed: PAY.unknownFailure };

export function BillingPanel({ initial, plans, actions, loader, pollMs, pollMaxMs }: BillingPanelProps) {
  const [view, setView] = useState(initial);
  const [mode, setMode] = useState<Mode>("none");
  const [flash, setFlash] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [slow, setSlow] = useState(false);
  // A past-due payment: being confirmed in the browser, then sent and not yet recorded by the server.
  const [paying, setPaying] = useState(false);
  const [paymentSent, setPaymentSent] = useState(false);
  // The server's own word for the same thing, which is what survives a reload.
  const awaiting = paymentSent || (view.state === "past_due" && view.paymentPending === true);
  const lock = useRef(false);
  const poll = { intervalMs: pollMs, maxMs: pollMaxMs };
  const plan = view.tier ? plans[view.tier] : undefined;

  // Confirming: the server has not recorded the payment yet. Ask again until it has.
  useEffect(() => {
    if (view.state !== "confirming") return;
    let live = true;
    setSlow(false);
    void waitForView(actions.readView, (v) => v.state !== "confirming", poll).then((next) => {
      if (!live) return;
      if (next) setView(next);
      else setSlow(true);
    });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view.state]);

  // Sent and not yet recorded: Pay now stays away, and the page keeps asking, less and less often, until it is,
  // or until the server says the payment did not go through.
  useEffect(() => {
    if (!awaiting) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let wait = pollMs ?? 2000;
    const longest = pollMaxMs ?? 60_000;
    const check = async () => {
      try {
        const r = await actions.readView();
        if (!live) return;
        if (r.ok && (r.value.state !== "past_due" || r.value.paymentPending === false)) {
          setPaymentSent(false);
          setView(r.value);
          if (r.value.state === "active") setFlash(BILLING.payConfirmed);
          return;
        }
      } catch {
        // Offline for a moment: try again.
      }
      if (!live) return;
      timer = setTimeout(() => void check(), wait);
      wait = Math.min(wait * 2, longest);
    };
    void check();
    return () => {
      live = false;
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [awaiting]);

  const run = async (fn: () => Promise<void>) => {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError(null);
    setFlash(null);
    try {
      await fn();
    } catch {
      setError(typeof navigator !== "undefined" && navigator.onLine === false ? BILLING.offline : BILLING.tryLater);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  };

  const cancel = () =>
    run(async () => {
      const r = await actions.cancelPlan();
      if (!r.ok) return setError(refusalLine(r.reason));
      setView((v) => ({ ...v, cancelAt: r.value.cancelAt, undoable: r.value.undoable }));
      setMode("none");
      setFlash(BILLING.cancelDone(longDate(r.value.cancelAt)));
    });

  const undo = () =>
    run(async () => {
      const r = await actions.undoCancel();
      if (!r.ok) return setError(refusalLine(r.reason));
      setView((v) => ({ ...v, cancelAt: null, undoable: false, nextChargeAt: r.value.nextChargeAt }));
      setFlash(BILLING.undoDone(r.value.nextChargeAt ? longDate(r.value.nextChargeAt) : null));
    });

  const settledTo = (next: EmbeddedBillingView, message: string) => {
    setView(next);
    setMode("none");
    setFlash(message);
  };

  const amountDue = view.amountDueCents !== null ? money(view.amountDueCents, view.currency) : null;
  const active = view.state === "active";
  const endDate = view.cancelAt ? longDate(view.cancelAt) : view.nextChargeAt ? longDate(view.nextChargeAt) : null;

  return (
    <main className="bill np-container-narrow">
      {view.test ? <div className="np-banner-test">{TEST_BANNER}</div> : null}
      <header>
        <a href="/account" className="np-eyebrow">
          {BILLING.eyebrow}
        </a>
        <h1 className="np-h1">{BILLING.heading}</h1>
      </header>

      <div aria-live="polite" className="bill-live">
        {flash ? <p className="confirm">{flash}</p> : null}
        {awaiting ? <p className="confirm">{BILLING.payConfirming}</p> : null}
        {view.state === "confirming" ? <p className="confirm">{slow ? BILLING.stillConfirming : BILLING.confirming}</p> : null}
      </div>
      {error ? (
        <p className="np-error" role="alert">
          {error}
        </p>
      ) : null}

      {view.state === "past_due" && !awaiting ? (
        <section className="np-card bill-due" aria-labelledby="due-h">
          <h2 id="due-h" className="np-h2">
            Payment due
          </h2>
          <p className="np-body">{BILLING.pastDue(amountDue)}</p>
          {mode === "paynow" ? (
            <CardForm
              purpose="pay"
              label="Card details"
              submitLabel={amountDue ? BILLING.payAmount(amountDue) : BILLING.payNow}
              cancelLabel={BILLING.cancelEdit}
              lines={PAY_LINES}
              loader={loader}
              start={actions.startPastDuePayment}
              onCancel={() => setMode("none")}
              onSubmitting={setPaying}
              onPaymentPending={() => {
                setMode("none");
                setFlash(null);
                setPaymentSent(true);
              }}
              onConfirmed={async () => {
                setMode("none");
                setFlash(null);
                setPaymentSent(true);
              }}
            />
          ) : (
            <button type="button" className="np-btn np-btn-primary" onClick={() => setMode("paynow")}>
              {BILLING.payNow}
            </button>
          )}
        </section>
      ) : null}

      {view.state === "none" ? (
        <section className="np-card bill-state">
          <p className="np-body">{BILLING.noPlan}</p>
          <a className="np-btn np-btn-primary" href="/account#plans">
            {BILLING.choose}
          </a>
        </section>
      ) : null}

      {view.state === "canceled" ? (
        <section className="np-card bill-state">
          <p className="np-body">{BILLING.canceled}</p>
          <a className="np-btn np-btn-primary" href="/account#plans">
            {BILLING.startAgain}
          </a>
        </section>
      ) : null}

      {plan && (active || view.state === "past_due") ? (
        <section className="np-card bill-plan" aria-labelledby="plan-h">
          <h2 id="plan-h" className="np-h2">
            {BILLING.planHeading}
          </h2>
          <p className="np-body bill-plan-name">
            {plan.name}, ${plan.priceUsd} a month
          </p>
          {view.cancelAt ? (
            <>
              <p className="np-body">{BILLING.endsOn(longDate(view.cancelAt))}</p>
              {view.undoable ? (
                <button type="button" className="np-btn np-btn-primary" disabled={busy} aria-busy={busy} onClick={() => void undo()}>
                  {BILLING.undoCancel}
                </button>
              ) : null}
            </>
          ) : (
            <p className="np-body">
              <strong>{BILLING.nextCharge}:</strong> {view.nextChargeAt ? `${longDate(view.nextChargeAt)}, $${plan.priceUsd}` : BILLING.noNextCharge}
            </p>
          )}
        </section>
      ) : null}

      {view.state !== "none" && view.state !== "canceled" ? (
        <section className="bill-section" aria-labelledby="card-h">
          <h2 id="card-h" className="np-h2">
            {BILLING.cardHeading}
          </h2>
          <p className="np-body">{view.card ? BILLING.cardLine(brandName(view.card.brand), view.card.last4, cardExpiry(view.card.expMonth, view.card.expYear)) : BILLING.noCard}</p>
          {mode === "card" ? (
            <CardForm
              purpose="setup"
              label="Card details"
              submitLabel={BILLING.saveCard}
              cancelLabel={BILLING.cancelEdit}
              lines={CARD_LINES}
              loader={loader}
              start={actions.startCardUpdate}
              onCancel={() => setMode("none")}
              onConfirmed={async (outcome) => {
                const id = outcome.kind === "success" ? outcome.setupIntentId : undefined;
                if (!id) return setError(BILLING.cardFailed);
                const r = await actions.finishCardUpdate(id);
                if (!r.ok) return setError(BILLING.cardFailed);
                if (r.value.settled) {
                  const read = await actions.readView();
                  if (read.ok) setView(read.value);
                  setMode("none");
                  setFlash(BILLING.cardSettled);
                } else {
                  setMode("none");
                  setFlash(BILLING.cardPending);
                }
              }}
            />
          ) : (
            <button type="button" className="np-btn np-btn-ghost" disabled={paying} onClick={() => setMode("card")}>
              {BILLING.updateCard}
            </button>
          )}
        </section>
      ) : null}

      {active && !view.cancelAt ? <ChangePlan view={view} plans={plans} actions={actions} onSettled={settledTo} loader={loader} pollMs={pollMs} pollMaxMs={pollMaxMs} /> : null}

      {active && !view.cancelAt ? (
        <section className="bill-section" id="cancel" aria-labelledby="cancel-h">
          <h2 id="cancel-h" className="np-h2">
            {BILLING.cancelHeading}
          </h2>
          {mode === "cancel" ? (
            <div className="np-card cancel-card">
              <p className="np-body">{BILLING.cancelAsk(endDate)}</p>
              <div className="row-actions">
                <button type="button" className="np-btn np-btn-primary" disabled={busy} aria-busy={busy} onClick={() => void cancel()}>
                  {BILLING.cancelConfirm}
                </button>
                <button type="button" className="np-btn np-btn-primary" disabled={busy} onClick={() => setMode("none")}>
                  {BILLING.cancelKeep}
                </button>
              </div>
            </div>
          ) : (
            <button type="button" className="np-btn np-btn-ghost" onClick={() => setMode("cancel")}>
              {BILLING.cancelButton}
            </button>
          )}
        </section>
      ) : null}

      <p className="np-small bill-back">
        <a href="/account">{BILLING.back}</a>
      </p>
    </main>
  );
}
