import { renderToStaticMarkup } from "react-dom/server";
import { PRODUCT_SURFACE_CSS } from "@/app/control/_components/product-surface";
import type { AttentionGroup, DashboardView, NeedsAttentionView } from "@/app/_lib/ops/dashboard";
import { homeActions, type HomeActionsView } from "@/app/_lib/ops/home-actions";
import { pipelineOf } from "@/app/_lib/ops/pipeline";
import { serviceHealth, type ServiceHealthView } from "@/app/_lib/ops/service-health";
import { AccessNote } from "./access-note";
import { DASHBOARD_CSS, ActivityFeed, ServiceHealth } from "./dashboard-sections";
import { NeedsActionToday, Pipeline } from "./home-sections";
import { OPS_CSS } from "./ops-surface";
import { FLAGS_OFF } from "./ops-nav";
import { PageHead } from "./page-head";
import { OpsShell } from "./shell";

/**
 * Seeded, invented data for proving Home (issue #169) without a server or a
 * database: the browser spec (`shell.browser.test.ts`) and the screenshot
 * script (`scripts/screenshot-ops-redesign.tsx`) render the same page from
 * it, so what the test measures is what Brendan sees. Every business here is
 * made up. Not imported by any page.
 */

export const FIXTURE_NOW = new Date("2026-11-11T15:00:00.000Z");

const empty = (): AttentionGroup => ({ modeled: true, rows: [] });
const unmodeled = (): AttentionGroup => ({ modeled: false, rows: [] });

export const FIXTURE_NAMES: ReadonlyMap<string, string> = new Map([
  ["brackwell-plumbing", "Brackwell Plumbing"],
  ["dunmore-roofing", "Dunmore Roofing"],
  ["elsing-electric", "Elsing Electric"],
  ["harrowgate-pest", "Harrowgate Pest Control"],
  ["galloway-lawn", "Galloway Lawn Care"],
]);

export function fixtureAttention(kind: "items" | "empty"): NeedsAttentionView {
  const base: NeedsAttentionView = {
    stockPending: unmodeled(),
    ownerPending: empty(),
    qaFailed: empty(),
    lifecycle: empty(),
    rebuiltNotices: empty(),
    ownerLedger: empty(),
    stockTakedown: empty(),
    // No owner fact reports here: the report reader fence (KK22-T1) pins who may name them, and this fixture is not a reader.
    noPhone: empty(),
    changeRequestsDue: empty(),
    takedownsOverdue: empty(),
    unnotified: empty(),
    total: 0,
  };
  if (kind === "empty") return base;
  return {
    ...base,
    stockPending: {
      modeled: true,
      rows: [
        {
          slug: null,
          primary: "Roofing: crew on a steep roof",
          secondary: "refuse if: a visible logo, a face, or a brand name",
          at: null,
          href: "/ops/media",
          cli: 'npm run stock -- approve 7c1e --operator "First Last" --attest',
        },
      ],
    },
    ownerPending: {
      modeled: true,
      rows: [
        {
          slug: "elsing-electric",
          primary: "elsing-electric",
          secondary: "hero, 2400x1600",
          at: "2026-11-11T09:30:00.000Z",
          href: "/ops/media/uploads",
          cli: 'npm run photo-link -- elsing-electric --approve 0b2 --operator "First Last"',
        },
      ],
    },
    qaFailed: {
      modeled: true,
      rows: [
        {
          slug: "galloway-lawn",
          primary: "Galloway Lawn Care",
          secondary: "QA gate: reading grade 9.4 on /services, budget is 8",
          at: "2026-11-10T22:10:00.000Z",
          href: "/ops/prospects/galloway-lawn",
          cli: "clear the qa_failed generation, then regenerate",
        },
      ],
    },
    changeRequestsDue: {
      modeled: true,
      rows: [
        {
          slug: "dunmore-roofing",
          primary: "dunmore-roofing",
          secondary: "Late: swap the hero photo for the new truck (Foundation, due 2026-11-09)",
          at: "2026-11-09T17:00:00.000Z",
          href: "/ops/work",
          cli: "make the change, then Mark done in the work queue",
        },
        {
          slug: "brackwell-plumbing",
          primary: "brackwell-plumbing",
          secondary: "Due soon: add Saturday hours to the contact page (Growth, due 2026-11-12)",
          at: "2026-11-12T17:00:00.000Z",
          href: "/ops/work",
          cli: "make the change, then Mark done in the work queue",
        },
      ],
    },
    takedownsOverdue: {
      modeled: true,
      rows: [
        {
          slug: "harrowgate-pest",
          primary: "harrowgate-pest",
          secondary: "Take-down request from the owner, received 2026-11-05: the notice promises removal within 1 business day.",
          // Thursday Nov 5, 9 AM ET: due by the end of Friday Nov 6 ET (#250), 2 business days late on Wednesday Nov 11.
          at: "2026-11-05T14:00:00.000Z",
          href: "/ops/prospects/harrowgate-pest",
          hrefLabel: "open the business",
          cli: "Take offline with the business's request as the reason, on the prospect page",
          openFor: "2 business days late",
        },
      ],
    },
    unnotified: {
      modeled: true,
      rows: [],
      problem: "The alert email cannot reach you: OPS_ALERT_TO is not set; no transactional sender is configured. Late rows reach you only here.",
    },
    total: 6,
  };
}

