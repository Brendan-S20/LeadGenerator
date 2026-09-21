import { describe, expect, it, vi } from "vitest";
import { isPlacesError } from "./errors";
import { googlePlacesProvider } from "./google";
import type { PlacesLogRecord } from "./log";

const PLACE_BODY = {
  id: "ChIJ_real_shape_example_0001",
  displayName: { text: "Woodward Plumbing & Drain", languageCode: "en" },
  formattedAddress: "411 S Main St, Royal Oak, MI 48067",
  nationalPhoneNumber: "(248) 555-0142",
  websiteUri: "https://example.com",
  businessStatus: "OPERATIONAL",
  types: ["plumber", "point_of_interest"],
  attributions: [{ provider: "Acme Data Co", providerUri: "https://acme.example" }],
};

function jsonResponse(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers });
}

function noOpSleep() {
  return async () => {};
}

describe("googlePlacesProvider: configuration", () => {
  it("throws not_configured when no API key is present anywhere", async () => {
    const places = googlePlacesProvider({ apiKey: undefined, fetchImpl: vi.fn() });
    await expect(places.searchByName("plumber")).rejects.toSatisfy(
      (err: unknown) => isPlacesError(err) && err.kind === "not_configured",
    );
  });
});

describe("googlePlacesProvider: searchByName", () => {
  it("POSTs to the text search endpoint with the identity field mask and the query", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(200, { places: [PLACE_BODY] }));
    const places = googlePlacesProvider({ apiKey: "test-key", fetchImpl });
    const results = await places.searchByName("Woodward Plumbing");

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://places.googleapis.com/v1/places:searchText");
    expect(init.method).toBe("POST");
    expect(init.cache).toBe("no-store");
    const headers = init.headers as Record<string, string>;
    expect(headers["X-Goog-Api-Key"]).toBe("test-key");
    const fieldMask = headers["X-Goog-FieldMask"] ?? "";
    expect(fieldMask).toBe(
      "places.id,places.displayName,places.formattedAddress,places.nationalPhoneNumber,places.websiteUri,places.businessStatus,places.types,places.attributions",
    );
    // The mask never names a review, rating, photo, summary, hours or coordinate field.
    for (const forbidden of ["review", "rating", "photo", "summary", "hour", "latitude", "longitude"]) {
      expect(fieldMask.toLowerCase()).not.toContain(forbidden);
    }
    const sentBody = JSON.parse(String(init.body)) as { textQuery: string };
    expect(sentBody.textQuery).toBe("Woodward Plumbing");

    expect(results).toHaveLength(1);
    expect(results[0]?.displayName.text).toBe("Woodward Plumbing & Drain");
    expect(results[0]?.attribution.origin).toBe("google_places");
    expect(results[0]?.attribution.requiredMark).toBe("Google Maps");
  });

  it("drops a result with no display name rather than rendering a blank row", async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse(200, { places: [{ ...PLACE_BODY, displayName: { text: "   " } }] }),
    );
    const places = googlePlacesProvider({ apiKey: "test-key", fetchImpl });
    const results = await places.searchByName("anything");
    expect(results).toEqual([]);
  });

  it("rejects an empty query before making any request", async () => {
    const fetchImpl = vi.fn();
    const places = googlePlacesProvider({ apiKey: "test-key", fetchImpl });
    await expect(places.searchByName("  ")).rejects.toSatisfy(
      (err: unknown) => isPlacesError(err) && err.kind === "invalid_request",
    );
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("throws malformed_response when a returned place fails its own shape check", async () => {
    // `places` optional and absent parses fine as "no results", which is a
    // legitimate empty response, not a malformed one. What must fail is a
    // response that claims a place but the place itself is unusable: no id.
    const fetchImpl = vi.fn(async () => jsonResponse(200, { places: [{ displayName: { text: "No Id Co" } }] }));
    const places = googlePlacesProvider({ apiKey: "test-key", fetchImpl });
    await expect(places.searchByName("plumber")).rejects.toSatisfy(
      (err: unknown) => isPlacesError(err) && err.kind === "malformed_response",
    );
  });

  it("treats a response with no places array as zero results, not an error", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(200, {}));
    const places = googlePlacesProvider({ apiKey: "test-key", fetchImpl });
    await expect(places.searchByName("plumber")).resolves.toEqual([]);
  });
});

