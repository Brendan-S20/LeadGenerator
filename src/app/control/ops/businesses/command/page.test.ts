import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SMS_LIVE_NOW, setSmsStoreForTests } from "@/app/_lib/sms/wiring";
import { memorySms } from "@/lib/providers/db/sms";
import OpsCommandPage from "./page";

/**
 * Issue #68: a call minutes spike is recorded while call tracking is on and
 * texting is off, so /ops must list it then. CALL_TRACKING_LIVE is passed as
 * on here; the real constant stays false.
 */

vi.mock("@/app/_lib/call-tracking/flag", () => ({ CALL_TRACKING_LIVE: true }));
vi.mock("@/app/_lib/ops/require-operator", () => ({ requireOperator: async () => {} }));
vi.mock("@/app/_lib/ops/write-session", () => ({ currentWriteSession: async () => null, opsSessionCookieValue: async () => null }));
vi.mock("@/app/_lib/ops/command-service", () => ({ loadOpsCommandView: async () => null }));
vi.mock("@/app/control/ops/command/view", () => ({ CommandServiceOps: () => null }));

afterEach(() => setSmsStoreForTests(null));

describe("/ops/businesses/command usage spikes", () => {
  it("lists a call minutes spike with call tracking on and texting off", async () => {
    expect(SMS_LIVE_NOW).toBe(false);
    const store = memorySms();
    setSmsStoreForTests(store);
    const at = new Date(Date.now() - 60_000);
    await store.recordAlert("kent-plumbing", { resource: "call_minutes", kind: "spike", key: at.toISOString().slice(0, 10), count: 90, baseline: 16.67, at });
    const page = renderToStaticMarkup((await OpsCommandPage()) as ReactElement);
    expect(page).toContain("Call minutes");
    expect(page).toContain("90 vs 16.67 a day");
  });
});
