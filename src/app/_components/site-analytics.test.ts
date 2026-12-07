import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";

/**
 * Issue #504: a claim link is `/claim/<slug>?k=<token>`, and the token gates
 * the claim. Whatever the analytics script is about to send, page view or
 * custom event, must not carry it. Tokens here are made up.
 */

// Captures the props the layout hands Vercel's component, so the test fails
// if `beforeSend` is ever disconnected from it.
const seen = vi.hoisted(() => ({ props: [] as Record<string, unknown>[] }));
vi.mock("@vercel/analytics/next", () => ({
  Analytics: (props: Record<string, unknown>) => {
    seen.props.push(props);
    return null;
  },
}));

const { beforeSend, SiteAnalytics } = await import("./site-analytics");
const { analyticsSafeUrl, carriesClaimToken, referrerIsSafe } = await import("@/app/_lib/analytics/safe-url");

const TOKEN = "SECRET-TEST-TOKEN-504";
// Same shape as a real claim token (`1.<base36>.<22 base64url>`), made up.
const SHAPED = "1.t0zq9k1.AbCdEfGhIjKlMnOpQrSt_-";
const HOST = "https://customerready.app";

function sent(type: "pageview" | "event", url: string): string {
  const out = beforeSend({ type, url });
  expect(out).not.toBeNull();
  return JSON.stringify(out);
}

/** What the script would send: nothing when beforeSend drops it, else the cleaned event. */
function outgoing(type: "pageview" | "event", url: string, payload?: unknown): string {
  const out = beforeSend({ type, url, ...(payload === undefined ? {} : { payload }) } as Parameters<typeof beforeSend>[0]);
  return out === null ? "" : JSON.stringify(out);
}

