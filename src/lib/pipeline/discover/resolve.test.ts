import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CrawlRefusedError, discover } from "./discover";
import { isPrivateAddress, vetResolvedHost, type Resolver } from "./domain";
import { DomainLimiter, fetchTransport, PoliteFetcher, type Transport, type TransportRequest } from "./fetcher";
import { fakeClock, fakeResolver, mapTransport, type Route } from "./testing";

/**
 * Security review 2026-09-28, L5: the crawler's host check read names only, so
 * a public-looking name resolving to a private address was fetched. Now every
 * request, robots and redirect hops included, resolves the name first and
 * refuses if any address is private, and the default transport connects only
 * to the addresses that passed. No test here resolves a real name: every
 * resolver is a map, and the one socket test pins a name that does not exist.
 */

const HOST = "https://acme-roofing.test";
const HTML = { "content-type": "text/html; charset=utf-8" };
const ROBOTS_OPEN: Route = { headers: { "content-type": "text/plain" }, body: "User-agent: *\nDisallow:\n" };
const page = (body = "<html><head><title>Acme Roofing</title></head><body>ok</body></html>"): Route => ({ headers: HTML, body });

describe("isPrivateAddress", () => {
  it.each([
    "10.0.0.1",
    "10.255.255.255",
    "172.16.0.1",
    "172.31.255.255",
    "192.168.1.1",
    "127.0.0.1",
    "127.8.8.8",
    "169.254.169.254",
    "169.254.0.1",
    "100.64.0.1",
    "100.127.255.255",
    "0.0.0.0",
    "192.0.0.8",
    "198.18.0.1",
    "224.0.0.1",
    "255.255.255.255",
    "::",
    "::1",
    "fe80::1",
    "fe80::1%eth0",
    "[::1]",
    "fc00::1",
    "fd12:3456::1",
    "fd00:ec2::254",
    "ff02::1",
    "::ffff:127.0.0.1",
    "::ffff:7f00:1",
    "::ffff:169.254.169.254",
    "::ffff:10.0.0.1",
    "64:ff9b::a9fe:a9fe",
    "2002:c0a8:101::1",
    "2001:db8::1",
    "2001::1",
    "not-an-address",
    "",
  ])("refuses %s", (address) => {
    expect(isPrivateAddress(address)).toBe(true);
  });

  it.each(["93.184.215.14", "8.8.8.8", "172.15.255.255", "172.32.0.0", "100.63.255.255", "100.128.0.0", "169.253.255.255", "2606:4700:4700::1111", "2001:4860:4860::8888", "::ffff:8.8.8.8", "64:ff9b::808:808"])(
    "admits the public address %s",
    (address) => {
      expect(isPrivateAddress(address)).toBe(false);
    },
  );

  it("vets every address a name answers with, not the first", async () => {
    const resolver = fakeResolver({ "mixed.test": ["93.184.215.14", "10.0.0.7"], "public.test": ["93.184.215.14", "2606:4700:4700::1111"] });
    expect(await vetResolvedHost("mixed.test", resolver)).toEqual({ ok: false, reason: "private_address" });
    expect(await vetResolvedHost("public.test", resolver)).toEqual({ ok: true, addresses: ["93.184.215.14", "2606:4700:4700::1111"] });
    expect(await vetResolvedHost("gone.test", async () => [])).toEqual({ ok: false, reason: "unresolved" });
    expect(
      await vetResolvedHost("gone.test", async () => {
        throw new Error("ENOTFOUND");
      }),
    ).toEqual({ ok: false, reason: "unresolved" });
  });
});

