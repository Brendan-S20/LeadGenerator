import { z } from "zod";
import { DEFAULT_APEX_IP, DEFAULT_CNAME } from "./fake";
import { DomainProviderError, type DnsRecord, type DomainProvider, type DomainState, type SslStatus } from "./types";

/**
 * Vercel REST adapter (ADR-0030). Reads HOSTING_VERCEL_TOKEN,
 * HOSTING_VERCEL_PROJECT_ID and the optional HOSTING_VERCEL_TEAM_ID at call
 * time, each falling back to VERCEL_API_TOKEN, VERCEL_PROJECT_ID and
 * VERCEL_TEAM_ID when unset (Vercel's dashboard refuses user variables with
 * the VERCEL_ prefix, so production carries the HOSTING_ names). Refuses to
 * run without a token and a project, and never puts the token in an error, a
 * log line or a return value.
 *
 *   POST   /v10/projects/{project}/domains                 attach (apex, then www redirect)
 *   GET    /v9/projects/{project}/domains/{domain}         verification state
 *   POST   /v9/projects/{project}/domains/{domain}/verify  ask Vercel to verify again
 *   GET    /v6/domains/{domain}/config                     apex: misconfigured and the recommended A
 *   GET    /v6/domains/www.{domain}/config                 www: misconfigured and the recommended CNAME
 *   GET    /v8/certs                                       the team's certificates, for the SSL state
 *   DELETE /v9/projects/{project}/domains/{domain}         remove
 *
 * The certificate list is read only once the domain is verified and
 * configured: before that Vercel cannot issue one, so the state is pending.
 * A cert counts as issued only when a current one names the apex and one
 * names www (exactly, or as *.{domain}), and only when it states its expiry.
 *
 * An attach that fails part way takes off the names it had just added, so a
 * domain is not left on the project with no row to remove it by.
 *
 * 8 s deadline per request. POST and DELETE are not retried.
 */

export const VERCEL_API = "https://api.vercel.com";
export const DEADLINE_MS = 8_000;

const Verification = z.object({ type: z.string(), domain: z.string(), value: z.string() });
const ProjectDomain = z.object({
  name: z.string(),
  verified: z.boolean(),
  verification: z.array(Verification).optional(),
});
const Recommended = z.array(z.object({ rank: z.number(), value: z.union([z.string(), z.array(z.string())]) })).optional();
const DomainConfig = z.object({
  misconfigured: z.boolean(),
  recommendedIPv4: Recommended,
  recommendedCNAME: Recommended,
});
const Cert = z.object({
  cns: z.array(z.string()),
  expiresAt: z.number().optional(),
  expiration: z.union([z.number(), z.string()]).optional(),
});
const CertList = z.object({
  certs: z.array(Cert),
  pagination: z.object({ next: z.number().nullable().optional() }).optional(),
});
type CertEntry = z.infer<typeof Cert>;
/** Pages of 100 read at most, so a large team cannot hold a check open. */
export const CERT_PAGES_MAX = 10;
const ErrorBody = z.object({ error: z.object({ code: z.string().optional() }).optional() });

export interface VercelEnv {
  readonly HOSTING_VERCEL_TOKEN?: string;
  readonly HOSTING_VERCEL_PROJECT_ID?: string;
  readonly HOSTING_VERCEL_TEAM_ID?: string;
  readonly VERCEL_API_TOKEN?: string;
  readonly VERCEL_PROJECT_ID?: string;
  readonly VERCEL_TEAM_ID?: string;
}

export interface VercelDeps {
  readonly env?: VercelEnv;
  readonly fetch?: typeof fetch;
  readonly now?: () => Date;
}

function firstValue(list: z.infer<typeof Recommended>): string | null {
  if (!list || list.length === 0) return null;
  const best = [...list].sort((a, b) => a.rank - b.rank)[0];
  if (!best) return null;
  const v = Array.isArray(best.value) ? best.value[0] : best.value;
  return typeof v === "string" && v.length > 0 ? v.replace(/\.$/, "") : null;
}

function txtName(recordDomain: string, apex: string): string {
  if (recordDomain === apex) return "@";
  return recordDomain.endsWith(`.${apex}`) ? recordDomain.slice(0, -(apex.length + 1)) : recordDomain;
}