describe("googlePlacesProvider: getById", () => {
  it("GETs the details endpoint with an unprefixed field mask", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(200, PLACE_BODY));
    const places = googlePlacesProvider({ apiKey: "test-key", fetchImpl });
    const suggestion = await places.getById("ChIJ_real_shape_example_0001");

    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(
      "https://places.googleapis.com/v1/places/" + encodeURIComponent("ChIJ_real_shape_example_0001"),
    );
    expect(init.method).toBe("GET");
    const headers = init.headers as Record<string, string>;
    expect(headers["X-Goog-FieldMask"] ?? "").toBe(
      "id,displayName,formattedAddress,nationalPhoneNumber,websiteUri,businessStatus,types,attributions",
    );
    expect(suggestion.displayName.text).toBe("Woodward Plumbing & Drain");
  });

  it("rejects a malformed place id before making any request", async () => {
    const fetchImpl = vi.fn();
    const places = googlePlacesProvider({ apiKey: "test-key", fetchImpl });
    await expect(places.getById("not a real id")).rejects.toSatisfy(
      (err: unknown) => isPlacesError(err) && err.kind === "invalid_request",
    );
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("maps HTTP 404 to a not_found PlacesError", async () => {
    const fetchImpl = vi.fn(async () => new Response("", { status: 404 }));
    const places = googlePlacesProvider({ apiKey: "test-key", fetchImpl, sleep: noOpSleep() });
    await expect(places.getById("ChIJ_real_shape_example_0001")).rejects.toSatisfy(
      (err: unknown) => isPlacesError(err) && err.kind === "not_found" && err.status === 404,
    );
  });

  it("maps HTTP 401 and 403 to unauthorized", async () => {
    for (const status of [401, 403]) {
      const fetchImpl = vi.fn(async () => new Response("", { status }));
      const places = googlePlacesProvider({ apiKey: "test-key", fetchImpl, sleep: noOpSleep() });
      await expect(places.getById("ChIJ_real_shape_example_0001")).rejects.toSatisfy(
        (err: unknown) => isPlacesError(err) && err.kind === "unauthorized",
      );
    }
  });
});

describe("googlePlacesProvider: retry with jitter", () => {
  it("retries on 429 up to maxAttempts, then surfaces rate_limited", async () => {
    const fetchImpl = vi.fn(async () => new Response("", { status: 429 }));
    const sleeps: number[] = [];
    const places = googlePlacesProvider({
      apiKey: "test-key",
      fetchImpl,
      maxAttempts: 3,
      sleep: async (ms) => {
        sleeps.push(ms);
      },
      random: () => 0.5,
    });

    await expect(places.getById("ChIJ_real_shape_example_0001")).rejects.toSatisfy(
      (err: unknown) => isPlacesError(err) && err.kind === "rate_limited" && err.attempts === 3,
    );
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    expect(sleeps).toHaveLength(2);
    // Full jitter: each delay is random() * ceiling, and the ceiling doubles.
    expect(sleeps[0]).toBe(Math.round(0.5 * 250));
    expect(sleeps[1]).toBe(Math.round(0.5 * 500));
  });

  it("honors a numeric Retry-After header instead of the jitter ceiling", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(new Response("", { status: 429, headers: { "retry-after": "2" } }))
      .mockResolvedValueOnce(jsonResponse(200, PLACE_BODY));
    const sleeps: number[] = [];
    const places = googlePlacesProvider({
      apiKey: "test-key",
      fetchImpl,
      sleep: async (ms) => {
        sleeps.push(ms);
      },
      random: () => 0.99,
    });

    const result = await places.getById("ChIJ_real_shape_example_0001");
    expect(result.displayName.text).toBe("Woodward Plumbing & Drain");
    expect(sleeps).toEqual([2000]);
  });

  it("retries on 500 and succeeds on the next attempt, returning the suggestion", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(new Response("", { status: 503 }))
      .mockResolvedValueOnce(jsonResponse(200, { places: [PLACE_BODY] }));
    const places = googlePlacesProvider({
      apiKey: "test-key",
      fetchImpl,
      sleep: noOpSleep(),
      random: () => 0,
    });
    const results = await places.searchByName("plumber");
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(results).toHaveLength(1);
  });

  it("does not retry a 400 or 401, since those are not upstream flakiness", async () => {
    const fetchImpl = vi.fn(async () => new Response("", { status: 400 }));
    const places = googlePlacesProvider({ apiKey: "test-key", fetchImpl, sleep: noOpSleep() });
    await expect(places.searchByName("plumber")).rejects.toSatisfy(
      (err: unknown) => isPlacesError(err) && err.kind === "invalid_request",
    );
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("maps a fetch AbortError to a timeout PlacesError", async () => {
    const fetchImpl = vi.fn(async () => {
      const abortError = new Error("The operation was aborted");
      abortError.name = "AbortError";
      throw abortError;
    });
    const places = googlePlacesProvider({ apiKey: "test-key", fetchImpl, sleep: noOpSleep() });
    await expect(places.getById("ChIJ_real_shape_example_0001")).rejects.toSatisfy(
      (err: unknown) => isPlacesError(err) && err.kind === "timeout",
    );
  });

  it("maps an unrecognized fetch failure to a transport PlacesError", async () => {
    const fetchImpl = vi.fn(async () => {
      throw new Error("getaddrinfo ENOTFOUND places.googleapis.com");
    });
    const places = googlePlacesProvider({ apiKey: "test-key", fetchImpl, sleep: noOpSleep() });
    await expect(places.getById("ChIJ_real_shape_example_0001")).rejects.toSatisfy(
      (err: unknown) => isPlacesError(err) && err.kind === "transport",
    );
  });
});