describe("discover refuses a name that resolves to a private address before any request", () => {
  it.each([["169.254.169.254"], ["127.0.0.1"], ["10.1.2.3"], ["::1"], ["fd00:ec2::254"]])("refuses when the origin resolves to %s", async (address) => {
    const t = mapTransport({ [`${HOST}/robots.txt`]: ROBOTS_OPEN, [`${HOST}/`]: page() });
    const resolver = fakeResolver({ "acme-roofing.test": ["93.184.215.14", address] });
    const err = await discover(`${HOST}/`, { transport: t.transport, resolver, clock: fakeClock(), limiter: new DomainLimiter() }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(CrawlRefusedError);
    expect((err as CrawlRefusedError).refusal).toEqual({ kind: "private_host" });
    expect(t.requests).toEqual([]);
  });

  it("an injected transport carrying no resolver throws rather than resolving a real name", async () => {
    const sent: string[] = [];
    const bare: Transport = async (request) => {
      sent.push(request.url);
      throw new Error("unreachable");
    };
    await expect(discover(`${HOST}/`, { transport: bare, clock: fakeClock(), limiter: new DomainLimiter() })).rejects.toThrow(/resolver/);
    expect(() => new PoliteFetcher({ scope: "acme-roofing.test", transport: bare })).toThrow(/resolver/);
    expect(sent).toEqual([]);
  });

  it("a fake network's own resolver is used when none is passed, and an explicit one wins", async () => {
    const t = mapTransport({ [`${HOST}/robots.txt`]: ROBOTS_OPEN, [`${HOST}/`]: page() });
    expect(t.transport.resolver).toBeDefined();
    const ok = await discover(`${HOST}/`, { transport: t.transport, clock: fakeClock(), limiter: new DomainLimiter() });
    expect(ok.log.pages[0]?.outcome).toBe("fetched");
    const err = await discover(`${HOST}/`, { transport: t.transport, resolver: fakeResolver({ "acme-roofing.test": ["127.0.0.1"] }), clock: fakeClock() }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(CrawlRefusedError);
  });
});

describe("the fetcher re-resolves before every request and every redirect hop", () => {
  function make(routes: Record<string, Route>, resolver: Resolver) {
    const t = mapTransport(routes);
    const fetcher = new PoliteFetcher({ scope: "acme-roofing.test", transport: t.transport, resolver, clock: fakeClock(), limiter: new DomainLimiter() });
    return { t, fetcher };
  }

  it("refuses a redirect to a host in scope whose name resolves private, and never requests it", async () => {
    const { t, fetcher } = make(
      {
        [`${HOST}/robots.txt`]: ROBOTS_OPEN,
        [`${HOST}/`]: { status: 301, headers: { location: "https://internal.acme-roofing.test/" } },
        "https://internal.acme-roofing.test/robots.txt": ROBOTS_OPEN,
        "https://internal.acme-roofing.test/": page(),
      },
      fakeResolver({ "internal.acme-roofing.test": ["192.168.0.10"] }),
    );
    const res = await fetcher.get(`${HOST}/`);
    expect(res.outcome).toBe("private_address");
    expect(t.requests.map((r) => r.host)).toEqual(["acme-roofing.test", "acme-roofing.test"]);
    expect(fetcher.pages.map((p) => p.outcome)).toEqual(["redirected", "private_address"]);
  });

  it("catches a name that answers public to the robots check and private to the page (rebinding)", async () => {
    let calls = 0;
    const rebinding: Resolver = async () => (++calls <= 1 ? ["93.184.215.14"] : ["127.0.0.1"]);
    const { t, fetcher } = make({ [`${HOST}/robots.txt`]: ROBOTS_OPEN, [`${HOST}/`]: page() }, rebinding);
    const res = await fetcher.get(`${HOST}/`);
    expect(res.outcome).toBe("private_address");
    expect(t.paths()).toEqual(["/robots.txt"]);
    expect(calls).toBe(2);
  });

  it("a private answer at robots time stops every page on that origin", async () => {
    const { t, fetcher } = make({ [`${HOST}/robots.txt`]: ROBOTS_OPEN, [`${HOST}/`]: page() }, fakeResolver({ "acme-roofing.test": ["100.64.1.1"] }));
    expect((await fetcher.get(`${HOST}/`)).outcome).toBe("private_address");
    expect((await fetcher.get(`${HOST}/about`)).outcome).toBe("private_address");
    expect(await fetcher.declaredSitemaps(`${HOST}/`)).toEqual([]);
    expect(t.requests).toEqual([]);
  });

  it("hands the transport exactly the vetted addresses, on every request", async () => {
    const seen: (readonly string[] | undefined)[] = [];
    const t = mapTransport({
      [`${HOST}/robots.txt`]: (r: TransportRequest) => {
        seen.push(r.addresses);
        return ROBOTS_OPEN as never;
      },
      [`${HOST}/`]: (r: TransportRequest) => {
        seen.push(r.addresses);
        return page() as never;
      },
    });
    const resolver = fakeResolver({ "acme-roofing.test": ["93.184.215.14", "2606:4700:4700::1111"] });
    const fetcher = new PoliteFetcher({ scope: "acme-roofing.test", transport: t.transport, resolver, clock: fakeClock(), limiter: new DomainLimiter() });
    expect((await fetcher.get(`${HOST}/`)).outcome).toBe("fetched");
    expect(seen).toEqual([
      ["93.184.215.14", "2606:4700:4700::1111"],
      ["93.184.215.14", "2606:4700:4700::1111"],
    ]);
  });
});

describe("the default transport connects only to the vetted addresses", () => {
  let server: Server;
  let port = 0;
  const hosts: string[] = [];

  beforeAll(async () => {
    server = createServer((req, res) => {
      hosts.push(req.headers.host ?? "");
      res.writeHead(200, { "content-type": "text/html" });
      res.end("<title>pinned</title>");
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    port = (server.address() as AddressInfo).port;
  });
  afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

  it("reaches a name that exists nowhere, because the socket goes to the pinned address and DNS is never asked", async () => {
    const controller = new AbortController();
    const res = await fetchTransport({
      url: `http://pinned-name.invalid:${port}/`,
      headers: { "User-Agent": "Northlight-Discover-test" },
      signal: controller.signal,
      addresses: ["127.0.0.1"],
    });
    expect(res.status).toBe(200);
    expect(res.header("content-type")).toBe("text/html");
    const chunks: Uint8Array[] = [];
    for await (const c of res.body!) chunks.push(c);
    expect(Buffer.concat(chunks).toString()).toBe("<title>pinned</title>");
    expect(hosts).toEqual([`pinned-name.invalid:${port}`]);
  });

  it("does not follow a redirect itself", async () => {
    const redirecting = createServer((_req, res) => {
      res.writeHead(302, { location: "http://elsewhere.invalid/" });
      res.end();
    });
    await new Promise<void>((resolve) => redirecting.listen(0, "127.0.0.1", resolve));
    const p = (redirecting.address() as AddressInfo).port;
    try {
      const res = await fetchTransport({ url: `http://pinned-name.invalid:${p}/`, headers: {}, signal: new AbortController().signal, addresses: ["127.0.0.1"] });
      expect(res.status).toBe(302);
      expect(res.header("location")).toBe("http://elsewhere.invalid/");
    } finally {
      await new Promise<void>((resolve) => redirecting.close(() => resolve()));
    }
  });
});
