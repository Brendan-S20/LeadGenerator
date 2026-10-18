import { fakeDomainProvider } from "./fake";
import { vercelDomainProvider } from "./vercel";
import type { DomainProvider } from "./types";

export * from "./types";
export { defaultRecords, fakeDomainProvider, type FakeDomainProvider } from "./fake";
export { vercelDomainProvider } from "./vercel";

let fake: ReturnType<typeof fakeDomainProvider> | null = null;

/** The live adapter in postgres mode, the process-local fake otherwise. */
export function selectDomainProvider(env: Readonly<Record<string, string | undefined>> = process.env): DomainProvider {
  if ((env.DATA_BACKEND ?? "").trim() === "postgres") return vercelDomainProvider();
  fake ??= fakeDomainProvider();
  return fake;
}
