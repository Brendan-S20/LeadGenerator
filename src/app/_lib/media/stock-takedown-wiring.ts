import { refuseSampleTenant } from "@/app/_lib/samples/refuse";
import { selectDataBackend, type DataBackend } from "@/app/_lib/data-backend";
import { loadSubscription } from "@/app/_lib/billing/store";
import { loadProspect, promoteServedSite, readServedSite, recordPromoteFailure } from "@/app/_lib/sites/store";
import { accountAddress, photoTablesFor, reviewTablesFor, siteLinkFor } from "@/app/_lib/photos/wiring";
import { opsAccounts } from "@/app/_lib/ops/accounts-db";
import { recordOpsAudit } from "@/app/_lib/ops/write-audit";
import { tenantsUsingStockPhotoForOps } from "@/app/_lib/ops/stock";
import { livePublishSwap } from "@/app/_lib/publish/media-republish";
import { watchedReplyTo } from "@/app/_lib/photos/email";
import { postgresLifecycleLedger } from "@/lib/providers/db";
import { isEmailError } from "@/lib/providers/email/errors";
import { transactionalEmailFromEnv } from "@/lib/providers/email/select";
import { buildStockPhotoRemovedEmail } from "@/lib/providers/email/stock-removed";
import type { TransactionalEmail } from "@/lib/providers/types";
import type { LedgerRow } from "@/app/_lib/ops/customer-write";
import {
  STOCK_TAKEDOWN_AUDIT,
  errorClassOf,
  stockTakedownAttention,
  type RedressDeps,
  type StockRemovedNoticeSender,
  type StockTakedownAttentionRow,
  type TakedownAudit,
} from "./stock-takedown";
import type { StockTables } from "./stock-tables";

/**
 * The takedown's dependencies for this process's backend: the stock twin of
 * `promoteDepsFor` (`src/app/_lib/photos/wiring.ts`). Used by the stock CLI
 * (`npm run stock -- withdraw`, `npm run stock:redress`) and meant for the
 * `/ops/stock` withdraw action. Resolved per call, never at import.
 *
 * The stock library is database only, so this is postgres mode's wiring: in
 * files mode there is no library to withdraw from, no named operator and no
 * ops_audit, and the CLI refuses before any write.
 *
 * THE NOTICE (SR2, SR7) goes out through `transactionalStockRemovedSender`,
 * which builds with integrations' `buildStockPhotoRemovedEmail` and sends
 * through the transactional provider, where STOCK_REMOVED_NOTICE_APPROVED
 * gates it.
 *
 * NO BILLING (SR4): the subscription is read from the stored record
 * (`loadSubscription`, the same read `tenantClaimed` makes) for its state
 * alone. Nothing here reaches `src/lib/providers/billing/`, pinned by
 * `stock-takedown-closure.test.ts`.
 */

/** What the stock CLI and the console need beyond the tables. */
export interface TakedownWiring {
  readonly redress: RedressDeps;
  readonly tenantsUsing: (stockPhotoId: string) => Promise<readonly string[]>;
  /** The id of a live (not disabled) named operator, or null. The ops_audit row needs one. */
  readonly operatorId: (displayName: string) => Promise<string | null>;
  /** The audit writer for one operator. */
  readonly audit: (operatorId: string) => TakedownAudit;
  /** The `stock.withdraw` and `stock.redress` rows for one photo, oldest first. Throws when there is no ledger. */
  readonly ledger: (stockPhotoId: string) => Promise<readonly LedgerRow[]>;
}

/**
 * The P3 notice sender over integrations' `stock_photo_removed` builder
 * (`buildStockPhotoRemovedEmail`, `src/lib/providers/email/stock-removed.ts`)
 * and the transactional sender. Every miss is a named refusal, recorded
 * unsent under SR6, never a silent drop (SR7):
 *
 *   no_email_sender    no transactional sender in this environment;
 *   no_reply_to        NORTHLIGHT_REPLY_TO is not one plain address;
 *   compose_refused    the builder threw (SR5: an unknown position or code,
 *                      a missing fact, a link that is not a site link);
 *   notice_unapproved  the send refused because STOCK_REMOVED_NOTICE_APPROVED
 *                      is false, which it is until compliance flips it.
 *
 * Any other send failure throws, and the takedown records `failed:<Class>`.
 * The builder's own message is never kept: it can name a fact.
 */
