import { describe, expect, it } from "vitest";
import { isOwnDomain, normalizeRequestHost, ownerDomainInput, splitWww } from "./host";

const env = { CONTROL_DOMAIN: "customerready.app", TENANT_ROOT_DOMAIN: "customerready.app" };

describe("normalizeRequestHost", () => {
  it.each([
    ["Example.COM", "example.com"],
    ["example.com:443", "example.com"],
    ["example.com.", "example.com"],
    ["xn--bcher-kva.example", "xn--bcher-kva.example"],
  ])("%s becomes %s", (raw, out) => expect(normalizeRequestHost(raw)).toBe(out));

  it.each(["", "localhost", "127.0.0.1", "[::1]", "example..com", "-a.com", "a-.com", "bücher.de", "example.com:abc", "a.123", "exa mple.com"])(
    "refuses %j",
    (raw) => expect(normalizeRequestHost(raw)).toBeNull(),
  );
});

describe("own domains", () => {
  it.each(["customerready.app", "x.customerready.app", "foo.vercel.app", "vercel.app"])("%s is ours", (h) => expect(isOwnDomain(h, env)).toBe(true));
  it("a lookalike is not ours", () => expect(isOwnDomain("evilcustomerready.app", env)).toBe(false));
});

describe("splitWww", () => {
  it("cuts www to the apex", () => expect(splitWww("www.example.com")).toEqual({ apex: "example.com", www: true }));
  it("keeps a two-label www domain whole", () => expect(splitWww("www.com")).toEqual({ apex: "www.com", www: false }));
});

describe("ownerDomainInput", () => {
  it.each([
    ["Example.com", "example.com"],
    ["www.example.com", "example.com"],
    ["https://www.Example.com/", "example.com"],
    ["  example.com.  ", "example.com"],
  ])("%j stores as %s", (raw, out) => expect(ownerDomainInput(raw, env)).toEqual({ ok: true, domain: out }));

  it.each(["example", "https://example.com/about", "user@example.com", "example.com:8080", "10.0.0.1"])("%j is invalid", (raw) =>
    expect(ownerDomainInput(raw, env)).toEqual({ ok: false, reason: "invalid" }),
  );

  it("our own domains read as unavailable, the same answer as a taken domain", () => {
    expect(ownerDomainInput("customerready.app", env)).toEqual({ ok: false, reason: "unavailable" });
    expect(ownerDomainInput("acme.customerready.app", env)).toEqual({ ok: false, reason: "unavailable" });
    expect(ownerDomainInput("acme.vercel.app", env)).toEqual({ ok: false, reason: "unavailable" });
  });
});
