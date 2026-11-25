import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { chromium, type Browser, type Page } from "playwright";
import { PRODUCT_SURFACE_CSS } from "@/app/control/_components/product-surface";
import { BILLING_CSS } from "../billing-css";

/**
 * Chromium harness for the embedded billing pages. The real components are
 * bundled and mounted over scripted actions. The card script is a scripted
 * stand-in served for js.stripe.com/dahlia/stripe.js, so the real loader runs
 * and its URL is checked, but NO real card form is mounted: the stand-in draws
 * a labelled placeholder and says so. Every other network request is blocked
 * and recorded.
 */
export const ORIGIN = "https://app.test";
export const SHOT_DIR = process.env.BILLING_SHOTS ?? "";
const SRC = fileURLToPath(new URL("../../../../../", import.meta.url));

export const STUB_SCRIPT = `(function(){
  var cfg = window.__stripe || {};
  var log = window.__stripeLog = { confirms: 0, next: 0, inits: [], returnUrls: [], elementOptions: [], mounted: 0 };
  function bank(){ return new Promise(function(r){ var f=document.createElement('iframe'); f.src='https://hooks.stripe.com/fake-bank-check'; f.title='Bank check'; document.body.appendChild(f); setTimeout(function(){ f.remove(); r(); }, 120); }); }
  function step(){ var q = cfg.steps || []; var s = q.length > 1 ? q.shift() : (q[0] || {}); return new Promise(function(res){ var go=function(){ setTimeout(function(){ res(s); }, s.delay || 5); }; if (s.challenge) bank().then(go); else go(); }); }
  function el(){ var h={}; return { mount:function(t){ var d=document.createElement('div'); d.setAttribute('data-stub-element','1'); d.style.cssText='border:2px dashed #7A877F;padding:12px;border-radius:8px;color:#55625B;font-size:14px;background:#FBFAF5'; d.textContent='Card form placeholder (test stub). The real card form is not mounted in this run.'; t.appendChild(d); log.mounted++; if (cfg.loadError) setTimeout(function(){ h.loaderror && h.loaderror(); }, 20); else setTimeout(function(){ h.ready && h.ready(); }, cfg.readyDelay || 30); }, on:function(e,f){ h[e]=f; }, destroy:function(){} }; }
  window.Stripe = function(pk){ log.inits.push(pk); return {
    initCheckoutElementsSdk:function(o){ log.init = o; return {
      loadActions:function(){ return Promise.resolve({ type:'success', actions:{ confirm:function(o){ log.confirms++; log.returnUrls.push(o.returnUrl); return step().then(function(s){ return s.error ? { type:'error', error:s.error } : { type:'success' }; }); } } }); },
      createPaymentElement:function(opts){ log.elementOptions.push(opts); return el(); } }; },
    elements:function(o){ log.elementsInit = o; return { create:function(k,opts){ log.elementOptions.push(opts); return el(); } }; },
    confirmPayment:function(o){ log.confirms++; log.returnUrls.push(o.confirmParams.return_url); return step().then(function(s){ return s.error ? { error:s.error } : { paymentIntent:{ id:'pi_stub', status:'succeeded' } }; }); },
    confirmSetup:function(o){ log.confirms++; log.returnUrls.push(o.confirmParams.return_url); return step().then(function(s){ return s.error ? { error:s.error } : { setupIntent:{ id:'seti_stub', status:'succeeded' } }; }); },
    handleNextAction:function(){ log.next++; return step().then(function(s){ return s.error ? { error:s.error } : { paymentIntent:{ id:'pi_stub', status:'succeeded' } }; }); }
  }; };
})();`;

let bundle: Promise<string> | null = null;
export function clientBundle(): Promise<string> {
  bundle ??= build({
    entryPoints: [join(SRC, "app/control/account/billing/test-support/entry.tsx")],
    bundle: true,
    write: false,
    format: "iife",
    platform: "browser",
    jsx: "automatic",
    alias: { "@": SRC.replace(/\/$/, "") },
    define: { "process.env.NODE_ENV": '"development"' },
    logLevel: "silent",
  }).then((r) => r.outputFiles[0]?.text ?? "");
  return bundle;
}

export async function launch(): Promise<Browser> {
  const explicit = process.env.CHROMIUM_PATH ?? "/opt/pw-browsers/chromium";
  return existsSync(explicit) ? chromium.launch({ executablePath: explicit }) : chromium.launch();
}

export interface Scenario {
  kind: "pay" | "billing";
  props: Record<string, unknown>;
  summaryHtml?: string;
  termsHtml?: string;
  actions: Record<string, Array<Record<string, unknown>>>;
}
export interface OpenOptions {
  width?: number;
  stripe?: { steps?: Array<Record<string, unknown>>; loadError?: boolean; readyDelay?: number };
  scriptBlocked?: () => boolean;
  offline?: boolean;
}
export interface Opened {
  page: Page;
  requests: string[];
  mainNavigations: string[];
  frameUrls: string[];
}

const ALLOWED = [ORIGIN + "/", "https://js.stripe.com/dahlia/stripe.js", "https://hooks.stripe.com/fake-bank-check"];

export async function open(browser: Browser, scenario: Scenario, o: OpenOptions = {}): Promise<Opened> {
  const context = await browser.newContext({ viewport: { width: o.width ?? 1280, height: 900 }, deviceScaleFactor: 1 });
  const page = await context.newPage();
  const requests: string[] = [];
  const mainNavigations: string[] = [];
  const frameUrls: string[] = [];
  const js = await clientBundle();
  await page.route("**/*", async (route) => {
    const url = route.request().url();
    requests.push(url);
    if (url === ORIGIN + "/") {
      return route.fulfill({
        contentType: "text/html",
        body: `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Billing</title><style>${PRODUCT_SURFACE_CSS}</style><style>${BILLING_CSS}</style><style>body{margin:0;background:var(--np-surface);color:var(--np-ink);font-family:var(--np-face-text)}iframe{width:100%;height:60px;border:0}</style></head><body class="np"><div id="root"></div></body></html>`,
      });
    }
    if (url === "https://js.stripe.com/dahlia/stripe.js") {
      if (o.scriptBlocked?.()) return route.abort("blockedbyclient");
      return route.fulfill({ contentType: "application/javascript", body: STUB_SCRIPT });
    }
    if (url === "https://hooks.stripe.com/fake-bank-check") return route.fulfill({ contentType: "text/html", body: "<p>Bank check stand-in</p>" });
    return route.abort("blockedbyclient");
  });
  page.on("framenavigated", (f) => {
    if (f === page.mainFrame()) mainNavigations.push(f.url());
    else frameUrls.push(f.url());
  });
  if (o.offline) await page.addInitScript(() => Object.defineProperty(navigator, "onLine", { get: () => false }));
  await page.addInitScript(`window.__scenario = ${JSON.stringify(scenario)}; window.__stripe = ${JSON.stringify(o.stripe ?? {})};`);
  await page.goto(ORIGIN + "/", { waitUntil: "load" });
  await page.addScriptTag({ content: js });
  return { page, requests, mainNavigations, frameUrls };
}

/** Everything the page asked for stayed on the allow list: our page, the card script, and the bank frame. */
export function offList(requests: string[]): string[] {
  return requests.filter((u) => !ALLOWED.includes(u));
}

export async function overflowX(page: Page): Promise<number> {
  return page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
}

export async function shot(page: Page, name: string): Promise<void> {
  if (!SHOT_DIR) return;
  mkdirSync(SHOT_DIR, { recursive: true });
  await page.screenshot({ path: join(SHOT_DIR, `${name}.png`), fullPage: true });
}
