/**
 * The C2 network pass behind the landing's row 4 (docs/03 "Ruling 2026-09-29
 * (sprint kk4)", C2, and the C2-R follow-up). Every page of every design on
 * the shipping build's preview route (real share cookie), headless Chromium at
 * 390 and 1280, every request from navigation to load plus two seconds idle,
 * counted by host, and every Log-domain entry (CSP violations land there).
 *
 *   node scripts/landing-proof-network.mjs <port> <tokens json file> <out json>
 *
 * Tracked copy of the kk4 harness (out/kk-landing-v3/proof/network.mjs, the
 * same file in out/kk-landing-v5/proof), changed for C2-R: each load records
 * the origin it loaded (scheme, host, port, read from the page's final URL,
 * not from the URL asked for) and an ISO timestamp for when the load started
 * and when its counting window closed. `NetworkLog` in
 * src/app/control/_components/landing-proof.ts is the schema; a log without
 * both on every load is refused there, so a record built on it cannot print
 * row 4.
 *
 * Run it only against a scratch build outside the repo root, with
 * SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY unset and DATA_BACKEND=files.
 */
import { chromium } from "playwright";
import { readFileSync, writeFileSync } from "node:fs";

const [port, tokFile, out] = process.argv.slice(2);
if (!port || !tokFile || !out) throw new Error("usage: landing-proof-network.mjs <port> <tokens json file> <out json>");
const tokens = JSON.parse(readFileSync(tokFile, "utf8"));
const PAGES = ["/", "/roof-replacement", "/roof-repair", "/gutters-and-siding", "/about", "/contact"];
const CHROMIUM = process.env.PW_CHROMIUM ?? "/opt/pw-browsers/chromium";

/** The origin a page actually loaded, with the port made explicit. */
function originOf(href) {
  const u = new URL(href);
  const scheme = u.protocol.replace(/:$/, "");
  const port = u.port ? Number(u.port) : scheme === "https" ? 443 : 80;
  return { scheme, host: u.hostname, port };
}

const b = await chromium.launch({ executablePath: CHROMIUM, args: ["--host-resolver-rules=MAP *.customerready.app 127.0.0.1", "--no-proxy-server"] });
const loads = [];
for (const [theme, token] of Object.entries(tokens)) {
  for (const [w, h] of [[390, 844], [1280, 900]]) {
    for (const path of PAGES) {
      const asked = `proof-${theme}.customerready.app:${port}`;
      const ctx = await b.newContext({ viewport: { width: w, height: h } });
      await ctx.addCookies([{ name: "nl_preview", value: token, domain: `proof-${theme}.customerready.app`, path: "/" }]);
      const p = await ctx.newPage();
      const cdp = await ctx.newCDPSession(p);
      const requests = [], log = [];
      await cdp.send("Log.enable");
      cdp.on("Log.entryAdded", ({ entry }) => log.push({ source: entry.source, level: entry.level, text: entry.text }));
      p.on("request", (r) => requests.push(r.url()));
      const startedAt = new Date().toISOString();
      const res = await p.goto(`http://${asked}${path}`, { waitUntil: "load" });
      await p.waitForTimeout(2000);
      const finishedAt = new Date().toISOString();
      const loaded = new URL(p.url());
      const offHost = requests.filter((u) => !u.startsWith("data:") && new URL(u).host !== loaded.host);
      loads.push({
        theme,
        width: w,
        path,
        origin: originOf(loaded.href),
        startedAt,
        finishedAt,
        status: res ? res.status() : 0,
        requests: requests.length,
        offHost,
        csp: log.filter((e) => /Content Security Policy|Refused to/i.test(e.text)).length,
      });
      await ctx.close();
    }
  }
}
await b.close();
writeFileSync(out, JSON.stringify(loads, null, 1));
console.log(
  `loads ${loads.length}, requests ${loads.reduce((n, l) => n + l.requests, 0)}, offHost ${loads.reduce((n, l) => n + l.offHost.length, 0)}, non-200 ${loads.filter((l) => l.status !== 200).length}, csp ${loads.reduce((n, l) => n + l.csp, 0)}, first ${loads[0]?.startedAt}, last ${loads.at(-1)?.finishedAt}`,
);
