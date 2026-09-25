import type { DataBackend } from "@/app/_lib/data-backend";
import { realOwnerConditionsMet, REAL_OWNER_LINK_CONDITIONS } from "./copy";
import { mintPhotoLink, type TenantFacts } from "./link";
import { PHOTO_LINK_TTL_DAYS } from "./token";
import type { OwnerBytesStore, PhotoTables } from "./tables";

/**
 * `scripts/photo-link.ts`, the logic. ADR-0019 decision 1; INV-14 ruling
 * 2026-09-25 (U2).
 *
 *   npm run photo-link -- <slug> [--origin https://host] [--not-a-real-owner]
 *   npm run photo-link -- <slug> --revoke
 *   npm run photo-link -- <slug> --withdraw <media-id>... --operator "First Last"
 *
 * Mint: refuses a tenant with no account attached (and a canceled one),
 * stores only the token's SHA-256 with a 14-day expiry and a 24-photo cap,
 * supersedes the tenant's older open link, and prints the URL exactly once.
 * The URL is the only secret this ever prints; everything else is counts,
 * dates and the slug the operator typed. Against the database it also
 * refuses while the ruling's U2 and U7 are unmet (the link email is slice B),
 * unless the operator states `--not-a-real-owner`, and then says so.
 *
 * Revoke: every open link for the slug dies (an operator revoke).
 *
 * Withdraw (U2, the takedown): for each media id of the slug's owner photos,
 * the stored object is removed first, then the row is marked withdrawn, a
 * terminal state, with the operator's name. Bytes first: the takedown's
 * substance is the object, and a rerun after a failure finishes both. This
 * is the only way an owner photo is taken down; never by hand in SQL.
 *
 * Exit codes: 0 done; 1 refused (the tenant, the gate, an id not found);
 * 2 usage; 3 could not run.
 */

export interface PhotoLinkCliIo {
  out: (line: string) => void;
  err: (line: string) => void;
}

export interface PhotoLinkCliDeps {
  readonly backend: DataBackend;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly tables: () => PhotoTables;
  readonly tenant: TenantFacts;
  readonly bytes: () => OwnerBytesStore;
  readonly now?: () => Date;
  readonly newId?: () => string;
  readonly random?: (size: number) => Uint8Array;
}

export const PHOTO_LINK_USAGE = [
  "usage:",
  "  photo-link <slug> [--origin https://host] [--not-a-real-owner]",
  "  photo-link <slug> --revoke",
  '  photo-link <slug> --withdraw <media-id>... --operator "First Last"',
].join("\n");

export const CONTROL_ORIGIN_ENV = "NORTHLIGHT_CONTROL_ORIGIN";

const SLUG = /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

interface Parsed {
  readonly positional: string[];
  readonly flags: Map<string, string | true>;
}

const VALUE_FLAGS = new Set(["--origin", "--operator"]);
const BOOLEAN_FLAGS = new Set(["--revoke", "--withdraw", "--not-a-real-owner"]);

function parse(argv: readonly string[]): Parsed | string {
  const positional: string[] = [];
  const flags = new Map<string, string | true>();
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i] as string;
    if (VALUE_FLAGS.has(arg)) {
      const value = argv[i + 1];
      if (value === undefined || value.startsWith("--")) return `${arg} needs a value`;
      flags.set(arg, value);
      i += 1;
    } else if (BOOLEAN_FLAGS.has(arg)) {
      flags.set(arg, true);
    } else if (arg.startsWith("--")) {
      return `unknown flag ${arg}`;
    } else {
      positional.push(arg);
    }
  }
  return { positional, flags };
}

export function controlOrigin(flag: string | undefined, env: Readonly<Record<string, string | undefined>>): string | null {
  const raw = flag ?? env[CONTROL_ORIGIN_ENV] ?? `https://${env.CONTROL_DOMAIN?.trim() || "app.northlight.io"}`;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  if (url.pathname !== "/" || url.search || url.hash || url.username || url.password) return null;
  return url.origin;
}

function operatorName(raw: string | true | undefined): string | null {
  if (typeof raw !== "string") return null;
  const name = raw.trim().replace(/\s+/g, " ");
  if (name.length < 2 || name.length > 80 || !/\p{L}/u.test(name) || /\p{Cc}/u.test(name)) return null;
  if (["operator", "cli", "script", "system", "auto", "bot", "test", "unknown"].includes(name.toLowerCase())) return null;
  return name;
}

