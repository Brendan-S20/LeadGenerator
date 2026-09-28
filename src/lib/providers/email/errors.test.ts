import { describe, expect, it } from "vitest";
import { EmailError, isEmailError, isRetryable } from "./errors";

describe("EmailError", () => {
  it("carries kind, status and attempts, and defaults attempts to 1", () => {
    const err = new EmailError("unauthorized", "key revoked", { status: 403 });
    expect(err.kind).toBe("unauthorized");
    expect(err.status).toBe(403);
    expect(err.attempts).toBe(1);
    expect(err.name).toBe("EmailError");
  });

  it("is recognized by isEmailError, and other errors are not", () => {
    expect(isEmailError(new EmailError("transport", "x"))).toBe(true);
    expect(isEmailError(new Error("plain"))).toBe(false);
    expect(isEmailError(null)).toBe(false);
  });

  it("marks rate_limited, upstream, timeout and transport as retryable, and nothing else", () => {
    const retryable: Array<EmailError["kind"]> = ["rate_limited", "upstream", "timeout", "transport"];
    const notRetryable: Array<EmailError["kind"]> = [
      "not_configured",
      "invalid_request",
      "unknown_template",
      "notice_unapproved",
      "outbox_write_failed",
      "unauthorized",
    ];
    for (const kind of retryable) expect(isRetryable(new EmailError(kind, "x"))).toBe(true);
    for (const kind of notRetryable) expect(isRetryable(new EmailError(kind, "x"))).toBe(false);
  });
});
