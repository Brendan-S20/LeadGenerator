import { defaultRoots } from "@/app/_lib/sites/store";
import { defaultStoreRoot } from "@/app/_lib/billing/store";
import { defaultInterestRoot } from "@/app/api/interest/store";
import { DEFAULT_OUTBOX_DIR } from "@/lib/providers/email";

/**
 * Every file store the back house reads, in one object.
 *
 * The console owns no store of its own. It is a reader over the five that
 * already exist, and each of those keeps its own `default*Root()` with its own
 * environment override; this only gathers them so a page takes one argument
 * and a test points the whole console at a temp directory in one line.
 *
 * The outbox is the one root with no existing reader-side override: the fake
 * email provider takes its directory as an explicit option
 * (`writeOutbox({ dir })`) rather than from the environment, so
 * `NORTHLIGHT_OUTBOX_DIR` here is read side only. Setting it does not move
 * where the fake writes; it moves where the console looks. That asymmetry is
 * deliberate, since the writer is a provider and the environment is not its
 * configuration surface.
 */
export interface OpsRoots {
  prospectsRoot: string;
  sitesRoot: string;
  subscriptionsRoot: string;
  interestRoot: string;
  outboxRoot: string;
}

export function defaultOpsRoots(): OpsRoots {
  const sites = defaultRoots();
  return {
    prospectsRoot: sites.prospectsRoot,
    sitesRoot: sites.sitesRoot,
    subscriptionsRoot: defaultStoreRoot().subscriptionsRoot,
    interestRoot: defaultInterestRoot().interestRoot,
    outboxRoot: process.env.NORTHLIGHT_OUTBOX_DIR ?? DEFAULT_OUTBOX_DIR,
  };
}
