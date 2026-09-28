import { PreviewSlug } from "@/app/_lib/preview-token";
import { loadProspect } from "@/app/_lib/sites/store";
import { siteLinkFor } from "@/app/_lib/photos/wiring";

/**
 * `npm run preview:link <slug>`, the logic (backlog 10b). Mints a share link
 * for a prospect's preview with the one recipe the product uses everywhere a
 * link is handed out: the tenant host plus a derived share token, ADR-0008
 * (`siteLinkFor` in `src/app/_lib/photos/wiring.ts`, the link the account
 * page and the owner emails carry). It replaces the two-line `mint.mts` the
 * doc comment in `src/app/_lib/preview-token.ts` describes.
 *
 * The link is a credential: whoever holds it sees the preview for the token's
 * life (30 days, the claim window). So the URL goes to stdout and nowhere
 * else, alone on its line, and nothing else this prints (usage, a refusal, an
 * error) ever contains it or the token. Pipe it where it is needed.
 *
 * Refuses a slug that is not a DNS label (the token cannot sign it) and a
 * slug with no prospect record in this process's store, files or postgres by
 * `DATA_BACKEND`, because a link to a preview that 404s is worse than no link.
 * Refuses without `PREVIEW_SHARE_SECRET`, as the token itself does.
 *
 * Why this lives under `_lib/media/`: sprint jj's ownership map gave the 10b
 * script to this owner's paths, and vitest runs only `src/**`. It depends on
 * nothing in media.
 *
 * Exit codes: 0 printed; 1 no such prospect; 2 usage; 3 could not run
 * (no secret, store unreadable).
 */

export interface PreviewLinkIo {
  out: (line: string) => void;
  err: (line: string) => void;
}

export interface PreviewLinkDeps {
  /** True when the store holds a prospect record for the slug. Throws when the store cannot be read. */
  readonly prospectExists: (slug: string) => Promise<boolean>;
  /** The share link. Throws when no token can be minted (no secret). */
  readonly link: (slug: string) => Promise<string>;
}

/** What `scripts/preview-link.ts` binds: the store's own prospect read and the product's one link recipe. */
export const previewLinkDeps: PreviewLinkDeps = {
  prospectExists: async (slug) => (await loadProspect(slug)) !== null,
  link: siteLinkFor,
};

export const PREVIEW_LINK_USAGE = "usage: npm run preview:link <slug>";

/** An error as its class name only: a message could carry anything, and this CLI prints a credential. */
function className(err: unknown): string {
  return err instanceof Error && /^[A-Za-z][A-Za-z0-9_]{0,47}$/.test(err.name) ? err.name : "Error";
}

export async function runPreviewLinkCli(argv: readonly string[], io: PreviewLinkIo, deps: PreviewLinkDeps): Promise<number> {
  if (argv.length !== 1 || (argv[0] as string).startsWith("-")) {
    io.err(PREVIEW_LINK_USAGE);
    return 2;
  }
  const parsed = PreviewSlug.safeParse(argv[0]);
  if (!parsed.success) {
    io.err(`refused: not a tenant slug (lowercase letters, digits and hyphens, 1 to 63 characters)\n${PREVIEW_LINK_USAGE}`);
    return 2;
  }
  const slug = parsed.data;

  let exists: boolean;
  try {
    exists = await deps.prospectExists(slug);
  } catch (err) {
    io.err(`could not run: the prospect store could not be read (${className(err)})`);
    return 3;
  }
  if (!exists) {
    io.err(`refused: no prospect record for ${slug}; no link was minted`);
    return 1;
  }

  let url: string;
  try {
    url = await deps.link(slug);
  } catch (err) {
    io.err(`could not run: no share link can be minted (${className(err)}). PREVIEW_SHARE_SECRET must be set, 32 characters or more.`);
    return 3;
  }
  io.out(url);
  return 0;
}
