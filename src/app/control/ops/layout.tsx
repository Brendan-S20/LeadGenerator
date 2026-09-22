import type { Metadata } from "next";
import type { ReactNode } from "react";
import { requireOperator } from "@/app/_lib/ops/require-operator";
import { OPS_CSS } from "./_components/ops-surface";

/**
 * The back house. Read only, operator gated, file stores as the source of
 * truth.
 *
 * Nothing under here writes anything. Every page is a listing of what is
 * already on disk, which is what makes a static shared token an acceptable
 * gate for Phase 1: the worst a leaked token does is disclose, and disclosure
 * is bad enough that the gate exists, but it cannot cancel a subscription or
 * regenerate a site because no such control is here to press.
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