/** Production's shape today: postgres, OPS_ALERT_TO unset, no SMTP. */
export function fixtureHealth(): ServiceHealthView {
  return serviceHealth({
    backend: "postgres",
    alertRecipient: false,
    cronSecret: true,
    sender: "none",
    startFormServes: true,
    startFormLive: true,
    leadFormEnabled: false,
    leadCaptureLive: false,
    directoryLive: false,
  });
}

export function fixtureDashboard(kind: "items" | "empty"): DashboardView {
  const site = { outreach: 2, customerLive: 1, offline: 2, privateDraft: 2, unread: 0, domains: { total: 1, verified: 1 }, domainsUnread: false };
  const stages = kind === "items" ? (["draft_ready", "draft_ready", "awaiting_business_review", "active_customer", "active_customer", "paused_or_canceled", "researching"] as const) : [];
  return {
    backend: "postgres",
    needsAttention: fixtureAttention(kind),
    businessNames: FIXTURE_NAMES,
    pipeline: pipelineOf([...stages], kind === "items" ? site : { ...site, outreach: 0, customerLive: 0, offline: 0, privateDraft: 0 }, kind === "items" ? 3 : 0),
    activity:
      kind === "items"
        ? [
            { kind: "generation", at: "2026-11-11T13:02:11.000Z", slug: "brackwell-plumbing", summary: "Brackwell Plumbing: 5 pages generated, QA passed", detail: null },
            { kind: "owner_action", at: "2026-11-11T09:30:00.000Z", slug: "elsing-electric", summary: "Elsing Electric uploaded a hero photo", detail: "awaiting review" },
            { kind: "email", at: "2026-11-10T18:45:00.000Z", slug: "dunmore-roofing", summary: "receipt sent to Dunmore Roofing", detail: "test mode" },
          ]
        : [],
  } as unknown as DashboardView;
}

export function fixtureActions(kind: "items" | "empty"): HomeActionsView {
  return homeActions(fixtureAttention(kind), FIXTURE_NOW, FIXTURE_NAMES);
}

const WRITE = { operator: { displayName: "Brendan" } };

/** Home's body, exactly as `ops/page.tsx` lays it out above Diagnostics. */
export function renderHomeBody(kind: "items" | "empty", logoSrc?: string): string {
  const view = fixtureDashboard(kind);
  return renderToStaticMarkup(
    <OpsShell active="home" logoSrc={logoSrc}>
      <main>
        <PageHead
          current="/ops"
          title="Home"
          purpose="What needs action today, where every business stands, and whether the service is working."
          aside={<AccessNote write={WRITE} pageHasActions={false} />}
          flags={FLAGS_OFF}
        />
        <NeedsActionToday actions={fixtureActions(kind)} now={FIXTURE_NOW} />
        <Pipeline view={view.pipeline ?? null} />
        <ServiceHealth view={fixtureHealth()} />
        <ActivityFeed view={view} />
      </main>
    </OpsShell>,
  );
}

/** A complete document with the product surface, the ops layer and the page's own CSS. */
export function proofDocument(title: string, bodyHtml: string, css = ""): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title><style>${PRODUCT_SURFACE_CSS}${OPS_CSS}${DASHBOARD_CSS}${css}</style></head><body class="np">${bodyHtml}</body></html>`;
}

export function renderHomeDocument(kind: "items" | "empty", logoSrc?: string): string {
  return proofDocument(kind === "items" ? "Home" : "Home, empty", renderHomeBody(kind, logoSrc));
}
