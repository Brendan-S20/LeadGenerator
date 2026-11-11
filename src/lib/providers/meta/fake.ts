import { MetaError, type MetaErrorKind } from "./errors";
import { META_REQUESTED_PERMISSIONS, metaLoginUrl } from "./oauth";
import type { MetaPageChoice, MetaProvider } from "./graph";

/**
 * A fake Meta for the tests (issue #179): no network, no fixture of real
 * Meta data. Pages and permissions are set by the test; a revoked Page makes
 * its token fail the way Meta does (`unauthorized`, code 190), so the
 * "reconnect needed" path is testable without a live app.
 */

export interface FakeMetaPage {
  readonly pageId: string;
  readonly name: string;
  readonly instagram: { readonly id: string; readonly username: string } | null;
}

export interface FakeMeta extends MetaProvider {
  readonly calls: string[];
  /** Takes the app's access to this Page away, as the owner would at Facebook. */
  revokePage(pageId: string): void;
  /** Makes the next call fail with this kind, once. */
  failNext(kind: MetaErrorKind): void;
  pageTokenFor(pageId: string): string;
}

export const FAKE_APP = { appId: "1681049443552293", appSecret: "fake-secret-never-logged", configId: null } as const;

export function fakeMetaProvider(options: { pages?: readonly FakeMetaPage[]; permissions?: readonly string[]; configured?: boolean } = {}): FakeMeta {
  const pages = [...(options.pages ?? [])];
  const permissions = [...(options.permissions ?? META_REQUESTED_PERMISSIONS)];
  const revoked = new Set<string>();
  const calls: string[] = [];
  let pending: MetaErrorKind | null = null;
  let seq = 0;

  const token = (pageId: string) => `EAAfakePage${pageId}token`;
  const gate = (name: string) => {
    calls.push(name);
    if (pending) {
      const kind = pending;
      pending = null;
      throw new MetaError(kind, `fake Meta failed ${name}`);
    }
  };
  const userTokenOf = (t: string) => {
    if (!/^EAAfakeUser\d+$|^EAAfakeLong\d+$/.test(t)) throw new MetaError("unauthorized", "fake Meta: unknown user token");
  };

  return {
    calls,
    revokePage(pageId) {
      revoked.add(pageId);
    },
    failNext(kind) {
      pending = kind;
    },
    pageTokenFor(pageId) {
      return token(pageId);
    },
    loginUrl(args) {
      return options.configured === false ? null : metaLoginUrl(FAKE_APP, args);
    },
    async exchangeLoginCode(code) {
      gate("exchangeLoginCode");
      if (!/^code-[A-Za-z0-9-]+$/.test(code)) throw new MetaError("invalid_request", "fake Meta: code not issued by the fake dialog");
      seq += 1;
      return { userToken: `EAAfakeUser${seq}`, expiresAt: new Date(Date.now() + 3600_000) };
    },
    async extendUserToken(userToken) {
      gate("extendUserToken");
      userTokenOf(userToken);
      seq += 1;
      return { userToken: `EAAfakeLong${seq}`, expiresAt: new Date(Date.now() + 60 * 86400_000) };
    },
    async grantedPermissions(userToken) {
      gate("grantedPermissions");
      userTokenOf(userToken);
      return [...permissions];
    },
    async listPages(userToken) {
      gate("listPages");
      userTokenOf(userToken);
      return pages.filter((p) => !revoked.has(p.pageId)).map((p): MetaPageChoice => ({ pageId: p.pageId, name: p.name, pageToken: token(p.pageId), instagram: p.instagram }));
    },
    async checkPageToken(pageToken, pageId) {
      gate("checkPageToken");
      if (revoked.has(pageId) || pageToken !== token(pageId)) throw new MetaError("unauthorized", "fake Meta: the Page token no longer works", 400);
    },
  };
}