function expiryOf(cert: CertEntry): number | null {
  const raw = cert.expiresAt ?? cert.expiration;
  if (raw === undefined) return null;
  const ms = typeof raw === "number" ? raw : new Date(raw).getTime();
  return Number.isFinite(ms) ? ms : null;
}

function covers(cert: CertEntry, host: string, apex: string): boolean {
  const cns = cert.cns.map((n) => n.toLowerCase().replace(/\.$/, ""));
  return cns.includes(host) || (host !== apex && cns.includes(`*.${apex}`));
}

/** Issued, pending or failed from the team's certificate list (see the header). */
export function sslFromCerts(certs: readonly CertEntry[], apex: string, now: Date): SslStatus {
  const t = now.getTime();
  const current = (host: string) => certs.some((c) => covers(c, host, apex) && (expiryOf(c) ?? 0) > t);
  if (current(apex) && current(`www.${apex}`)) return "issued";
  if (current(apex)) return "pending";
  const expired = certs.some((c) => {
    const at = expiryOf(c);
    return covers(c, apex, apex) && at !== null && at <= t;
  });
  return expired ? "failed" : "pending";
}

export function vercelDomainProvider(deps: VercelDeps = {}): DomainProvider {
  function config(op: string) {
    const env = deps.env ?? (process.env as VercelEnv);
    const token = env.HOSTING_VERCEL_TOKEN?.trim() || env.VERCEL_API_TOKEN?.trim();
    const project = env.HOSTING_VERCEL_PROJECT_ID?.trim() || env.VERCEL_PROJECT_ID?.trim();
    if (!token || !project) throw new DomainProviderError("not_configured", op, "HOSTING_VERCEL_TOKEN and HOSTING_VERCEL_PROJECT_ID must be set.");
    const team = env.HOSTING_VERCEL_TEAM_ID?.trim() || env.VERCEL_TEAM_ID?.trim();
    return { token, project: encodeURIComponent(project), query: team ? `?teamId=${encodeURIComponent(team)}` : "" };
  }

  async function call(op: string, method: string, path: string, body?: unknown): Promise<{ status: number; json: unknown }> {
    const { token } = config(op);
    const doFetch = deps.fetch ?? fetch;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), DEADLINE_MS);
    try {
      const res = await doFetch(`${VERCEL_API}${path}`, {
        method,
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: controller.signal,
        cache: "no-store",
      });
      const text = await res.text();
      let json: unknown = null;
      try {
        json = text ? JSON.parse(text) : null;
      } catch {
        json = null;
      }
      return { status: res.status, json };
    } catch {
      // The original error can carry the request, headers included. Never rethrow it.
      throw new DomainProviderError("unavailable", op, "Vercel did not answer.");
    } finally {
      clearTimeout(timer);
    }
  }

  function failure(op: string, status: number, json: unknown): DomainProviderError {
    const code = ErrorBody.safeParse(json).data?.error?.code ?? "";
    if (status === 404) return new DomainProviderError("not_found", op, "Domain is not on the project.");
    if (status === 409 || /in_use|already/.test(code)) return new DomainProviderError("taken", op, "Domain is in use elsewhere.");
    if (status === 400) return new DomainProviderError("invalid", op, "Vercel refused the domain name.");
    return new DomainProviderError("unavailable", op, `Vercel answered ${status}.`);
  }

  async function state(op: string, domain: string, verifyFirst: boolean): Promise<DomainState> {
    const { project, query } = config(op);
    const name = encodeURIComponent(domain);
    let pd: z.infer<typeof ProjectDomain> | null = null;
    if (verifyFirst) {
      const v = await call(op, "POST", `/v9/projects/${project}/domains/${name}/verify${query}`);
      const parsed = ProjectDomain.safeParse(v.json);
      if (v.status < 300 && parsed.success) pd = parsed.data;
    }
    if (pd === null) {
      const g = await call(op, "GET", `/v9/projects/${project}/domains/${name}${query}`);
      if (g.status >= 300) throw failure(op, g.status, g.json);
      const parsed = ProjectDomain.safeParse(g.json);
      if (!parsed.success) throw new DomainProviderError("unavailable", op, "Unexpected project domain response.");
      pd = parsed.data;
    }
    const apexCfg = await domainConfig(op, name, query);
    const wwwCfg = await domainConfig(op, encodeURIComponent(`www.${domain}`), query);

    // Each value is the one Vercel recommends for that exact name: the A from
    // the apex's config, the CNAME from www's (Vercel can give a project its
    // own CNAME target). The defaults stand in only when a list is empty.
    const records: DnsRecord[] = [
      { type: "A", name: "@", value: firstValue(apexCfg.recommendedIPv4) ?? DEFAULT_APEX_IP },
      { type: "CNAME", name: "www", value: firstValue(wwwCfg.recommendedCNAME) ?? firstValue(apexCfg.recommendedCNAME) ?? DEFAULT_CNAME },
    ];
    for (const v of pd.verification ?? []) {
      if (v.type.toUpperCase() === "TXT") records.push({ type: "TXT", name: txtName(v.domain, domain), value: v.value });
    }
    const status = !pd.verified ? "verifying" : apexCfg.misconfigured || wwwCfg.misconfigured ? "misconfigured" : "verified";
    const ssl = status === "verified" ? await certState(op, domain, query) : "pending";
    return { domain, status, records, ssl };
  }

  async function domainConfig(op: string, encodedName: string, query: string): Promise<z.infer<typeof DomainConfig>> {
    const c = await call(op, "GET", `/v6/domains/${encodedName}/config${query}`);
    const cfg = DomainConfig.safeParse(c.json);
    if (c.status >= 300 || !cfg.success) throw new DomainProviderError("unavailable", op, "Unexpected domain config response.");
    return cfg.data;
  }

  async function certState(op: string, domain: string, query: string): Promise<SslStatus> {
    const certs: CertEntry[] = [];
    let until: number | null = null;
    for (let page = 0; page < CERT_PAGES_MAX; page += 1) {
      const params = new URLSearchParams(query.replace(/^\?/, ""));
      params.set("limit", "100");
      if (until !== null) params.set("until", String(until));
      const r = await call(op, "GET", `/v8/certs?${params.toString()}`);
      const parsed = CertList.safeParse(r.json);
      if (r.status >= 300 || !parsed.success) throw new DomainProviderError("unavailable", op, "Unexpected certificate list response.");
      certs.push(...parsed.data.certs);
      until = parsed.data.pagination?.next ?? null;
      if (until === null) break;
    }
    return sslFromCerts(certs, domain, (deps.now ?? (() => new Date()))());
  }

  return {
    async attach(domain) {
      const op = "domains.attach";
      const { project, query } = config(op);
      // What this call put on the project, so a later failure can take it off
      // again. A name that was already there (409) is never in the list.
      const added: string[] = [];
      try {
        const apex = await call(op, "POST", `/v10/projects/${project}/domains${query}`, { name: domain });
        if (apex.status >= 300 && apex.status !== 409) throw failure(op, apex.status, apex.json);
        if (apex.status === 409) {
          // 409 is also what Vercel answers when this project already has it.
          const existing = await call(op, "GET", `/v9/projects/${project}/domains/${encodeURIComponent(domain)}${query}`);
          if (existing.status >= 300) throw failure(op, 409, apex.json);
        } else {
          added.push(domain);
        }
        const www = await call(op, "POST", `/v10/projects/${project}/domains${query}`, { name: `www.${domain}`, redirect: domain, redirectStatusCode: 308 });
        if (www.status >= 300 && www.status !== 409) throw failure(op, www.status, www.json);
        if (www.status !== 409) added.push(`www.${domain}`);
        return await state(op, domain, false);
      } catch (error) {
        // Best effort, www first. The first failure is the one reported.
        for (const name of added.reverse()) {
          await call(op, "DELETE", `/v9/projects/${project}/domains/${encodeURIComponent(name)}${query}`).catch(() => undefined);
        }
        throw error;
      }
    },
    check(domain) {
      return state("domains.check", domain, true);
    },
    async remove(domain) {
      const op = "domains.remove";
      const { project, query } = config(op);
      for (const name of [`www.${domain}`, domain]) {
        const r = await call(op, "DELETE", `/v9/projects/${project}/domains/${encodeURIComponent(name)}${query}`);
        if (r.status >= 300 && r.status !== 404) throw failure(op, r.status, r.json);
      }
    },
  };
}
