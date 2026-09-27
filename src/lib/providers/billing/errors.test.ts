import { describe, expect, it } from "vitest";
import { BillingError, isBillingError, isRetryable } from "./errors";

describe("BillingError", () => {
  it("carries kind, status, sessionId and attempts, and defaults attempts to 1", () => {
    const err = new BillingError("unknown_session", "no such session", { status: 404, sessionId: "cs_test_x" });
    expect(err.kind).toBe("unknown_session");
    expect(err.status).toBe(404);
    expect(err.sessionId).toBe("cs_test_x");
    expect(err.attempts).toBe(1);
    expect(err.name).toBe("BillingError");
    expect(err.message).toBe("no such session");
  });

  it("defaults status and sessionId to null when not given", () => {
    const err = new BillingError("timeout", "took too long");
    expect(err.status).toBeNull();
    expect(err.sessionId).toBeNull();
  });

  it("is recognized by isBillingError, and other errors are not", () => {
    expect(isBillingError(new BillingError("transport", "x"))).toBe(true);
    expect(isBillingError(new Error("plain"))).toBe(false);
    expect(isBillingError(null)).toBe(false);
  });

  it("marks rate_limited, upstream, timeout and transport as retryable, and nothing else", () => {
    const retryable: Array<BillingError["kind"]> = ["rate_limited", "upstream", "timeout", "transport"];
    const notRetryable: Array<BillingError["kind"]> = [
      "not_configured",
      "live_disabled",
      "invalid_request",
      "unknown_tier",
      "unknown_session",
      "already_completed",
      "unauthorized",
      "malformed_response",
    ];
    for (const kind of retryable) expect(isRetryable(new BillingError(kind, "x"))).toBe(true);
    for (const kind of notRetryable) expect(isRetryable(new BillingError(kind, "x"))).toBe(false);
  });
});
