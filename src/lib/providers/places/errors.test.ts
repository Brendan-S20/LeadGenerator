import { describe, expect, it } from "vitest";
import { PlacesError, isPlacesError, isRetryable } from "./errors";

describe("PlacesError", () => {
  it("carries kind, status, placeId and attempts, and defaults attempts to 1", () => {
    const err = new PlacesError("not_found", "no such place", { status: 404, placeId: "abc123" });
    expect(err.kind).toBe("not_found");
    expect(err.status).toBe(404);
    expect(err.placeId).toBe("abc123");
    expect(err.attempts).toBe(1);
    expect(err.name).toBe("PlacesError");
    expect(err.message).toBe("no such place");
  });

  it("defaults status and placeId to null when not given", () => {
    const err = new PlacesError("timeout", "took too long");
    expect(err.status).toBeNull();
    expect(err.placeId).toBeNull();
  });

  it("is recognized by isPlacesError, and other errors are not", () => {
    expect(isPlacesError(new PlacesError("transport", "x"))).toBe(true);
    expect(isPlacesError(new Error("plain"))).toBe(false);
    expect(isPlacesError("not an error")).toBe(false);
    expect(isPlacesError(null)).toBe(false);
  });

  it("marks rate_limited, upstream, timeout and transport as retryable, and nothing else", () => {
    const retryable: Array<PlacesError["kind"]> = ["rate_limited", "upstream", "timeout", "transport"];
    const notRetryable: Array<PlacesError["kind"]> = [
      "not_configured",
      "invalid_request",
      "unauthorized",
      "not_found",
      "malformed_response",
    ];
    for (const kind of retryable) {
      expect(isRetryable(new PlacesError(kind, "x"))).toBe(true);
    }
    for (const kind of notRetryable) {
      expect(isRetryable(new PlacesError(kind, "x"))).toBe(false);
    }
  });

  it("never puts a cause into the message, only attaches it for a stack trace", () => {
    const cause = new Error("raw transport failure with a secret query in it");
    const err = new PlacesError("transport", "Places op could not complete its request", { cause });
    expect(err.message).not.toContain("secret query");
    expect(err.cause).toBe(cause);
  });
});
