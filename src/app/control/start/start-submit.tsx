"use client";

import { useFormStatus } from "react-dom";
import type { ReactNode } from "react";

/**
 * The /start send button. React queues a second submit behind the first, so a
 * second tap before the answer came back stored a second request and sent ops
 * a second alert. While the post is on its way the button ignores taps. It
 * uses `aria-disabled`, not `disabled`, so keyboard focus stays on it and a
 * screen reader does not lose its place. Before hydration and with JavaScript
 * off it is a plain submit button.
 */
export function StartSubmit({ children }: { children: ReactNode }) {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      className="np-btn np-btn-primary np-btn-l st-submit"
      aria-disabled={pending ? true : undefined}
      onClick={(event) => {
        if (pending) event.preventDefault();
      }}
    >
      {children}
    </button>
  );
}
