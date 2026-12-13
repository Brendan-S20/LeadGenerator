import { isMetaError, META_REQUESTED_PERMISSIONS, openPageToken, sealPageToken, type MetaPageChoice, type MetaProvider } from "@/lib/providers/meta";
import type { NewSocialChoice, ReconnectReason, SocialConnection, SocialStore } from "@/lib/providers/db/social-connections";
import { socialOn } from "@/app/_lib/test-site/switch";

/**
 * Connecting a Facebook Page and its Instagram professional account
 * (issue #179, ADR-0056). Facebook Login for Business: the owner presses
 * Connect on /account/social, grants the five requested permissions on
 * Facebook's own dialog, and comes back to the callback with a code. We
 * exchange it, extend it to a long-lived user token, read the granted
 * permissions and the owner's Pages, and keep one Page's token, sealed,
 * with the Instagram account linked to that Page.
 *
 * The user token is used in memory for those reads and then dropped: only a
 * Page token is stored. With one Page the connect finishes in the callback;
 * with several, the Pages are offered for ten minutes, each with its own
 * sealed token, and the owner picks one.
 *
 * Nothing here calls Meta while `SOCIAL_POSTING_LIVE` is false, except the
 * check a disconnect never makes: disconnect writes our side only and is not
 * behind the flag (the INV-5 rule). No token, code or Meta text reaches a
 * result, a view or the log; the log carries identifiers only.
 *
 * `enabled` is for tests only; production falls through to the flag.
 */

export const CALLBACK_PATH = "/account/social/callback";
/** How long an offered list of Pages stays valid. */
export const CHOICE_TTL_MS = 10 * 60_000;
/** The page load re-checks a stored token at most this often. */
export const CHECK_INTERVAL_MS = 60 * 60_000;

export interface SocialLog {
  readonly event: "social.connect.refused" | "social.connect.connected" | "social.connect.offered" | "social.check.reconnect_needed" | "social.disconnected";
  readonly tenantSlug: string;
  readonly reason?: string;
  readonly pageId?: string;
  readonly count?: number;
}

export function defaultSocialLog(event: SocialLog): void {
  console.warn(JSON.stringify(event));
}

export interface SocialDeps {
  readonly store: SocialStore | null;
  readonly meta: MetaProvider;
  /** The sealing key, or null while `SOCIAL_TOKEN_ENCRYPTION_KEY` is unset. */
  readonly key: Buffer | null;
  readonly enabled?: boolean;
  readonly now?: () => Date;
  readonly log?: (event: SocialLog) => void;
}

const safeLog = (deps: Pick<SocialDeps, "log">, event: SocialLog) => {
  try {
    (deps.log ?? defaultSocialLog)(event);
  } catch {
    // A failing logger never changes an outcome.
  }
};

export function callbackUrl(origin: string): string {
  return `${origin.replace(/\/+$/, "")}${CALLBACK_PATH}`;
}

export type StartResult = { readonly ok: true; readonly url: string } | { readonly ok: false; readonly reason: "disabled" | "unavailable" | "not_configured" };

/** The login dialog URL for this owner, or a refusal. No call to Meta. */
export function startSocialConnect(args: { tenantSlug: string; origin: string; state: string }, deps: SocialDeps): StartResult {
  if (!(deps.enabled ?? socialOn(args.tenantSlug))) return { ok: false, reason: "disabled" };
  if (!deps.store || !deps.key) return { ok: false, reason: "unavailable" };
  const url = deps.meta.loginUrl({ redirectUri: callbackUrl(args.origin), state: args.state });
  if (!url) return { ok: false, reason: "not_configured" };
  return { ok: true, url };
}

export type FinishReason = "disabled" | "unavailable" | "failed" | "permissions_missing" | "no_pages" | "page_taken";
export type FinishResult =
  | { readonly ok: true; readonly kind: "connected"; readonly connection: SocialConnection }
  | { readonly ok: true; readonly kind: "choose"; readonly count: number }
  | { readonly ok: false; readonly reason: FinishReason };

/** The callback's code to a connection, or to an offered list. */
export async function finishSocialConnect(args: { tenantSlug: string; code: string; origin: string }, deps: SocialDeps): Promise<FinishResult> {
  const refuse = (reason: FinishReason): FinishResult => {
    safeLog(deps, { event: "social.connect.refused", tenantSlug: args.tenantSlug, reason });
    return { ok: false, reason };
  };
  if (!(deps.enabled ?? socialOn(args.tenantSlug))) return refuse("disabled");
  if (!deps.store || !deps.key) return refuse("unavailable");
  const now = deps.now?.() ?? new Date();

  let pages: MetaPageChoice[];
  let scopes: string[];
  try {
    const short = await deps.meta.exchangeLoginCode(args.code, callbackUrl(args.origin));
    const long = await deps.meta.extendUserToken(short.userToken);
    scopes = await deps.meta.grantedPermissions(long.userToken);
    const missing = META_REQUESTED_PERMISSIONS.filter((p) => !scopes.includes(p));
    if (missing.length > 0) return refuse("permissions_missing");
    pages = await deps.meta.listPages(long.userToken);
  } catch (err) {
    if (isMetaError(err)) return refuse("failed");
    throw err;
  }
  if (pages.length === 0) return refuse("no_pages");

  const key = deps.key;
  const seal = (p: MetaPageChoice): NewSocialChoice => ({
    pageId: p.pageId,
    pageName: p.name,
    igAccountId: p.instagram?.id ?? null,
    igUsername: p.instagram?.username ?? null,
    scopes,
    pageTokenEnc: sealPageToken(p.pageToken, key),
  });

  if (pages.length > 1) {
    await deps.store.replaceChoices(args.tenantSlug, pages.map(seal), new Date(now.getTime() + CHOICE_TTL_MS));
    safeLog(deps, { event: "social.connect.offered", tenantSlug: args.tenantSlug, count: pages.length });
    return { ok: true, kind: "choose", count: pages.length };
  }
  return connectPage(args.tenantSlug, seal(pages[0]!), now, deps, refuse);
}

