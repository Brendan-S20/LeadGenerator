"use client";
// A client component because the card form, the bank check and the waiting states all run in the browser.
import { useCallback, useRef, useState, type ReactNode } from "react";
import type { EmbeddedBillingActions, EmbeddedMount, EmbeddedRefusal } from "@/app/_lib/billing/embedded/contract";
import { PAY, TEST_BANNER, refusalLine, type PlanFacts } from "./copy";
import { PaymentBox, type BoxStatus } from "./payment-box";
import { waitForView } from "./settle";
import { isTestKey, type PaymentHandle, type StripeFactory } from "./stripe-js";

type Phase = "terms" | "starting" | "form" | "confirming" | "confirmed" | "slow";
type Notice = "declined" | "auth_failed" | "failed" | null;

export interface PayFlowProps {
  readonly tier: string;
  readonly plan: PlanFacts;
  readonly test: boolean;
  readonly actions: Pick<EmbeddedBillingActions, "startPayment" | "readView">;
  /** The order summary, and the price, renewal, cancel and no-refund lines, drawn on the server. */
  readonly summary: ReactNode;
  /** The words beside the Terms box. */
  readonly terms: ReactNode;
  readonly loader?: () => Promise<StripeFactory>;
  readonly pollMs?: number;
  readonly pollMaxMs?: number;
}

const NOTICE_TEXT: Record<Exclude<Notice, null>, string> = { declined: PAY.declined, auth_failed: PAY.authFailed, failed: PAY.unknownFailure };

export function PayFlow({ tier, plan, test, actions, summary, terms, loader, pollMs, pollMaxMs }: PayFlowProps) {
  const [phase, setPhase] = useState<Phase>("terms");
  const [mount, setMount] = useState<EmbeddedMount | null>(null);
  const [refusal, setRefusal] = useState<EmbeddedRefusal | null>(null);
  const [startFailed, setStartFailed] = useState(false);
  const [status, setStatus] = useState<BoxStatus>("loading");
  const [attempt, setAttempt] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const handle = useRef<PaymentHandle | null>(null);
  const busy = useRef(false);
  const started = useRef(false);
  const [agreed, setAgreed] = useState(false);
  const live = test || (mount !== null && isTestKey(mount.publishableKey));

  const begin = useCallback(async () => {
    setRefusal(null);
    setStartFailed(false);
    setMount(null);
    setPhase("starting");
    try {
      const r = await actions.startPayment(tier, true);
      if (r.ok) {
        setMount(r.value);
        setPhase("form");
      } else setRefusal(r.reason);
    } catch {
      setStartFailed(true);
    }
  }, [actions, tier]);

  // Nothing is opened until the owner ticks the Terms box themselves.
  const agree = (next: boolean) => {
    setAgreed(next);
    if (!next || started.current) return;
    started.current = true;
    void begin();
  };

  const submit = async () => {
    if (busy.current || !agreed || !handle.current) return;
    busy.current = true;
    setSubmitting(true);
    setNotice(null);
    try {
      const outcome = await handle.current.confirm();
      if (outcome.kind === "success") {
        setPhase("confirming");
        const view = await waitForView(actions.readView, (v) => v.state === "active" && v.tier === tier, { intervalMs: pollMs, maxMs: pollMaxMs });
        setPhase(view ? "confirmed" : "slow");
      } else if (outcome.kind === "declined" || outcome.kind === "auth_failed") setNotice(outcome.kind);
      else if (outcome.kind === "failed") setNotice("failed");
    } catch {
      setNotice("failed");
    } finally {
      busy.current = false;
      setSubmitting(false);
    }
  };

  const retryLoad = () => {
    setStatus("loading");
    setAttempt((n) => n + 1);
  };

  const blockedLine = status === "offline" ? PAY.offline : PAY.blocked;
  const showForm = phase === "form" && mount !== null;
  const waiting = phase === "confirming" || phase === "confirmed" || phase === "slow";

  return (
    <main className="pay">
      {live ? <div className="np-banner-test">{TEST_BANNER}</div> : null}
      <div className="pay-body np-container-narrow">
        <a href="/account" className="np-eyebrow">
          {PAY.eyebrow}
        </a>
        <h1 className="np-h1">{plan.name} plan</h1>
        {summary}

        {waiting ? null : (
          <label className="np-small terms-consent">
            <input type="checkbox" checked={agreed} disabled={submitting} onChange={(e) => agree(e.target.checked)} />
            {terms}
          </label>
        )}

        {refusal ? (
          <section className="np-card pay-state" role="alert">
            <p className="np-body">{refusalLine(refusal)}</p>
            <a className="np-btn np-btn-ghost" href={refusal === "already_subscribed" ? "/account/billing" : "/account"}>
              {refusal === "already_subscribed" ? PAY.toBilling : PAY.toAccount}
            </a>
          </section>
        ) : null}

        {startFailed ? (
          <section className="np-card pay-state" role="alert">
            <p className="np-body">{typeof navigator !== "undefined" && navigator.onLine === false ? PAY.offline : "We could not start the payment form. Nothing was charged."}</p>
            <button type="button" className="np-btn np-btn-primary" onClick={() => void begin()}>
              {PAY.retry}
            </button>
          </section>
        ) : null}

        <div aria-live="polite" className="pay-live">
          {phase === "terms" ? <p className="np-body pay-wait">{PAY.termsFirst}</p> : null}
          {phase === "starting" && !refusal && !startFailed ? <p className="np-body pay-wait">{PAY.loading}</p> : null}
          {phase === "confirming" ? <p className="np-body pay-wait">{PAY.confirming}</p> : null}
          {phase === "confirmed" ? <p className="np-body pay-done">{PAY.confirmed(plan.name)}</p> : null}
          {phase === "slow" ? <p className="np-body pay-wait">{PAY.stillConfirming}</p> : null}
          {submitting ? <p className="np-body pay-wait">{PAY.working}</p> : null}
        </div>

        {waiting && phase !== "confirming" ? (
          <p>
            <a className="np-btn np-btn-primary" href="/account/billing">
              {PAY.toBilling}
            </a>
          </p>
        ) : null}

        {showForm ? (
          <section className="pay-card" aria-labelledby="pay-card-h">
            <h2 id="pay-card-h" className="np-h2">
              {PAY.cardHeading}
            </h2>
            <PaymentBox
              key={attempt}
              mount={mount}
              purpose="pay"
              label={PAY.cardHeading}
              loader={loader}
              onStatus={setStatus}
              onComplete={() => undefined}
              onHandle={(h) => (handle.current = h)}
            />
            {status === "blocked" || status === "offline" ? (
              <div className="pay-state" role="alert">
                <p className="np-body">{blockedLine}</p>
                <button type="button" className="np-btn np-btn-ghost" onClick={retryLoad}>
                  {PAY.retry}
                </button>
              </div>
            ) : null}
            {notice ? (
              <p className="np-error" role="alert">
                {NOTICE_TEXT[notice]}
              </p>
            ) : null}
            <button
              type="button"
              className="np-btn np-btn-primary np-btn-block"
              disabled={status !== "ready" || submitting || !agreed}
              aria-busy={submitting}
              onClick={() => void submit()}
            >
              {submitting ? PAY.buttonWorking : status === "loading" ? PAY.buttonLoading : notice ? PAY.retry : PAY.button(plan.priceUsd)}
            </button>
          </section>
        ) : null}
      </div>
    </main>
  );
}
