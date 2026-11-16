import type { Metadata } from "next";
import type { ReactNode } from "react";
import { requireOperator } from "@/app/_lib/ops/require-operator";
import { OPS_CSS } from "./_components/ops-surface";

/**
 * The back house. Operator gated, reading the stores behind `DATA_BACKEND`
 * (ADR-0017). Six destinations (issue #169, `_components/ops-nav.ts`).
 *
 * Nothing under here writes business data. But do NOT reason about the
 * gate's required strength from "read only": the outbox page lists
 * magic-link records, and a magic link is write access to a customer's
 * account (sign in, cancel the plan). A leaked session therefore discloses
 * credentials, not just data. INV-28 (docs/03-compliance.md) governs this
 * gate: the credential never rides in a URL, sessions are signed and
 * expiring (`gate.ts`), every surface fails closed to 404 (but a
 * signed-out page GET, which gets the sign-in screen, issue #195), passphrase
 * comparisons are capped (`enter/gate-state.ts`), and sign-in and sign-out
 * are the only writes here, sign-in's one reservation row of gate state
 * included, kept whatever the outcome. The scan in
 * `src/app/_lib/ops/inv28.test.ts` (condition C4) fails on a new write
 * handler, a server action, an ungated route or page, or a URL read in the
 * gate.
 *
 * The gate runs in this layout and again in every page. See
 * `require-operator.ts` for why both.
 */

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "CustomerReady back house",
  robots: { index: false, follow: false },
};

export default async function OpsLayout({ children }: { children: ReactNode }) {
  await requireOperator();
  // The shell (wordmark, six destinations, sign out) is drawn by each
  // destination's own layout with its id, so the active destination carries
  // aria-current; this layout cannot see the path it wraps. See
  // `_components/shell.tsx` and ADR-0057.
  return (
    <>
      <style>{OPS_CSS}</style>
      {children}
    </>
  );
}