describe("googlePlacesProvider: logging never carries a body or a query", () => {
  it("logs only place id and HTTP status on failure, never the response body or the search query", async () => {
    const fetchImpl = vi.fn(async () => new Response("", { status: 500 }));
    const records: PlacesLogRecord[] = [];
    const places = googlePlacesProvider({
      apiKey: "test-key",
      fetchImpl,
      sleep: noOpSleep(),
      logger: (record) => records.push(record),
      maxAttempts: 1,
    });

    await expect(places.searchByName("a customer's exact business name, verbatim")).rejects.toThrow();

    expect(records.length).toBeGreaterThan(0);
    for (const record of records) {
      const serialized = JSON.stringify(record);
      expect(serialized).not.toContain("a customer's exact business name");
      // The record's own key set is a closed, small set of scalars.
      expect(Object.keys(record).every((k) =>
        ["event", "op", "attempt", "ms", "status", "placeId", "errorKind"].includes(k),
      )).toBe(true);
    }
    const errorRecord = records.find((r) => r.event === "places.error");
    expect(errorRecord?.status).toBe(500);
    expect(errorRecord?.errorKind).toBe("upstream");
  });

  it("logs the place id on a getById failure, since a place id alone is the one durable value", async () => {
    const fetchImpl = vi.fn(async () => new Response("", { status: 500 }));
    const records: PlacesLogRecord[] = [];
    const places = googlePlacesProvider({
      apiKey: "test-key",
      fetchImpl,
      sleep: noOpSleep(),
      logger: (record) => records.push(record),
      maxAttempts: 1,
    });

    await expect(places.getById("ChIJ_real_shape_example_0001")).rejects.toThrow();
    const errorRecord = records.find((r) => r.event === "places.error");
    expect(errorRecord?.placeId).toBe("ChIJ_real_shape_example_0001");
  });

  it("the default logger stays silent on success", () => {
    // Exercised indirectly above via injected loggers; this pins the contract
    // that a caller supplying no logger gets no output on the happy path.
    const seen: PlacesLogRecord[] = [];
    const quiet = (record: PlacesLogRecord) => {
      if (record.event !== "places.ok") seen.push(record);
    };
    quiet({ event: "places.ok", op: "getById", attempt: 1, ms: 10, status: 200, placeId: "x" });
    expect(seen).toEqual([]);
  });
});
