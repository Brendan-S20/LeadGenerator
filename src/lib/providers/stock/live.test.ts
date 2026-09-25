import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { isStockError, NotConfiguredError } from "./errors";
import { stockProviderFromEnv } from "./index";
import {
  assertServerRuntime,
  LIVE_STOCK_PROVIDERS,
  liveStockProvider,
  PEXELS_API_KEY_ENV,
  readStockConfig,
  RETIRED_STOCK_API_KEY_ENV,
  RULED_PROFILES,
  STOCK_PROVIDER_ENV,
} from "./live";
import { PEXELS_TERMS_READ_ON, PEXELS_TERMS_URL, PEXELS_TERMS_VERSION } from "./pexels";
import { silentStockLogger, type StockLogRecord } from "./log";

const KEY = "stock_key_VALUE_MUST_NEVER_APPEAR_0123456789";
const REPO = join(__dirname, "..", "..", "..", "..");

function refusal(fn: () => unknown): NotConfiguredError {
  try {
    fn();
  } catch (error) {
    if (error instanceof NotConfiguredError) return error;
    throw error;
  }
  throw new Error("expected NotConfiguredError, got none");
}

describe("liveStockProvider: Pexels only, per INV-29", () => {
  it("rules exactly one provider, pexels; filling RULED_PROFILES further is a reviewed flip", () => {
    expect(Object.keys(RULED_PROFILES)).toEqual(["pexels"]);
    expect(Object.isFrozen(RULED_PROFILES)).toBe(true);
  });

  it("the pexels profile quotes INV-29: store required, credit requested, no trigger, the pinned terms, PEXELS_API_KEY", () => {
    expect(RULED_PROFILES.pexels).toEqual({
      provider: "pexels",
      ruling: "docs/03 INV-29, 2026-09-25",
      licenseName: "Pexels License",
      termsUrl: "https://www.pexels.com/terms-of-service/",
      termsVersion: "Last updated: November 15th, 2024",
      termsReadOn: "2026-09-25",
      serve: "store_required",
      attribution: "requested",
      downloadTrigger: false,
      apiKeyEnv: "PEXELS_API_KEY",
    });
  });

  it("pins the terms URL, version and read date as exported constants (ADR-0020)", () => {
    expect(PEXELS_TERMS_URL).toBe("https://www.pexels.com/terms-of-service/");
    expect(PEXELS_TERMS_VERSION).toBe("Last updated: November 15th, 2024");
    expect(PEXELS_TERMS_READ_ON).toBe("2026-09-25");
  });

  it("refuses when STOCK_PROVIDER is unset, naming the ruling", () => {
    const err = refusal(() => liveStockProvider({ env: {}, logger: silentStockLogger }));
    expect(err.name).toBe("NotConfiguredError");
    expect(err.kind).toBe("not_configured");
    expect(isStockError(err)).toBe(true);
    expect(err.message).toContain(STOCK_PROVIDER_ENV);
    expect(err.message).toContain("docs/03");
  });

  for (const provider of LIVE_STOCK_PROVIDERS.filter((name) => name !== "pexels")) {
    it(`refuses ${provider} even with every plausible key set, because INV-29 does not rule it usable`, () => {
      const log = vi.fn<(record: StockLogRecord) => void>();
      const fetchImpl = vi.fn();
      const err = refusal(() =>
        liveStockProvider({
          env: {
            [STOCK_PROVIDER_ENV]: provider,
            [PEXELS_API_KEY_ENV]: KEY,
            UNSPLASH_ACCESS_KEY: KEY,
            PIXABAY_API_KEY: KEY,
            [RETIRED_STOCK_API_KEY_ENV]: KEY,
          },
          fetchImpl: fetchImpl as unknown as typeof fetch,
          logger: log,
        }),
      );
      expect(err.message).toContain("not ruled usable");
      expect(err.message).toContain("INV-29");
      expect(err.message).not.toContain(KEY);
      expect(fetchImpl).not.toHaveBeenCalled();
      expect(log).toHaveBeenCalledTimes(1);
      const record = log.mock.calls[0]![0];
      expect(record).toMatchObject({ event: "stock.refused", op: "configure", provider, errorKind: "not_configured" });
      expect(JSON.stringify(record)).not.toContain(KEY);
    });
  }

  it("refuses pexels without PEXELS_API_KEY, making no request", () => {
    const fetchImpl = vi.fn();
    const err = refusal(() =>
      liveStockProvider({ env: { [STOCK_PROVIDER_ENV]: "pexels" }, fetchImpl: fetchImpl as unknown as typeof fetch, logger: silentStockLogger }),
    );
    expect(err.message).toContain(PEXELS_API_KEY_ENV);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("does not read the retired STOCK_API_KEY, and says so without echoing it", () => {
    const err = refusal(() => readStockConfig({ [STOCK_PROVIDER_ENV]: "pexels", [RETIRED_STOCK_API_KEY_ENV]: KEY }));
    expect(err.message).toContain(`${RETIRED_STOCK_API_KEY_ENV} is set but no longer read`);
    expect(err.message).toContain(PEXELS_API_KEY_ENV);
    expect(err.message).not.toContain(KEY);
  });

  it("builds the pexels adapter from STOCK_PROVIDER=pexels and PEXELS_API_KEY, without a request at construction", () => {
    const fetchImpl = vi.fn();
    const stock = liveStockProvider({
      env: { [STOCK_PROVIDER_ENV]: " pexels ", [PEXELS_API_KEY_ENV]: KEY },
      fetchImpl: fetchImpl as unknown as typeof fetch,
      logger: silentStockLogger,
    });
    expect(stock.name).toBe("pexels");
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(JSON.stringify(stock)).not.toContain(KEY);
  });

  it("refuses an unknown provider without echoing the value", () => {
    const err = refusal(() => readStockConfig({ [STOCK_PROVIDER_ENV]: KEY }));
    expect(err.message).not.toContain(KEY);
  });

  it("refuses a NEXT_PUBLIC_ stock or Pexels variable outright", () => {
    for (const name of ["NEXT_PUBLIC_STOCK_API_KEY", "NEXT_PUBLIC_PEXELS_API_KEY"]) {
      const err = refusal(() => readStockConfig({ [name]: KEY, [STOCK_PROVIDER_ENV]: "pexels", [PEXELS_API_KEY_ENV]: KEY }));
      expect(err.message).toContain("NEXT_PUBLIC_");
      expect(err.message).not.toContain(KEY);
    }
  });

  it("refuses to run in a browser-like runtime", () => {
    expect(() => assertServerRuntime({ window: {} })).toThrow(/server only/);
    expect(() => assertServerRuntime({ document: {} })).toThrow(/server only/);
    expect(() => assertServerRuntime({})).not.toThrow();
  });
});

describe("stockProviderFromEnv", () => {
  it("gives the keyless fake when STOCK_PROVIDER is unset, blank or fake, even with PEXELS_API_KEY present", () => {
    expect(stockProviderFromEnv({}).name).toBe("fake");
    expect(stockProviderFromEnv({ [STOCK_PROVIDER_ENV]: "  " }).name).toBe("fake");
    expect(stockProviderFromEnv({ [PEXELS_API_KEY_ENV]: KEY }).name).toBe("fake");
    expect(stockProviderFromEnv({ [STOCK_PROVIDER_ENV]: "fake", [PEXELS_API_KEY_ENV]: KEY }).name).toBe("fake");
  });

  it("routes pexels with its key to the live Pexels adapter", () => {
    expect(stockProviderFromEnv({ [STOCK_PROVIDER_ENV]: "pexels", [PEXELS_API_KEY_ENV]: KEY }).name).toBe("pexels");
  });

  it("routes unsplash or pixabay to a refusal", () => {
    for (const provider of ["unsplash", "pixabay"]) {
      expect(() => stockProviderFromEnv({ [STOCK_PROVIDER_ENV]: provider, [PEXELS_API_KEY_ENV]: KEY })).toThrow(NotConfiguredError);
    }
  });
});

describe(".env.example stock rows", () => {
  const lines = readFileSync(join(REPO, ".env.example"), "utf8").split("\n");
  const settings = lines.filter((line) => !line.trimStart().startsWith("#"));
  const names = settings.map((line) => line.split("=")[0]!.trim()).filter((name) => name !== "");

  it("documents STOCK_PROVIDER and PEXELS_API_KEY with empty values", () => {
    expect(settings).toContain(`${STOCK_PROVIDER_ENV}=`);
    expect(settings).toContain(`${PEXELS_API_KEY_ENV}=`);
  });

  it("wires no retired, Unsplash or Pixabay key (INV-29 S1)", () => {
    expect(names).not.toContain(RETIRED_STOCK_API_KEY_ENV);
    expect(names.filter((name) => /UNSPLASH|PIXABAY/.test(name))).toEqual([]);
  });

  it("no stock setting carries a NEXT_PUBLIC_ or VERCEL_ prefix", () => {
    expect(names.filter((name) => /^(NEXT_PUBLIC_|VERCEL_)\w*(STOCK|PEXELS)/.test(name))).toEqual([]);
  });

  it("names Pexels, PEXELS_API_KEY as server-only, and INV-29 S1 in the comment above the rows", () => {
    const at = lines.indexOf(`${STOCK_PROVIDER_ENV}=`);
    const block = lines.slice(Math.max(0, at - 12), at).join("\n");
    expect(block).toContain("Pexels");
    expect(block).toContain("PEXELS_API_KEY");
    expect(block).toContain("server-only");
    expect(block).toContain("INV-29");
    expect(block).toContain("S1");
    expect(block).not.toContain("waits on");
  });
});
