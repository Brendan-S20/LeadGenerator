import { describe, expect, it } from "vitest";
import { originFromHeaders } from "./origin";

function h(host: string | null, proto: string | null = null) {
  return { get: (name: string) => (name === "host" ? host : name === "x-forwarded-proto" ? proto : null) };
}

const ENV = { CONTROL_DOMAIN: "app.customerready.app", VERCEL_URL: "lead-generator-abc123.vercel.app" };

describe("originFromHeaders (security review L7)", () => {
  it("builds from an exact control host", () => {
    expect(originFromHeaders(h("app.customerready.app"), ENV)).toBe("https://app.customerready.app");
    expect(originFromHeaders(h("localhost:3000", "http"), ENV)).toBe("http://localhost:3000");
    expect(originFromHeaders(h("127.0.0.1:3100", "http"), ENV)).toBe("http://127.0.0.1:3100");
    expect(originFromHeaders(h("lead-generator-abc123.vercel.app"), ENV)).toBe("https://lead-generator-abc123.vercel.app");
  });

  it("never builds from a host with userinfo, a path, or outside the set", () => {
    for (const host of [
      "evil.example@app.customerready.app",
      "app.customerready.app@evil.example",
      "user:pass@app.customerready.app",
      "evil.example",
      "evil.vercel.app",
      "app.customerready.app.evil.example",
      "app.customerready.app/evil",
      "app.customerready.app:8443",
      "app.customerready.app\r\nx: y",
      "",
      null,
    ]) {
      expect(originFromHeaders(h(host), ENV), String(host)).toBe("https://app.customerready.app");
    }
  });

  it("an http scheme is honored on loopback only", () => {
    expect(originFromHeaders(h("app.customerready.app", "http"), ENV)).toBe("https://app.customerready.app");
  });

  it("in production the header is not read at all", () => {
    const prod = { ...ENV, VERCEL_ENV: "production" };
    expect(originFromHeaders(h("lead-generator-abc123.vercel.app"), prod)).toBe("https://app.customerready.app");
    expect(originFromHeaders(h("localhost:3000", "http"), prod)).toBe("https://app.customerready.app");
  });
});
