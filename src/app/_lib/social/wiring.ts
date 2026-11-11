import { selectDataBackend } from "@/app/_lib/data-backend";
import { httpMetaProvider, readMetaAppConfig, readSocialTokenKey, type MetaProvider } from "@/lib/providers/meta";
import { memorySocialStore, type SocialStore } from "@/lib/providers/db/social-connections";
import type { SocialDeps } from "./connect";

/**
 * Production wiring for the social connection (issue #179). The store is
 * null in postgres mode until migration 0058 is approved and applied and
 * the postgres adapter lands (the 0046 precedent); files mode gets an
 * in-memory store for local runs. With no store or no sealing key,
 * /account/social shows its unavailable line and every action refuses.
 *
 * The Meta app's id and secret and the sealing key are read from the
 * environment only. No owner token is stored anywhere.
 */

let shared: SocialStore | null | undefined;
let storeOverride: SocialStore | null | undefined;
let metaOverride: MetaProvider | null = null;
let keyOverride: Buffer | null | undefined;

export function appSocialStore(): SocialStore | null {
  if (storeOverride !== undefined) return storeOverride;
  if (shared === undefined) shared = selectDataBackend() === "postgres" ? null : memorySocialStore();
  return shared;
}

export function appMetaProvider(): MetaProvider {
  return metaOverride ?? httpMetaProvider({ config: readMetaAppConfig(process.env) });
}

/** The sealing key, or null while unset. A malformed key throws, so it is never half-read. */
export function appSocialTokenKey(): Buffer | null {
  return keyOverride !== undefined ? keyOverride : readSocialTokenKey(process.env);
}

export function appSocialDeps(): SocialDeps {
  return { store: appSocialStore(), meta: appMetaProvider(), key: appSocialTokenKey() };
}

/** Test hooks. `undefined` restores the real value; null stands for "not wired". */
export function setSocialStoreForTests(store: SocialStore | null | undefined): void {
  storeOverride = store;
}
export function setMetaProviderForTests(meta: MetaProvider | null): void {
  metaOverride = meta;
}
export function setSocialTokenKeyForTests(key: Buffer | null | undefined): void {
  keyOverride = key;
}