export function transactionalStockRemovedSender(
  opts: {
    readonly env?: Readonly<Record<string, string | undefined>>;
    readonly email?: () => TransactionalEmail | null;
    readonly now?: () => Date;
  } = {},
): StockRemovedNoticeSender {
  const env = opts.env ?? process.env;
  return {
    async send(to, payload) {
      const email = (opts.email ?? (() => transactionalEmailFromEnv(env)))();
      if (!email) return { sent: false, refusal: "no_email_sender" };
      if (!watchedReplyTo(env)) return { sent: false, refusal: "no_reply_to" };
      let message: ReturnType<typeof buildStockPhotoRemovedEmail>;
      try {
        message = buildStockPhotoRemovedEmail(
          {
            tenantSlug: payload.tenantSlug,
            to,
            businessName: payload.businessName,
            siteUrl: payload.siteUrl,
            plan: payload.plan,
            photos: [{ stockPhotoId: payload.stockPhotoId, positionId: payload.positionId, reason: payload.reason, withdrawnAt: payload.withdrawnAt }],
          },
          { env, ...(opts.now ? { now: opts.now() } : {}) },
        );
      } catch {
        return { sent: false, refusal: "compose_refused" };
      }
      // SG1: never mail about a made-up sample (docs/03 INV-10, sprint kk).
      refuseSampleTenant(payload.tenantSlug, "transactional_email");
      try {
        await email.send(message);
      } catch (err) {
        if (isEmailError(err) && err.kind === "notice_unapproved") return { sent: false, refusal: "notice_unapproved" };
        if (isEmailError(err) && err.kind === "not_configured") return { sent: false, refusal: "no_email_sender" };
        throw err;
      }
      return { sent: true };
    },
  };
}

let installedSender: StockRemovedNoticeSender | null = null;

/**
 * The P3 notice sender this process uses: `transactionalStockRemovedSender`
 * over this environment. While `STOCK_REMOVED_NOTICE_APPROVED` is false every
 * notice it is handed records unsent, `notice_unapproved` (or an earlier
 * named refusal).
 */
export function stockRemovedNoticeSender(): StockRemovedNoticeSender {
  return installedSender ?? transactionalStockRemovedSender();
}

/** Test hook. Never called from app code. */
export function setStockRemovedNoticeSenderForTests(sender: StockRemovedNoticeSender | null): void {
  installedSender = sender;
}

export class LedgerUnavailableError extends Error {
  override name = "LedgerUnavailableError";
  constructor() {
    super("The ops_audit ledger is database only; set DATA_BACKEND=postgres.");
  }
}

export function takedownWiring(tables: StockTables, backend: DataBackend = selectDataBackend()): TakedownWiring {
  const redress: RedressDeps = {
    stock: { stockMedia: tables.stockMedia },
    livePublish: livePublishSwap(),
    sites: {
      readServed: (slug) => readServedSite(slug),
      promote: (slug, args) => promoteServedSite(slug, args),
      recordFailure: (slug, failure) => recordPromoteFailure(slug, failure),
    },
    prospect: (slug) => loadProspect(slug),
    owner: { tables: photoTablesFor(backend), review: reviewTablesFor(backend) },
    notice: {
      subscriptionState: async (slug) => (await loadSubscription(slug)).state,
      recipient: accountAddress,
      siteLink: siteLinkFor,
      sender: stockRemovedNoticeSender(),
    },
  };
  return {
    redress,
    tenantsUsing: (id) => tenantsUsingStockPhotoForOps(tables, id),
    async operatorId(displayName) {
      const accounts = opsAccounts();
      if (!accounts) return null;
      const op = await accounts.findOperatorByDisplayName(displayName);
      return op && op.disabledAt === null ? op.id : null;
    },
    // ADR-0024: never throws; a row that did not land is false, logged by class.
    audit: (operatorId) => (entry) => recordOpsAudit({ operatorId, action: entry.action, target: entry.target, detail: entry.detail }),
    async ledger(stockPhotoId) {
      if (backend !== "postgres") throw new LedgerUnavailableError();
      return postgresLifecycleLedger().list({ actions: [STOCK_TAKEDOWN_AUDIT.withdraw, STOCK_TAKEDOWN_AUDIT.redress], target: stockPhotoId, since: new Date(0) });
    },
  };
}

