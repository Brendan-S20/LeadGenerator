import { beforeEach, describe, expect, it, vi } from "vitest";
import { INTERNAL_FIELD, START_INTERNAL_HEADER } from "@/app/_lib/analytics/funnel";

/**
 * Issue #305: the action marks a request as a test from the middleware's
 * header too, so a JavaScript-off post to `/start?internal=1` is never stored
 * as a real request or counted as `intake_submitted`.
 */

const h = vi.hoisted(() => ({ headers: new Headers(), submit: vi.fn(), track: vi.fn(), after: vi.fn(), confirm: vi.fn() }));

vi.mock("next/headers", () => ({ headers: async () => h.headers }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT ${to}`);
  },
}));
vi.mock("next/server", () => ({ after: h.after }));
vi.mock("@/app/_lib/intake/confirmation", () => ({ sendStartConfirmation: h.confirm }));
vi.mock("@/app/_lib/intake/serve", () => ({ startFormServesNow: () => true }));
vi.mock("@/app/_lib/intake/store", () => ({ intakeStoreFor: () => ({ insert: async () => undefined }) }));
vi.mock("@/app/_lib/accounts/throttle", () => ({ takeSlots: async () => true }));
vi.mock("@/app/_lib/ops/intake-alert", () => ({ alertIntakeReceived: async () => undefined, defaultIntakeAlertDeps: () => ({}) }));
vi.mock("@/app/_lib/analytics/server", () => ({ trackFunnelServer: h.track }));
vi.mock("@/app/_lib/intake/submit", () => ({ submitIntake: h.submit }));

const { submitStartAction } = await import("./actions");

async function run(form: FormData): Promise<{ isTest: boolean | undefined }> {
  await expect(submitStartAction({ status: "idle" }, form)).rejects.toThrow("REDIRECT /start?sent=1");
  return { isTest: h.submit.mock.calls[0]?.[1]?.isTest };
}

beforeEach(() => {
  h.headers = new Headers();
  h.submit.mockReset();
  h.track.mockReset();
  h.after.mockReset();
  h.confirm.mockReset();
  h.submit.mockImplementation(async (_form: FormData, deps: { store: { insert: (r: unknown) => Promise<unknown> } }) => {
    await deps.store.insert({});
    return { status: "sent" };
  });
});

describe("submitStartAction internal mark (#305)", () => {
  it("the middleware's header marks the request a test with no form field (JavaScript off)", async () => {
    h.headers = new Headers({ [START_INTERNAL_HEADER]: "1" });
    expect((await run(new FormData())).isTest).toBe(true);
    expect(h.track).not.toHaveBeenCalled();
  });

  it("the browser's form field still marks it a test (JavaScript on)", async () => {
    const form = new FormData();
    form.set(INTERNAL_FIELD, "1");
    expect((await run(form)).isTest).toBe(true);
    expect(h.track).not.toHaveBeenCalled();
  });

  it("neither mark: a real request, counted once", async () => {
    expect((await run(new FormData())).isTest).toBe(false);
    expect(h.track).toHaveBeenCalledTimes(1);
  });
});

describe("submitStartAction confirmation", () => {
  it("queues the confirmation for after the response, with the stored address and the client", async () => {
    h.headers = new Headers({ "x-forwarded-for": "203.0.113.9, 10.0.0.1" });
    h.submit.mockImplementation(async (_form: FormData, deps: { confirm: (r: unknown) => void }) => {
      deps.confirm({ email: "sam@example.com" });
      return { status: "sent" };
    });
    await expect(submitStartAction({ status: "idle" }, new FormData())).rejects.toThrow("REDIRECT /start?sent=1");
    expect(h.confirm).not.toHaveBeenCalled();
    await h.after.mock.calls[0]![0]();
    expect(h.confirm).toHaveBeenCalledWith("sam@example.com", "203.0.113.9");
  });
});
