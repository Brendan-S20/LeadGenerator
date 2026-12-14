import { describe, expect, it } from "vitest";
import { defaultSmsPeriodCloseRouteDeps, handleSmsPeriodCloseCron } from "./handler";

describe("handleSmsPeriodCloseCron", () => {
  const deps = { ...defaultSmsPeriodCloseRouteDeps(), env: { CRON_SECRET: "a".repeat(32) } };
  const authorization = `Bearer ${"a".repeat(32)}`;

  it("answers 404 without the cron secret", async () => {
    expect((await handleSmsPeriodCloseCron(null, deps)).status).toBe(404);
  });

  it("is switched off: it answers disabled and builds nothing", async () => {
    const res = await handleSmsPeriodCloseCron(authorization, {
      ...deps,
      run: () => {
        throw new Error("must not run");
      },
    });
    expect(await res.json()).toEqual({ status: "disabled" });
  });
});
