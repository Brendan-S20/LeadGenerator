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

export interface FakeMetaPost {
  readonly id: string;
  readonly url: string;
  readonly at: Date;
  readonly kind: "page" | "instagram";
  readonly target: string;
  readonly text: string;
  readonly link: string | null;
  readonly photoUrl: string | null;
}

export interface FakeMeta extends MetaProvider {
  readonly calls: string[];
  /** Every post the fake accepted, in order. Nothing leaves the process. */
  readonly posts: FakeMetaPost[];
  /** Takes the app's access to this Page away, as the owner would at Facebook. */
  revokePage(pageId: string): void;
  /** Makes the next call fail with this kind, once. */
  failNext(kind: MetaErrorKind): void;
  /** The next publish goes out, then answers as if the connection dropped: the outcome a timeout loses. */
  loseNextAnswer(): void;
  pageTokenFor(pageId: string): string;
}

export const FAKE_APP = { appId: "1681049443552293", appSecret: "fake-secret-never-logged", configId: null } as const;

export function fakeMetaProvider(options: { pages?: readonly FakeMetaPage[]; permissions?: readonly string[]; configured?: boolean } = {}): FakeMeta {
  const pages = [...(options.pages ?? [])];
  const permissions = [...(options.permissions ?? META_REQUESTED_PERMISSIONS)];
  const revoked = new Set<string>();
  const calls: string[] = [];
  const posts: FakeMetaPost[] = [];
  let pending: MetaErrorKind | null = null;
  let loseAnswer = false;
  const answer = (p: FakeMetaPost): { id: string; url: string } => {
    posts.push(p);
    if (loseAnswer) {
      loseAnswer = false;
      throw new MetaError("unavailable", "fake Meta: the answer was lost after the post went out");
    }
    return { id: p.id, url: p.url };
  };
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

  const pageOfToken = (pageToken: string) => pages.find((p) => token(p.pageId) === pageToken && !revoked.has(p.pageId)) ?? null;

  return {
    calls,
    posts,
    revokePage(pageId) {
      revoked.add(pageId);
    },
    failNext(kind) {
      pending = kind;
    },
    loseNextAnswer() {
      loseAnswer = true;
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
    async publishPagePost(args) {
      gate("publishPagePost");
      if (revoked.has(args.pageId) || args.pageToken !== token(args.pageId)) throw new MetaError("unauthorized", "fake Meta: the Page token no longer works", 400);
      if (!args.message.trim()) throw new MetaError("invalid_request", "fake Meta: empty message");
      seq += 1;
      const id = `${args.pageId}_${9000 + seq}`;
      return answer({ id, url: `https://www.facebook.com/${id}`, at: new Date(), kind: "page", target: args.pageId, text: args.message, link: args.link ?? null, photoUrl: args.photoUrl ?? null });
    },
    async publishInstagramPhoto(args) {
      gate("publishInstagramPhoto");
      const page = pageOfToken(args.pageToken);
      if (!page || page.instagram?.id !== args.igAccountId) throw new MetaError("unauthorized", "fake Meta: the Page token does not reach that Instagram account", 400);
      if (!args.photoUrl) throw new MetaError("invalid_request", "fake Meta: Instagram needs a photo");
      seq += 1;
      const id = `1790000000${seq}`;
      return answer({ id, url: `https://www.instagram.com/p/fake${seq}/`, at: new Date(), kind: "instagram", target: args.igAccountId, text: args.caption, link: null, photoUrl: args.photoUrl });
    },
    async findPagePost(args) {
      gate("findPagePost");
      const hit = posts.find((p) => p.kind === "page" && p.target === args.pageId && p.text.trim() === args.message.trim());
      return hit ? { id: hit.id, url: hit.url } : null;
    },
    async findInstagramPost(args) {
      gate("findInstagramPost");
      const hit = posts.find((p) => p.kind === "instagram" && p.target === args.igAccountId && p.text.trim() === args.caption.trim());
      return hit ? { id: hit.id, url: hit.url } : null;
    },
  };
}
