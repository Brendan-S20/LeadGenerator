import { randomUUID } from "node:crypto";

/**
 * The connected Facebook Page and its linked Instagram professional account
 * per tenant (issue #179, ADR-0056, migration 0058). Service role only: an
 * owner session never reads or writes these rows (0058 leaves no client
 * grant, the 0046 and 0055 pattern). The owner sees the Page's name, the
 * Instagram username and a status word on /account/social, derived here.
 *
 * The Page token is held only as ciphertext (`page_token_enc`, sealed by
 * `src/lib/providers/meta/token-seal.ts`) and is reachable only through
 * `pageTokenCiphertext`, never on a `SocialConnection`, so no view, log or
 * session can carry it by accident. Disconnect nulls it.
 *
 * `social_connect_choices` holds the Pages offered to an owner who manages
 * more than one, for ten minutes, each with its own sealed token, so the
 * chooser round trip never puts a token in a cookie or a URL.
 */

export const SOCIAL_CONNECTIONS_TABLE = "social_connections";
export const SOCIAL_CONNECT_CHOICES_TABLE = "social_connect_choices";

export type SocialStatus = "not_connected" | "connected" | "reconnect_needed" | "disconnected";
export const SOCIAL_STATUSES: readonly SocialStatus[] = Object.freeze(["not_connected", "connected", "reconnect_needed", "disconnected"]);

/** Why a connection needs the owner to connect again. Identifiers only, never Meta's text. */
export type ReconnectReason = "token_invalid" | "permission_lost" | "page_gone";

export interface SocialConnection {
  readonly id: string;
  readonly tenantSlug: string;
  readonly pageId: string;
  readonly pageName: string;
  readonly igAccountId: string | null;
  readonly igUsername: string | null;
  /** The permissions Meta reported granted at connect time. */
  readonly scopes: readonly string[];
  readonly connectedAt: Date;
  readonly lastCheckedAt: Date | null;
  readonly reconnectNeededAt: Date | null;
  readonly reconnectReason: ReconnectReason | null;
  readonly disconnectedAt: Date | null;
}

export interface SocialConnectChoice {
  readonly id: string;
  readonly tenantSlug: string;
  readonly pageId: string;
  readonly pageName: string;
  readonly igAccountId: string | null;
  readonly igUsername: string | null;
  readonly expiresAt: Date;
}

/** What a connect writes. The ciphertext is written once and never read back onto this shape. */
export interface NewSocialConnection {
  readonly tenantSlug: string;
  readonly pageId: string;
  readonly pageName: string;
  readonly igAccountId: string | null;
  readonly igUsername: string | null;
  readonly scopes: readonly string[];
  readonly pageTokenEnc: Uint8Array;
}

export interface NewSocialChoice extends Omit<NewSocialConnection, "tenantSlug"> {}

export function socialStatusOf(row: SocialConnection | null): SocialStatus {
  if (!row) return "not_connected";
  if (row.disconnectedAt) return "disconnected";
  if (row.reconnectNeededAt) return "reconnect_needed";
  return "connected";
}

export interface SocialStore {
  /** The tenant's newest row, whatever its state. Called with the signed-in owner's own slug only. */
  forTenant(tenantSlug: string): Promise<SocialConnection | null>;
  /** The live connection for a Page, whichever tenant holds it. 0058: at most one. */
  liveForPage(pageId: string): Promise<SocialConnection | null>;
  /**
   * Connects a Page for the tenant. A live row for the same Page is updated
   * in place (a reconnect: new ciphertext, flags cleared). A live row for a
   * different Page is disconnected first. Throws when another tenant holds
   * the Page live.
   */
  saveConnection(row: NewSocialConnection, at: Date): Promise<SocialConnection>;
  /** The sealed Page token of a live connection, or null once disconnected. Server side only. */
  pageTokenCiphertext(connectionId: string): Promise<Uint8Array | null>;
  markChecked(connectionId: string, at: Date): Promise<void>;
  markReconnectNeeded(connectionId: string, at: Date, reason: ReconnectReason): Promise<void>;
  /** Nulls the ciphertext and dates the disconnect. */
  disconnect(connectionId: string, at: Date): Promise<void>;
  /** Replaces the tenant's offered Pages. */
  replaceChoices(tenantSlug: string, choices: readonly NewSocialChoice[], expiresAt: Date): Promise<SocialConnectChoice[]>;
  /** The tenant's unexpired offered Pages, without tokens. */
  choices(tenantSlug: string, now: Date): Promise<SocialConnectChoice[]>;
  /** One offered Page with its sealed token, then every choice of the tenant is deleted. Null when expired or not the tenant's. */
  takeChoice(tenantSlug: string, choiceId: string, now: Date): Promise<(SocialConnectChoice & { readonly scopes: readonly string[]; readonly pageTokenEnc: Uint8Array }) | null>;
  clearChoices(tenantSlug: string): Promise<void>;
}

