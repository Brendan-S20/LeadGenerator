import { describe, expect, it } from "vitest";
import { alertOnMissedCall } from "./alerts";
import { optedIn, smsWorld } from "./testing";

/** #68: a claim whose alert never went out must not hold back a later one. */

const call = (sid: string) => ({ slug: "alpha", providerCallSid: sid, caller: "+13135550123", status: "missed" }) as never;

describe("owner alert claims", () => {
  for (const step of ["settings", "alerts"] as const) {
    it(`a failed ${step} read leaves a failed row, and the caller's next missed call still alerts`, async () => {
      const w = smsWorld();
      await optedIn(w);
      const broken = { ...w.deps, store: { ...w.store, [step]: async () => { throw new Error("read failed"); } } };
      await expect(alertOnMissedCall(call("CA1"), broken)).rejects.toThrow("read failed");
      expect((await w.store.alerts("alpha")).find((r) => r.triggerRef === "CA1")?.status).toBe("failed");

      const next = await alertOnMissedCall(call("CA2"), w.deps);
      expect(next).toMatchObject({ kind: "settled", row: { status: "sent" } });
      expect(w.sender.sent).toHaveLength(1);
    });
  }

  it("a text that went out is never recorded as failed when the sent write fails", async () => {
    const w = smsWorld();
    await optedIn(w);
    let writes = 0;
    const store = {
      ...w.store,
      finishAlert: async (...args: Parameters<typeof w.store.finishAlert>) => {
        if (writes++ === 0) throw new Error("write failed");
        return w.store.finishAlert(...args);
      },
    };
    await expect(alertOnMissedCall(call("CA1"), { ...w.deps, store })).rejects.toThrow("write failed");
    expect(w.sender.sent).toHaveLength(1);
    expect((await w.store.alerts("alpha")).find((r) => r.triggerRef === "CA1")?.status).toBe("pending");
  });
});
