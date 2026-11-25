"use client";
// A client component because the card element is mounted by the processor's script in the browser.
import { useEffect, useRef } from "react";
import type { EmbeddedMount } from "@/app/_lib/billing/embedded/contract";
import { loadStripeJs, mountPayment, StripeLoadError, type PaymentHandle, type StripeFactory } from "./stripe-js";

export type BoxStatus = "loading" | "ready" | "blocked" | "offline";

export interface PaymentBoxProps {
  readonly mount: EmbeddedMount;
  readonly purpose: "pay" | "setup";
  /** Accessible name for the card area. */
  readonly label: string;
  readonly loader?: () => Promise<StripeFactory>;
  readonly onStatus: (status: BoxStatus) => void;
  readonly onComplete: (complete: boolean) => void;
  readonly onHandle: (handle: PaymentHandle | null) => void;
}

/**
 * The card area. It owns only the mount and its teardown; the page owns every
 * word around it. Callbacks are read through a ref so a parent re-render never
 * remounts the card frame (which would clear what the owner typed).
 */
export function PaymentBox(props: PaymentBoxProps) {
  const host = useRef<HTMLDivElement>(null);
  const latest = useRef(props);
  latest.current = props;
  const { mount, purpose } = props;

  useEffect(() => {
    let cancelled = false;
    let handle: PaymentHandle | null = null;
    const container = host.current;
    if (!container) return;
    latest.current.onStatus("loading");
    void (async () => {
      try {
        const factory = await (latest.current.loader ?? loadStripeJs)();
        if (cancelled) return;
        handle = await mountPayment({
          factory,
          mount,
          purpose,
          container,
          origin: window.location.origin,
          onReady: () => !cancelled && latest.current.onStatus("ready"),
          onComplete: (c) => !cancelled && latest.current.onComplete(c),
          onLoadError: () => !cancelled && latest.current.onStatus(navigator.onLine === false ? "offline" : "blocked"),
        });
        if (cancelled) handle.destroy();
        else latest.current.onHandle(handle);
      } catch (err) {
        if (cancelled) return;
        latest.current.onStatus(err instanceof StripeLoadError && err.why === "offline" ? "offline" : "blocked");
      }
    })();
    return () => {
      cancelled = true;
      handle?.destroy();
      latest.current.onHandle(null);
    };
  }, [mount, purpose]);

  return <div ref={host} className="card-box" role="group" aria-label={props.label} />;
}
