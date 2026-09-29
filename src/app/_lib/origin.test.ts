import { describe, expect, it } from "vitest";
import { DEFAULT_CONTROL_DOMAIN as PORTAL_DEFAULT, controlDomainOf as portalControlDomainOf } from "@/lib/providers/billing/portal";
import { defaultControlUrl } from "@/lib/render/html";
import { isControlHost } from "@/middleware";
import { controlOrigin } from "./photos/cli";
import { controlDomainOf, controlHostSet, DEFAULT_CONTROL_DOMAIN, originFromHeaders } from "./origin";

function h(host: string | null, proto: string | null = null) {
  return { get: (name: string) => (name === "host" ? host : name === "x-forwarded-proto" ? proto : null) };
}

// Production's shape (docs/12): the bare domain is both the control host and
// the tenant root.
const ENV = {
  CONTROL_DOMAIN: "customerready.app",
  TENANT_ROOT_DOMAIN: "customerready.app",
  VERCEL_URL: "lead-generator-abc123.vercel.app",
};

describe("originFromHeaders (security review L7)", () => {
  it("builds from an exact control host", () => {
    expect(originFromHeaders(h("customerready.app"), ENV)).toBe("https://customerready.app");
    expect(originFromHeaders(h("localhost:3000", "http"), ENV)).toBe("http://localhost:3000");
    expect(originFromHeaders(h("127.0.0.1:3100", "http"), ENV)).toBe("http://127.0.0.1:3100");
    expect(originFromHeaders(h("lead-generator-abc123.vercel.app"), ENV)).toBe("https://lead-generator-abc123.vercel.app");
  });

  it("never builds from a host with userinfo, a path, or outside the set", () => {
    for (const host of [
      "evil.example@customerready.app",
      "customerready.app@evil.example",
      "user:pass@customerready.app",
      "evil.example",
      "evil.vercel.app",
      "customerready.app.evil.example",
      "customerready.app/evil",
      "customerready.app:8443",
      "customerready.app\r\nx: y",
      // A tenant host under the same root is not the control host, nor is
      // www (Vercel redirects it; a link is never built on it), nor the
      // retired app. host.
      "vandenberg-roofing.customerready.app",
      "www.customerready.app",
      "app.customerready.app",
      "",
      null,
    ]) {
      expect(originFromHeaders(h(host), ENV), String(host)).toBe("https://customerready.app");
    }
  });

  it("an http scheme is honored on loopback only", () => {
    expect(originFromHeaders(h("customerready.app", "http"), ENV)).toBe("https://customerready.app");
  });

  it("in production the header is not read at all", () => {
    const prod = { ...ENV, VERCEL_ENV: "production" };
    expect(originFromHeaders(h("lead-generator-abc123.vercel.app"), prod)).toBe("https://customerready.app");
    expect(originFromHeaders(h("localhost:3000", "http"), prod)).toBe("https://customerready.app");
  });
});

describe("the control domain default (2026-09-29: the bare domain)", () => {
  it("with CONTROL_DOMAIN unset, blank or malformed, every link is https://customerready.app", () => {
    for (const env of [{}, { CONTROL_DOMAIN: "" }, { CONTROL_DOMAIN: "  " }, { CONTROL_DOMAIN: "evil.example/x" }, { CONTROL_DOMAIN: "customerready.app:8443" }]) {
      expect(controlDomainOf(env), JSON.stringify(env)).toBe("customerready.app");
      expect(originFromHeaders(h("evil.example"), env), JSON.stringify(env)).toBe("https://customerready.app");
      expect(originFromHeaders(h("vandenberg-roofing.customerready.app"), { ...env, VERCEL_ENV: "production" })).toBe("https://customerready.app");
    }
  });

  it("set or unset, the allowlist holds the bare domain and loopback, and never a tenant host, www, or app.", () => {
    for (const env of [{}, ENV]) {
      const hosts = controlHostSet(env);
      expect(hosts.has("customerready.app")).toBe(true);
      expect(hosts.has("localhost")).toBe(true);
      for (const not of ["app.customerready.app", "www.customerready.app", "vandenberg-roofing.customerready.app"]) {
        expect(hosts.has(not), not).toBe(false);
      }
    }
  });

  it("an explicit CONTROL_DOMAIN still moves the host", () => {
    expect(controlDomainOf({ CONTROL_DOMAIN: "Control.Example.Test" })).toBe("control.example.test");
  });
});

/**
 * Every copy of the default agrees. The middleware, the renderer and the
 * billing provider each keep their own literal (the Edge bundle and the
 * providers directory may not import this module), so a change to one that
 * misses another is caught here rather than by a customer's dead link.
 */
describe("every control-domain default is the same bare domain", () => {
  it("origin, portal, renderer, photo CLI and middleware agree with CONTROL_DOMAIN unset", () => {
    expect(DEFAULT_CONTROL_DOMAIN).toBe("customerready.app");
    expect(PORTAL_DEFAULT).toBe(DEFAULT_CONTROL_DOMAIN);
    expect(portalControlDomainOf({})).toBe(DEFAULT_CONTROL_DOMAIN);
    expect(defaultControlUrl({})).toBe(`https://${DEFAULT_CONTROL_DOMAIN}`);
    expect(controlOrigin(undefined, {})).toBe(`https://${DEFAULT_CONTROL_DOMAIN}`);
    // The test process runs with CONTROL_DOMAIN unset, so this is the
    // middleware's own fallback.
    expect(process.env.CONTROL_DOMAIN ?? "", "run the suite with CONTROL_DOMAIN unset").toBe("");
    expect(isControlHost(DEFAULT_CONTROL_DOMAIN)).toBe(true);
    expect(isControlHost(`app.${DEFAULT_CONTROL_DOMAIN}`)).toBe(false);
  });

  it("and agree with CONTROL_DOMAIN set to it", () => {
    const env = { CONTROL_DOMAIN: "customerready.app" };
    expect(controlDomainOf(env)).toBe("customerready.app");
    expect(portalControlDomainOf(env)).toBe("customerready.app");
    expect(defaultControlUrl(env)).toBe("https://customerready.app");
    expect(controlOrigin(undefined, env)).toBe("https://customerready.app");
  });
});