export function memorySocialStore(): SocialStore {
  const rows = new Map<string, SocialConnection>();
  const tokens = new Map<string, Uint8Array>();
  const choices = new Map<string, SocialConnectChoice & { scopes: readonly string[]; pageTokenEnc: Uint8Array }>();

  // The live row first, then the most recently connected.
  const newest = (slug: string) =>
    [...rows.values()]
      .filter((r) => r.tenantSlug === slug)
      .sort((a, b) => Number(a.disconnectedAt !== null) - Number(b.disconnectedAt !== null) || b.connectedAt.getTime() - a.connectedAt.getTime())[0] ?? null;
  const live = (pageId: string) => [...rows.values()].find((r) => r.pageId === pageId && !r.disconnectedAt) ?? null;
  const patch = (id: string, p: Partial<SocialConnection>) => {
    const row = rows.get(id);
    if (!row) throw new Error("social_connections: no such connection");
    rows.set(id, { ...row, ...p });
  };

  return {
    async forTenant(slug) {
      return newest(slug);
    },
    async liveForPage(pageId) {
      return live(pageId);
    },
    async saveConnection(input, at) {
      const holder = live(input.pageId);
      if (holder && holder.tenantSlug !== input.tenantSlug) throw new Error("social_connections: that Page belongs to another tenant");
      const current = newest(input.tenantSlug);
      if (current && !current.disconnectedAt && current.pageId === input.pageId) {
        patch(current.id, { pageName: input.pageName, igAccountId: input.igAccountId, igUsername: input.igUsername, scopes: [...input.scopes], reconnectNeededAt: null, reconnectReason: null, lastCheckedAt: at });
        tokens.set(current.id, new Uint8Array(input.pageTokenEnc));
        return rows.get(current.id)!;
      }
      if (current && !current.disconnectedAt) {
        patch(current.id, { disconnectedAt: at });
        tokens.delete(current.id);
      }
      const row: SocialConnection = {
        id: randomUUID(),
        tenantSlug: input.tenantSlug,
        pageId: input.pageId,
        pageName: input.pageName,
        igAccountId: input.igAccountId,
        igUsername: input.igUsername,
        scopes: [...input.scopes],
        connectedAt: at,
        lastCheckedAt: at,
        reconnectNeededAt: null,
        reconnectReason: null,
        disconnectedAt: null,
      };
      rows.set(row.id, row);
      tokens.set(row.id, new Uint8Array(input.pageTokenEnc));
      return row;
    },
    async pageTokenCiphertext(id) {
      const row = rows.get(id);
      if (!row || row.disconnectedAt) return null;
      const t = tokens.get(id);
      return t ? new Uint8Array(t) : null;
    },
    async markChecked(id, at) {
      patch(id, { lastCheckedAt: at });
    },
    async markReconnectNeeded(id, at, reason) {
      const row = rows.get(id);
      if (!row || row.disconnectedAt) return;
      patch(id, { lastCheckedAt: at, reconnectNeededAt: row.reconnectNeededAt ?? at, reconnectReason: reason });
    },
    async disconnect(id, at) {
      const row = rows.get(id);
      if (!row || row.disconnectedAt) return;
      patch(id, { disconnectedAt: at });
      tokens.delete(id);
    },
    async replaceChoices(slug, offered, expiresAt) {
      for (const [id, c] of choices) if (c.tenantSlug === slug) choices.delete(id);
      const out: SocialConnectChoice[] = [];
      for (const c of offered) {
        const id = randomUUID();
        const row = { id, tenantSlug: slug, pageId: c.pageId, pageName: c.pageName, igAccountId: c.igAccountId, igUsername: c.igUsername, expiresAt, scopes: [...c.scopes], pageTokenEnc: new Uint8Array(c.pageTokenEnc) };
        choices.set(id, row);
        out.push(strip(row));
      }
      return out;
    },
    async choices(slug, now) {
      return [...choices.values()].filter((c) => c.tenantSlug === slug && c.expiresAt.getTime() > now.getTime()).map(strip);
    },
    async takeChoice(slug, choiceId, now) {
      const c = choices.get(choiceId);
      if (!c || c.tenantSlug !== slug) return null;
      for (const [id, other] of choices) if (other.tenantSlug === slug) choices.delete(id);
      if (c.expiresAt.getTime() <= now.getTime()) return null;
      return { ...strip(c), scopes: c.scopes, pageTokenEnc: new Uint8Array(c.pageTokenEnc) };
    },
    async clearChoices(slug) {
      for (const [id, c] of choices) if (c.tenantSlug === slug) choices.delete(id);
    },
  };

  function strip(c: SocialConnectChoice & { scopes?: unknown; pageTokenEnc?: unknown }): SocialConnectChoice {
    return { id: c.id, tenantSlug: c.tenantSlug, pageId: c.pageId, pageName: c.pageName, igAccountId: c.igAccountId, igUsername: c.igUsername, expiresAt: c.expiresAt };
  }
}
