import type { CommandServiceTable } from "@/lib/providers/db";
import { fakeCommandService } from "@/lib/providers/db/command-service-fake";

/**
 * The files backend's Command service tables: the fake Db's over in-process
 * maps keyed by slug, as the review request list. A local server forgets them
 * on restart.
 */

const bySlug = (slug: string) => ({ id: slug });
const build = () => fakeCommandService({ tenantOrThrow: (_op, slug) => bySlug(slug), tenantBySlug: bySlug, slugOf: (id) => id });

let table = build();
let installed: CommandServiceTable | null = null;

export function memoryCommandService(): CommandServiceTable {
  return installed ?? table.commandService;
}

/** Tests: install a table, or null for a fresh memory one. */
export function installMemoryCommandServiceForTests(store: CommandServiceTable | null): void {
  installed = store;
  table = build();
}