describe("issue #504: no token reaches the analytics payload", () => {
  it("is wired: the layout passes this beforeSend to Vercel's Analytics component", () => {
    seen.props = [];
    renderToStaticMarkup(createElement(SiteAnalytics));
    expect(seen.props).toHaveLength(1);
    expect(seen.props[0]?.beforeSend).toBe(beforeSend);
  });

  it("drops the claim link's ?k= token from a page view and from a custom event", () => {
    for (const type of ["pageview", "event"] as const) {
      const payload = sent(type, `${HOST}/claim/alpha-roofing?k=${TOKEN}`);
      expect(payload).not.toContain(TOKEN);
      expect(payload).toContain(`${HOST}/claim/alpha-roofing`);
      const shaped = sent(type, `${HOST}/claim/alpha-roofing?k=${SHAPED}`);
      expect(shaped.toLowerCase()).not.toContain(SHAPED.toLowerCase());
    }
  });

  it("drops a token whatever its parameter is called, its position, its encoding or a fragment", () => {
    const addresses = [
      `${HOST}/claim/alpha-roofing?sent=1&k=${TOKEN}&retry=1`,
      `${HOST}/claim/alpha-roofing?k=${TOKEN}&k=${TOKEN}`,
      `${HOST}/claim/alpha-roofing?K=${encodeURIComponent(TOKEN)}`,
      `${HOST}/account/verify?token=${TOKEN}`,
      `${HOST}/account?session=${TOKEN}`,
      `${HOST}/checkout/cs_test_1?returned=1&code=${TOKEN}`,
      `${HOST}/start#k=${TOKEN}`,
    ];
    for (const url of addresses) expect(sent("pageview", url)).not.toContain(TOKEN);
  });

  it("sends nothing at all for a damaged claim link or a campaign tag that still holds a token", () => {
    const addresses = [
      `${HOST}/claim/alpha-roofing%3Fk%3D${SHAPED}`,
      `${HOST}/claim/alpha-roofing&k=${SHAPED}`,
      `${HOST}/claim/alpha-roofing%253Fk%253D${encodeURIComponent(encodeURIComponent(SHAPED))}`,
      `${HOST}/start?utm_content=${SHAPED}`,
      `${HOST}/start?utm_source=${SHAPED.toUpperCase()}`,
      `${HOST}/start?utm_term=x${SHAPED}`,
    ];
    for (const type of ["pageview", "event"] as const) {
      for (const url of addresses) expect(outgoing(type, url)).toBe("");
    }
  });

  it("issue #507: a damaged claim link, a truncated one, and one both damaged and truncated", () => {
    const cut = SHAPED.slice(0, -1);
    // `&` in place of `?`: the token sits in the path, so nothing is sent.
    for (const type of ["pageview", "event"] as const) {
      expect(outgoing(type, `${HOST}/claim/alpha-roofing&k=${SHAPED}`)).toBe("");
    }
    // Missing its last character: the `?k=` query is dropped, the rest is sent without it.
    for (const type of ["pageview", "event"] as const) {
      const out = outgoing(type, `${HOST}/claim/alpha-roofing?k=${cut}`);
      expect(out).toContain(`${HOST}/claim/alpha-roofing`);
      expect(out.toLowerCase()).not.toContain(cut.toLowerCase());
    }
    // Both together (the case that leaked): nothing is sent, encoded or not.
    for (const type of ["pageview", "event"] as const) {
      expect(outgoing(type, `${HOST}/claim/alpha-roofing&k=${cut}`)).toBe("");
      expect(outgoing(type, `${HOST}/claim/alpha-roofing%26k%3D${cut}`)).toBe("");
      expect(outgoing(type, `${HOST}/claim/alpha-roofing&k=${SHAPED.slice(0, -6)}`)).toBe("");
    }
    // A truncated token in a campaign tag or in event data is caught the same way.
    expect(outgoing("pageview", `${HOST}/start?utm_content=${cut}`)).toBe("");
    expect(outgoing("event", `${HOST}/start`, { name: "start_view", data: { source: cut.toLowerCase() } })).toBe("");
  });

  it("sends nothing for an event whose data holds a token", () => {
    expect(outgoing("event", `${HOST}/start`, { name: "start_view", data: { source: SHAPED.toLowerCase() } })).toBe("");
    expect(outgoing("event", `${HOST}/start`, { name: "start_view", data: { source: "news" } })).not.toBe("");
  });

  it("keeps campaign tags, cleaned, and the path", () => {
    expect(analyticsSafeUrl(`${HOST}/start?utm_source=News&utm_campaign=Spring&k=${TOKEN}`)).toBe(
      `${HOST}/start?utm_source=news&utm_campaign=spring`,
    );
    expect(analyticsSafeUrl(`${HOST}/start?utm_source=owner@example.com`)).toBe(`${HOST}/start?utm_source=%28redacted%29`);
    expect(analyticsSafeUrl(`${HOST}/pricing`)).toBe(`${HOST}/pricing`);
    expect(sent("pageview", `${HOST}/samples/tessaloma-plumbing?utm_source=news`)).toContain("/samples/tessaloma-plumbing?utm_source=news");
  });

  it("recognizes the token shape only, not ordinary paths", () => {
    expect(carriesClaimToken(SHAPED)).toBe(true);
    expect(carriesClaimToken(`${HOST}/claim/alpha-roofing`)).toBe(false);
    expect(carriesClaimToken(`${HOST}/samples/halvernook-heating-cooling?utm_campaign=spring-2026`)).toBe(false);
  });

  it("sends nothing for an address it cannot read", () => {
    expect(analyticsSafeUrl(`not a url ?k=${TOKEN}`)).toBe("");
    expect(outgoing("pageview", `not a url ?k=${TOKEN}`)).toBe("");
  });

  it("issue #511: a token with a space inside its MAC, or without its leading 1", () => {
    const spaced = `${SHAPED.slice(0, 12)}%20${SHAPED.slice(12)}`;
    const plused = `${SHAPED.slice(0, 12)}+${SHAPED.slice(12)}`;
    const noOne = SHAPED.slice(1);
    for (const type of ["pageview", "event"] as const) {
      expect(outgoing(type, `${HOST}/claim/alpha-roofing&k=${spaced}`)).toBe("");
      expect(outgoing(type, `${HOST}/claim/alpha-roofing%3Fk%3D${encodeURIComponent(spaced)}`)).toBe("");
      expect(outgoing(type, `${HOST}/claim/alpha-roofing&k=${plused}`)).toBe("");
      expect(outgoing(type, `${HOST}/claim/alpha-roofing&k=${noOne}`)).toBe("");
      expect(outgoing(type, `${HOST}/claim/alpha-roofing%26k%3D${noOne}`)).toBe("");
      expect(outgoing(type, `${HOST}/start?utm_content=${noOne}`)).toBe("");
      // The normal ?k= forms still send the page, without the token.
      const out = outgoing(type, `${HOST}/claim/alpha-roofing?k=${noOne}`);
      expect(out).toContain(`${HOST}/claim/alpha-roofing`);
      expect(out.toLowerCase()).not.toContain(noOne.slice(1).toLowerCase());
    }
    expect(outgoing("event", `${HOST}/start`, { name: "start_view", data: { source: noOne.toLowerCase() } })).toBe("");
    expect(outgoing("event", `${HOST}/start`, { name: "start_view", data: { source: decodeURIComponent(spaced) } })).toBe("");
  });

  it("issue #511: a spaced token is caught even next to a bad percent escape", () => {
    const spaced = `${SHAPED.slice(0, 12)}%20${SHAPED.slice(12)}`;
    for (const type of ["pageview", "event"] as const) {
      expect(outgoing(type, `${HOST}/claim/alpha-roofing%zz&k=${spaced}`)).toBe("");
      expect(outgoing(type, `${HOST}/claim/alpha-roofing&k=${spaced}%E0%A4`)).toBe("");
    }
  });

  it("uses no regex lookbehind in safe-url.ts (a syntax error on Safari and iOS before 16.4)", () => {
    const source = readFileSync(new URL("../_lib/analytics/safe-url.ts", import.meta.url), "utf8");
    expect(source).not.toMatch(/\(\?<[=!]/);
  });

  it("issue #511: host names and ordinary text are not mistaken for a token", () => {
    expect(carriesClaimToken("https://lead-generator-ayb0glx6e-brendan-s20s-projects.vercel.app/start")).toBe(false);
    expect(carriesClaimToken("https://www.customerready.app/samples/cobbanridge-roofing")).toBe(false);
    expect(carriesClaimToken("Spring sale. Book a roofing estimate today")).toBe(false);
    expect(outgoing("pageview", "https://lead-generator-ayb0glx6e-brendan-s20s-projects.vercel.app/samples/tessaloma-plumbing")).not.toBe("");
  });
});

describe("issue #510: the referrer the script sends as r", () => {
  function withReferrer(referrer: string, run: () => void) {
    vi.stubGlobal("document", { referrer });
    vi.stubGlobal("window", { location: { host: "customerready.app" } });
    try {
      run();
    } finally {
      vi.unstubAllGlobals();
    }
  }

  it("sends nothing when another site's referrer has a query, a fragment or a claim token", () => {
    const unsafe = [
      `https://mail.example.com/inbox?k=${TOKEN}`,
      `https://mail.example.com/read?msg=1&ref=${encodeURIComponent(SHAPED)}`,
      `https://mail.example.com/#k=${TOKEN}`,
      `https://mail.example.com/claim/alpha-roofing&k=${SHAPED}`,
      `https://mail.example.com/x/${SHAPED.slice(1)}`,
      "not a url",
    ];
    for (const referrer of unsafe) {
      withReferrer(referrer, () => {
        for (const type of ["pageview", "event"] as const) expect(outgoing(type, `${HOST}/start`)).toBe("");
      });
    }
  });

  it("still sends with no referrer, a plain one, or the site's own (which the script leaves out)", () => {
    const fine = [
      "",
      "https://www.google.com/",
      "https://news.example.org/local/best-roofers",
      `${HOST}/claim/alpha-roofing?k=${SHAPED}`,
      `${HOST}/start?utm_source=news`,
      // Holds the site's host, so the script leaves r out: the page view is safe to send.
      `https://mail.example.com/read?link=${encodeURIComponent(`${HOST}/claim/alpha-roofing?k=${SHAPED}`)}`,
    ];
    for (const referrer of fine) {
      withReferrer(referrer, () => {
        for (const type of ["pageview", "event"] as const) expect(outgoing(type, `${HOST}/start`)).not.toBe("");
      });
    }
  });

  it("checks the referrer the way the script decides to send it", () => {
    expect(referrerIsSafe("", "customerready.app")).toBe(true);
    expect(referrerIsSafe(`${HOST}/claim/a?k=${TOKEN}`, "customerready.app")).toBe(true);
    expect(referrerIsSafe(`https://other.example/?q=${TOKEN}`, "customerready.app")).toBe(false);
    expect(referrerIsSafe("https://other.example/?", "customerready.app")).toBe(false);
    expect(referrerIsSafe("https://other.example/", "customerready.app")).toBe(true);
  });
});