async function connectPage(tenantSlug: string, choice: NewSocialChoice, now: Date, deps: SocialDeps, refuse: (r: "page_taken") => FinishResult): Promise<FinishResult> {
  const store = deps.store!;
  const holder = await store.liveForPage(choice.pageId);
  if (holder && holder.tenantSlug !== tenantSlug) return refuse("page_taken");
  const connection = await store.saveConnection({ tenantSlug, ...choice }, now);
  await store.clearChoices(tenantSlug);
  safeLog(deps, { event: "social.connect.connected", tenantSlug, pageId: connection.pageId });
  return { ok: true, kind: "connected", connection };
}

export type ChooseResult = { readonly ok: true; readonly connection: SocialConnection } | { readonly ok: false; readonly reason: "disabled" | "unavailable" | "choice_expired" | "page_taken" };

/** The owner picked one of the offered Pages. No call to Meta: the sealed token came with the offer. */
export async function chooseSocialPage(args: { tenantSlug: string; choiceId: string }, deps: SocialDeps): Promise<ChooseResult> {
  if (!(deps.enabled ?? socialOn(args.tenantSlug))) return { ok: false, reason: "disabled" };
  if (!deps.store || !deps.key) return { ok: false, reason: "unavailable" };
  const now = deps.now?.() ?? new Date();
  const taken = await deps.store.takeChoice(args.tenantSlug, args.choiceId, now);
  if (!taken) return { ok: false, reason: "choice_expired" };
  const out = await connectPage(args.tenantSlug, taken, now, deps, (reason) => ({ ok: false, reason }));
  if (!out.ok) return { ok: false, reason: "page_taken" };
  return out.kind === "connected" ? { ok: true, connection: out.connection } : { ok: false, reason: "choice_expired" };
}

export type DisconnectResult = { readonly ok: true } | { readonly ok: false; readonly reason: "unavailable" | "not_connected" };

/** Writes our side only. Not behind the flag: an owner can always take access back. */
export async function disconnectSocial(tenantSlug: string, deps: Pick<SocialDeps, "store" | "now" | "log">): Promise<DisconnectResult> {
  if (!deps.store) return { ok: false, reason: "unavailable" };
  const now = deps.now?.() ?? new Date();
  const row = await deps.store.forTenant(tenantSlug);
  await deps.store.clearChoices(tenantSlug);
  if (!row || row.disconnectedAt) return { ok: false, reason: "not_connected" };
  await deps.store.disconnect(row.id, now);
  safeLog(deps, { event: "social.disconnected", tenantSlug, pageId: row.pageId });
  return { ok: true };
}

export type CheckOutcome = "skipped" | "ok" | "reconnect_needed";

/**
 * Checks that the stored Page token still reads its Page, at most once per
 * `CHECK_INTERVAL_MS` unless `force`. An `unauthorized` answer marks the
 * connection "reconnect needed"; any other failure changes nothing and is
 * tried again next time. The token is opened in memory for the one call.
 */
export async function refreshSocialStatus(tenantSlug: string, deps: SocialDeps, options: { force?: boolean } = {}): Promise<CheckOutcome> {
  if (!(deps.enabled ?? socialOn(tenantSlug))) return "skipped";
  if (!deps.store || !deps.key) return "skipped";
  const now = deps.now?.() ?? new Date();
  const row = await deps.store.forTenant(tenantSlug);
  if (!row || row.disconnectedAt || row.reconnectNeededAt) return "skipped";
  if (!options.force && row.lastCheckedAt && now.getTime() - row.lastCheckedAt.getTime() < CHECK_INTERVAL_MS) return "skipped";
  const sealed = await deps.store.pageTokenCiphertext(row.id);
  if (!sealed) return "skipped";
  try {
    await deps.meta.checkPageToken(openPageToken(sealed, deps.key), row.pageId);
  } catch (err) {
    if (isMetaError(err) && err.kind === "unauthorized") return markSocialReconnectNeeded(tenantSlug, "token_invalid", deps);
    if (isMetaError(err) && err.kind === "not_found") return markSocialReconnectNeeded(tenantSlug, "page_gone", deps);
    if (isMetaError(err)) return "skipped";
    throw err;
  }
  await deps.store.markChecked(row.id, now);
  return "ok";
}

/** For a later phase's post that fails with `unauthorized`: the same mark, from any caller. */
export async function markSocialReconnectNeeded(tenantSlug: string, reason: ReconnectReason, deps: Pick<SocialDeps, "store" | "now" | "log">): Promise<CheckOutcome> {
  if (!deps.store) return "skipped";
  const row = await deps.store.forTenant(tenantSlug);
  if (!row || row.disconnectedAt) return "skipped";
  await deps.store.markReconnectNeeded(row.id, deps.now?.() ?? new Date(), reason);
  safeLog(deps, { event: "social.check.reconnect_needed", tenantSlug, pageId: row.pageId, reason });
  return "reconnect_needed";
}