export async function runPhotoLinkCli(argv: readonly string[], io: PhotoLinkCliIo, deps: PhotoLinkCliDeps): Promise<number> {
  const parsed = parse(argv);
  if (typeof parsed === "string") {
    io.err(`usage     ${parsed}`);
    io.err(PHOTO_LINK_USAGE);
    return 2;
  }
  const { positional, flags } = parsed;
  const slug = positional[0];
  if (!slug || !SLUG.test(slug)) {
    io.err(PHOTO_LINK_USAGE);
    return 2;
  }
  const now = deps.now ?? (() => new Date());

  if (flags.has("--withdraw")) {
    const ids = positional.slice(1);
    const operator = operatorName(flags.get("--operator"));
    if (ids.length === 0 || ids.some((id) => !UUID.test(id)) || operator === null) {
      io.err('usage     --withdraw takes one or more media ids (lowercase uuids) and --operator "First Last"');
      return 2;
    }
    const tables = deps.tables();
    const bytes = deps.bytes();
    let withdrawn = 0;
    let missing = 0;
    for (const id of ids) {
      const row = await tables.ownerMedia.getById(slug, id);
      if (!row) {
        missing += 1;
        continue;
      }
      await bytes.remove({ tenantId: row.tenantId, mediaId: row.id });
      await tables.ownerMedia.markWithdrawn(slug, row.id, { withdrawnBy: operator, at: now().toISOString() });
      withdrawn += 1;
    }
    io.out(`withdrawn ${withdrawn} photo${withdrawn === 1 ? "" : "s"}: stored objects removed, rows marked withdrawn`);
    if (missing > 0) io.out(`not found ${missing} id${missing === 1 ? "" : "s"} (no owner photo of ${slug} has that id)`);
    return missing > 0 ? 1 : 0;
  }

  if (positional.length > 1) {
    io.err(PHOTO_LINK_USAGE);
    return 2;
  }

  if (flags.has("--revoke")) {
    const { revoked } = await deps.tables().photoRequests.revokeOpen(slug, now().toISOString());
    io.out(`revoked   ${revoked} open link${revoked === 1 ? "" : "s"}`);
    return 0;
  }

  const origin = controlOrigin(flags.get("--origin") as string | undefined, deps.env);
  if (origin === null) {
    io.err("usage     --origin must be an http(s) origin with no path, e.g. http://localhost:3000");
    return 2;
  }

  const notRealOwner = flags.get("--not-a-real-owner") === true;
  if (deps.backend === "postgres" && !realOwnerConditionsMet() && !notRealOwner) {
    const unmet = Object.entries(REAL_OWNER_LINK_CONDITIONS)
      .filter(([, met]) => !met)
      .map(([name]) => name)
      .join(", ");
    io.err(`refused   a link against the database may reach a real owner, and the INV-14 ruling's conditions are unmet: ${unmet}.`);
    io.err("          The link email (slice B) meets them. For a test tenant, rerun with --not-a-real-owner.");
    return 1;
  }

  const outcome = await mintPhotoLink(slug, {
    tables: deps.tables(),
    tenant: deps.tenant,
    now,
    ...(deps.newId ? { newId: deps.newId } : {}),
    ...(deps.random ? { random: deps.random } : {}),
  });

  switch (outcome.kind) {
    case "unknown_tenant":
      io.err(`refused   no tenant has the slug ${slug}`);
      return 1;
    case "unclaimed":
      io.err(`refused   ${slug} is not claimed. A photo link is minted only for a tenant with an account attached (ADR-0019 decision 1).`);
      return 1;
    case "canceled":
      io.err(`refused   ${slug} is canceled. A photo link is minted only for a claimed, active or past-due tenant.`);
      return 1;
    case "no_pack":
      io.err(`refused   ${slug} has no recorded industry pack, so there is no photo list to ask for. Generate the site first.`);
      return 1;
    case "minted":
      io.out(`minted    1 link for ${slug}; ${outcome.superseded} older open link${outcome.superseded === 1 ? "" : "s"} superseded`);
      io.out(`expires   ${outcome.expiresAt} (${PHOTO_LINK_TTL_DAYS} days), or at I'm done, ${outcome.maxPhotos} photos, a newer link, or a revoke`);
      if (notRealOwner) io.out("warning   minted under --not-a-real-owner: do not send this link to a customer (INV-14 ruling, U2 and U7)");
      io.out(`url       ${origin}/u/${outcome.token}`);
      return 0;
  }
}