// ------------------------------------------------------ needs attention

/** One needs-attention row, in the shape `/ops`'s queue renders (`AttentionRow` in `ops/dashboard.ts`). */
export interface StockTakedownAttentionView {
  readonly slug: string | null;
  readonly primary: string;
  readonly secondary: string;
  readonly at: string | null;
  readonly href: string | null;
  readonly cli: string;
}

export interface StockTakedownAttentionGroup {
  readonly modeled: boolean;
  readonly rows: readonly StockTakedownAttentionView[];
  readonly problem?: string | null;
}

const REDRESS_CLI = (photo: string) => `npm run stock:redress -- ${photo} --operator "First Last"`;

const REGENERATE_FIRST = new Set(["refused:no_inputs", "refused:inputs_changed", "refused:inputs_mismatch"]);
const PROMOTE_FIRST = new Set(["refused:owner_change_pending", "refused:owner_ledger_pending"]);
const NO_SEND_PATH = new Set(["unsent:position_refilled", "unsent:no_position"]);

/**
 * What acts on a row (docs/03 P3 status, copy change (c)): a refused
 * re-dress names its real fix first, because the re-run alone cannot clear
 * it; a notice that v1 cannot truthfully describe says it has no send path.
 */
function remedy(row: StockTakedownAttentionRow): string {
  const redress = REDRESS_CLI(row.stockPhotoId);
  if (row.slug !== null && REGENERATE_FIRST.has(row.state)) return `regenerate the site first (/ops/prospects/${row.slug}), then ${redress}`;
  if (row.slug !== null && PROMOTE_FIRST.has(row.state)) {
    return `run the photo promote first (npm run photo-link -- ${row.slug} --withdraw <media-id> --operator "First Last"), then ${redress}`;
  }
  if (NO_SEND_PATH.has(row.state)) return "no send path: the email would not be true for this site; a variant needs growth's draft and compliance's approval";
  return redress;
}

export function attentionView(row: StockTakedownAttentionRow): StockTakedownAttentionView {
  const photo = `stock photo ${row.stockPhotoId.slice(0, 8)}`;
  const secondary =
    row.kind === "notice"
      ? `${photo} came off the site; customer email ${row.state === "owed" ? "owed" : "not sent"} (${row.state})`
      : row.slug === null
        ? `withdrawn; the sites using it are not known yet (${row.state})`
        : `${photo} withdrawn; site not rebuilt without it (${row.state})`;
  return {
    slug: row.slug,
    primary: row.slug ?? photo,
    secondary,
    at: row.at,
    href: row.slug ? `/ops/prospects/${row.slug}` : "/ops/media",
    cli: remedy(row),
  };
}

/**
 * SR6's needs-attention group for `/ops`: every tenant whose re-dress or
 * notice for a withdrawn photo has not succeeded, by slug and photo. Not
 * modeled off postgres (no ops_audit); a failed read is named, never read as
 * nothing owed. JOIN POINT (ops dashboard owner): `collectDashboard` adds this
 * group beside `rebuiltNotices`.
 */
export async function loadStockTakedownAttentionForOps(
  list: ((input: { readonly actions: readonly string[]; readonly since: Date }) => Promise<readonly LedgerRow[]>) | null = selectDataBackend() ===
  "postgres"
    ? (input) => postgresLifecycleLedger().list(input)
    : null,
): Promise<StockTakedownAttentionGroup> {
  if (!list) return { modeled: false, rows: [] };
  try {
    const rows = await list({ actions: [STOCK_TAKEDOWN_AUDIT.withdraw, STOCK_TAKEDOWN_AUDIT.redress], since: new Date(0) });
    return { modeled: true, rows: stockTakedownAttention(rows).map(attentionView) };
  } catch (err) {
    return { modeled: true, rows: [], problem: `The ops_audit ledger could not be read (${errorClassOf(err)}); stock takedowns may be owed.` };
  }
}
