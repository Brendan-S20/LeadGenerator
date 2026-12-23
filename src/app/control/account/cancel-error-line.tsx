"use client";

import { useEffect, useRef } from "react";

/**
 * Issue #897: Cancel sits far down Plan & domain, and the redirect after a
 * refused cancel keeps that scroll on a phone, so its error line lands above
 * the screen. The line takes focus when it appears, which scrolls it into
 * view and puts keyboard and screen-reader users on it.
 */
export function CancelErrorLine({ text }: { text: string }) {
  const ref = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    ref.current?.focus();
  }, [text]);
  return (
    <p ref={ref} className="np-error" role="alert" tabIndex={-1}>
      {text}
    </p>
  );
}
