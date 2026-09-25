import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { isStockError, NotConfiguredError } from "./errors";
import { stockProviderFromEnv } from "./index";
import {
  assertServerRuntime,
  LIVE_STOCK_PROVIDERS,
  liveStockProvider,
  readStockConfig,
  RULED_PROFILES,
  STOCK_API_KEY_ENV,
  STOCK_PROVIDER_ENV,
} from "./live";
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

describe("liveStockProvider, stubbed until the docs/03 ruling", () => {
  it("has no ruled provider yet; filling RULED_PROFILES is the reviewed flip", () => {
    expect(RULED_PROFILES).toEqual({});
  });

  it("refuses when STOCK_PROVIDER is unset, naming the ruling", () => {
    const err = refusal(() => liveStockProvider({ env: {}, logger: silentStockLogger }));
    expect(err.name).toBe("NotConfiguredError");
    expect(err.kind).toBe("not_configured");
    expect(isStockError(err)).toBe(true);
    expect(err.message).toContain(STOCK_PROVIDER_ENV);
    expect(err.message).toContain("docs/03");
  });

  for (const provider of LIVE_STOCK_PROVIDERS) {
    it(`refuses ${provider} with a key set, because no ruling names it yet`, () => {
      const log = vi.fn<(record: StockLogRecord) => void>();
      const fetchImpl = vi.fn();
      const err = refusal(() =>
        liveStockProvider({
          env: { [STOCK_PROVIDER_ENV]: provider, [STOCK_API_KEY_ENV]: KEY },
          fetchImpl: fetchImpl as unknown as typeof fetch,
          logger: log,
        }),
      );
      expect(err.message).toContain("not ruled usable yet");
      expect(err.message).toContain("docs/03");
      expect(err.message).not.toContain(KEY);
      expect(fetchImpl).not.toHaveBeenCalled();
      expect(log).toHaveBeenCalledTimes(1);
      const record = log.mock.calls[0]![0];
      expect(record).toMatchObject({ event: "stock.refused", op: "configure", provider, errorKind: "not_configured" });
      expect(JSON.stringify(record)).not.toContain(KEY);
    });
  }

  it("refuses an unknown provider without echoing the value", () => {
    const err = refusal(() => readStockConfig({ [STOCK_PROVIDER_ENV]: KEY }));
    expect(err.message).not.toContain(KEY);
  });

  it("refuses a NEXT_PUBLIC_ stock variable outright", () => {
    const err = refusal(() => readStockConfig({ NEXT_PUBLIC_STOCK_API_KEY: KEY, [STOCK_PROVIDER_ENV]: "pexels" }));
    expect(err.message).toContain("NEXT_PUBLIC_");
    expect(err.message).not.toContain(KEY);
  });

  it("refuses to run in a browser-like runtime", () => {
    expect(() => assertServerRuntime({ window: {} })).toThrow(/server only/);
    expect(() => assertServerRuntime({ document: {} })).toThrow(/server only/);
    expect(() => assertServerRuntime({})).not.toThrow();
  });
});

describe("stockProviderFromEnv", () => {
  it("gives the keyless fake when STOCK_PROVIDER is unset, blank or fake", () => {
    expect(stockProviderFromEnv({}).name).toBe("fake");
    expect(stockProviderFromEnv({ [STOCK_PROVIDER_ENV]: "  " }).name).toBe("fake");
    expect(stockProviderFromEnv({ [STOCK_PROVIDER_ENV]: "fake", [STOCK_API_KEY_ENV]: KEY }).name).toBe("fake");
  });

  it("routes a named provider to the live stub, which refuses", () => {
    expect(() => stockProviderFromEnv({ [STOCK_PROVIDER_ENV]: "unsplash", [STOCK_API_KEY_ENV]: KEY })).toThrow(NotConfiguredError);
  });
});

describe(".env.example stock rows", () => {
  const lines = readFileSync(join(REPO, ".env.example"), "utf8").split("\n");
  const settings = lines.filter((line) => !line.trimStart().startsWith("#"));

  it("documents STOCK_PROVIDER and STOCK_API_KEY with empty values", () => {
    expect(settings).toContain(`${STOCK_PROVIDER_ENV}=`);
    expect(settings).toContain(`${STOCK_API_KEY_ENV}=`);
  });

  it("no stock setting carries a NEXT_PUBLIC_ or VERCEL_ prefix", () => {
    expect(settings.filter((line) => /^(NEXT_PUBLIC_|VERCEL_)\w*STOCK/.test(line))).toEqual([]);
  });

  it("says the value waits on the docs/03 ruling and the key is server-only", () => {
    const block = lines.slice(Math.max(0, lines.indexOf(`${STOCK_PROVIDER_ENV}=`) - 10), lines.indexOf(`${STOCK_PROVIDER_ENV}=`)).join("\n");
    expect(block).toContain("docs/03");
    expect(block).toContain("server-only");
  });
});
