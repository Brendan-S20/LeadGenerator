import { hasOwnerMethods, leadStore, type LeadStore } from "./store";

/**
 * The operator's requester-deletion CLI (ADR-0028 decision 5; compliance ll2
 * condition 5: "the requester-deletion CLI is built and journaled with counts
 * only"; ll3b P14). A requester who writes to CustomerReady names the business;
 * the operator deletes that person's requests on that one tenant, matched by
 * phone digits or email, and journals the count printed here. Nothing a
 * requester gave is ever printed.
 *
 *   npm run leads -- delete --slug <tenant> --phone <number>
 *   npm run leads -- delete --slug <tenant> --email <address>
 */

export interface RequesterCliIo {
  out(line: string): void;
  err(line: string): void;
}

const USAGE = ["usage:", "  leads delete --slug <tenant> --phone <number>", "  leads delete --slug <tenant> --email <address>"].join("\n");
const SLUG = /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/;

function flag(args: readonly string[], name: string): string | null {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] !== undefined ? (args[i + 1] as string) : null;
}

export async function runRequesterCli(argv: readonly string[], io: RequesterCliIo, deps: { store: LeadStore | null } = { store: leadStore() }): Promise<number> {
  const [verb, ...rest] = argv;
  if (verb !== "delete") {
    io.err(USAGE);
    return 1;
  }
  const slug = flag(rest, "slug");
  const phone = flag(rest, "phone");
  const email = flag(rest, "email");
  if (slug === null || !SLUG.test(slug)) {
    io.err("a tenant --slug is required");
    return 1;
  }
  if (phone === null && email === null) {
    io.err("a --phone or an --email is required");
    return 1;
  }
  if (phone !== null && phone.replace(/\D/g, "").length < 7) {
    io.err("--phone needs at least 7 digits");
    return 1;
  }
  if (email !== null && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
    io.err("--email is not an address");
    return 1;
  }
  const store = deps.store;
  if (store === null || !hasOwnerMethods(store)) {
    io.err("unavailable: no lead store with requester deletion on this backend; nothing changed");
    return 4;
  }
  const n = await store.deleteForRequester(slug, { ...(phone !== null ? { phone } : {}), ...(email !== null ? { email } : {}) });
  io.out(`deleted ${n} request${n === 1 ? "" : "s"} for ${slug}`);
  return 0;
}
