"use client";
// A client component because it mounts the card element and handles the bank check in the browser.
import { useEffect, useRef, useState } from "react";
import type { EmbeddedMount, EmbeddedRefusal, EmbeddedResult } from "@/app/_lib/billing/embedded/contract";
import { refusalLine } from "./copy";
import { PaymentBox, type BoxStatus } from "./payment-box";
import type { ConfirmOutcome, PaymentHandle, StripeFactory } from "./stripe-js";

export interface CardFormProps {
  readonly purpose: "pay" | "setup";
  readonly label: string;
  readonly submitLabel: string;
  readonly start: () => Promise<EmbeddedResult<EmbeddedMount>>;
  /** Called once the browser side succeeded. The parent decides what the server must confirm before anything is called done. */
  readonly onConfirmed: (outcome: ConfirmOutcome) => Promise<void>;
  readonly onCancel: () => void;
  readonly cancelLabel: string;
  readonly lines: { readonly working: string; readonly declined: string; readonly authFailed: string; readonly failed: string; readonly confirmFailed?: string; readonly blocked: string; readonly offline: string; readonly loading: string; readonly retry: string };
  readonly loader?: () => Promise<StripeFactory>;
  /** Told when a confirm starts and ends, so the page can hold back anything that would pull the form away. */
  readonly onSubmitting?: (submitting: boolean) => void;
  /** Told when the server says the payment is already sent, so the page shows it waiting and no form. */
  readonly onPaymentPending?: () => void;
}

/** One card form: start, mount, confirm, with every failure sorted into plain words and the button locked while it runs. */
export function CardForm(p: CardFormProps) {
  const [mount, setMount] = useState<EmbeddedMount | null>(null);
  const [refusal, setRefusal] = useState<EmbeddedRefusal | null>(null);
  const [startFailed, setStartFailed] = useState(false);
  const [status, setStatus] = useState<BoxStatus>("loading");
  const [attempt, setAttempt] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const handle = useRef<PaymentHandle | null>(null);
  const busy = useRef(false);
  const started = useRef(false);
  const start = useRef(p.start);
  start.current = p.start;

  const begin = async () => {
    setRefusal(null);
    setStartFailed(false);
    setMount(null);
    try {
      const r = await start.current();
      if (r.ok) setMount(r.value);
      else if (r.reason === "payment_pending" && p.onPaymentPending) p.onPaymentPending();
      else setRefusal(r.reason);
    } catch {
      setStartFailed(true);
    }
  };

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void begin();
  }, []);

  const submit = async () => {
    if (busy.current || !handle.current) return;
    busy.current = true;
    setSubmitting(true);
    p.onSubmitting?.(true);
    setNotice(null);
    try {
      const outcome = await handle.current.confirm();
      if (outcome.kind === "success") await p.onConfirmed(outcome);
      else if (outcome.kind === "declined") setNotice(p.lines.declined);
      else if (outcome.kind === "auth_failed") setNotice(p.lines.authFailed);
      else if (outcome.kind === "failed") setNotice(p.lines.confirmFailed ?? p.lines.failed);
    } catch {
      setNotice(p.lines.confirmFailed ?? p.lines.failed);
    } finally {
      busy.current = false;
      setSubmitting(false);
      p.onSubmitting?.(false);
    }
  };

  const problem = refusal ? refusalLine(refusal) : startFailed ? p.lines.failed : status === "offline" ? p.lines.offline : status === "blocked" ? p.lines.blocked : null;

  return (
    <div className="card-form">
      {mount === null && !problem ? <p className="np-small" aria-live="polite">{p.lines.loading}</p> : null}
      {mount ? (
        <PaymentBox
          key={attempt}
          mount={mount}
          purpose={p.purpose}
          label={p.label}
          loader={p.loader}
          onStatus={setStatus}
          onComplete={() => undefined}
          onHandle={(h) => (handle.current = h)}
        />
      ) : null}
      {problem ? (
        <p className="np-error" role="alert">
          {problem}
        </p>
      ) : null}
      {submitting ? (
        <p className="np-small" aria-live="polite">
          {p.lines.working}
        </p>
      ) : null}
      {notice ? (
        <p className="np-error" role="alert">
          {notice}
        </p>
      ) : null}
      <div className="row-actions">
        {startFailed || refusal || status === "blocked" || status === "offline" ? (
          <button
            type="button"
            className="np-btn np-btn-primary"
            onClick={() => {
              if (mount && !startFailed && !refusal) {
                setStatus("loading");
                setAttempt((n) => n + 1);
              } else void begin();
            }}
          >
            {p.lines.retry}
          </button>
        ) : (
          <button type="button" className="np-btn np-btn-primary" disabled={!mount || status !== "ready" || submitting} aria-busy={submitting} onClick={() => void submit()}>
            {p.submitLabel}
          </button>
        )}
        <button type="button" className="np-btn np-btn-ghost" onClick={p.onCancel} disabled={submitting}>
          {p.cancelLabel}
        </button>
      </div>
    </div>
  );
}
