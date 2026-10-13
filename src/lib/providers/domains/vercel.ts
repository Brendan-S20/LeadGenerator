import { z } from "zod";
import { DEFAULT_APEX_IP, DEFAULT_CNAME } from "./fake";
import { DomainProviderError, type DnsRecord, type DomainProvider, type DomainState } from "./types";

/**
 * Vercel REST adapter (ADR-0030). Reads VERCEL_API_TOKEN, VERCEL_PROJECT_ID and
 * the optional VERCEL_TEAM_ID at call time, refuses to run without the first
 * two, and never puts the token in an error, a log line or a return value.
 *
 *   POST   /v10/projects/{project}/domains                 attach (apex, then www redirect)
 *   GET    /v9/projects/{project}/domains/{domain}         verification state
 *   POST   /v9/projects/{project}/domains/{domain}/verify  ask Vercel to verify again
 *   GET    /v6/domains/{domain}/config                     misconfigured and recommended records
 *   DELETE /v9/projects/{project}/domains/{domain}         remove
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
const ErrorBody = z.object({ error: z.object({ code: z.string().optional() }).optional() });

export interface VercelEnv {
  readonly VERCEL_API_TOKEN?: string;
  readonly VERCEL_PROJECT_ID?: string;
  readonly VERCEL_TEAM_ID?: string;
}

export interface VercelDeps {
  readonly env?: VercelEnv;
  readonly fetch?: typeof fetch;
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

export function vercelDomainProvider(deps: VercelDeps = {}): DomainProvider {
  function config(op: string) {
    const env = deps.env ?? (process.env as VercelEnv);
    const token = env.VERCEL_API_TOKEN?.trim();
    const project = env.VERCEL_PROJECT_ID?.trim();
    if (!token || !project) throw new DomainProviderError("not_configured", op, "VERCEL_API_TOKEN and VERCEL_PROJECT_ID must be set.");
    const team = env.VERCEL_TEAM_ID?.trim();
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
    const c = await call(op, "GET", `/v6/domains/${name}/config${query}`);
    const cfg = DomainConfig.safeParse(c.json);
    if (c.status >= 300 || !cfg.success) throw new DomainProviderError("unavailable", op, "Unexpected domain config response.");

    const records: DnsRecord[] = [
      { type: "A", name: "@", value: firstValue(cfg.data.recommendedIPv4) ?? DEFAULT_APEX_IP },
      { type: "CNAME", name: "www", value: firstValue(cfg.data.recommendedCNAME) ?? DEFAULT_CNAME },
    ];
    for (const v of pd.verification ?? []) {
      if (v.type.toUpperCase() === "TXT") records.push({ type: "TXT", name: txtName(v.domain, domain), value: v.value });
    }
    const status = !pd.verified ? "verifying" : cfg.data.misconfigured ? "misconfigured" : "verified";
    return { domain, status, records };
  }

  return {
    async attach(domain) {
      const op = "domains.attach";
      const { project, query } = config(op);
      const apex = await call(op, "POST", `/v10/projects/${project}/domains${query}`, { name: domain });
      if (apex.status >= 300 && apex.status !== 409) throw failure(op, apex.status, apex.json);
      if (apex.status === 409) {
        // 409 is also what Vercel answers when this project already has it.
        const existing = await call(op, "GET", `/v9/projects/${project}/domains/${encodeURIComponent(domain)}${query}`);
        if (existing.status >= 300) throw failure(op, 409, apex.json);
      }
      const www = await call(op, "POST", `/v10/projects/${project}/domains${query}`, { name: `www.${domain}`, redirect: domain, redirectStatusCode: 308 });
      if (www.status >= 300 && www.status !== 409) throw failure(op, www.status, www.json);
      return state(op, domain, false);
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
