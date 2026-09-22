import type { Metadata } from "next";
import type { ReactNode } from "react";
import { requireOperator } from "@/app/_lib/ops/require-operator";
import { OPS_CSS } from "./_components/ops-surface";

/**
 * The back house. Read only, operator gated, file stores as the source of
 * truth.
 *
 * Nothing under here writes anything. But do NOT reason about the gate's
 * required strength from "read only": the outbox page lists magic-link
 * records, and a magic link is write access to a customer's account (sign
 * in, cancel the plan). A leaked token therefore discloses credentials, not
 * just data. Compliance ruling 2026-09-22: the day any POST, form action or
 * control lands under /ops, the raw-token cookie becomes a derived, expiring
 * session before that control merges, and the compliance officer registers
 * the invariant.
 *
 * The gate runs in this layout and again in every page. See
 * `require-operator.ts` for why both.
 */

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Northlight back house",
  robots: { index: false, follow: false },
};

const NAV: ReadonlyArray<{ href: string; label: string }> = [
  { href: "/ops", label: "Overview" },
  { href: "/ops/prospects", label: "Prospects" },
  { href: "/ops/subscriptions", label: "Subscriptions" },
  { href: "/ops/interest", label: "Interest" },
  { href: "/ops/outbox", label: "Outbox" },
];

export default async function OpsLayout({ children }: { children: ReactNode }) {
  await requireOperator();
  return (
    <div className="ops">
      <style>{OPS_CSS}</style>
      <nav aria-label="Back house">
        <ul className="ops-nav">
          {NAV.map((item) => (
            <li key={item.href}>
              <a href={item.href}>{item.label}</a>
            </li>
          ))}
        </ul>
      </nav>
      {children}
    </div>
  );
}
