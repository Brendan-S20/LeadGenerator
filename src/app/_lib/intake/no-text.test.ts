import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { filesIntakeStore } from "./store";
import { submitIntake } from "./submit";

/**
 * Issue #68 guard: /start sends no text. A /start request is a trade business
 * asking CustomerReady for a site; a confirmation text would be CustomerReady's
 * own message on its own campaign and is out of scope (decided Oct 24).
 *   1. Static: the files a submission runs import no sms code, telephony
 *      provider or Twilio. (The whole module graph does reach SMS code through
 *      unrelated imports; only what a submit runs is checked.)
 *   2. Behavior: a real submit through the files store, with fetch watched
 *      and the SMS send and telephony modules replaced by spies, calls none.
 */

const sms = vi.hoisted(() => ({ calls: [] as string[] }));
vi.mock("@/app/_lib/sms/send", () => ({
  sendText: () => {
    sms.calls.push("sendText");
    throw new Error("a /start submit must not send a text");
  },
}));
vi.mock("@/lib/providers/telephony", () => ({
  twilioTelephony: () => {
    sms.calls.push("twilioTelephony");
    throw new Error("a /start submit must not reach telephony");
  },
}));

const ROOT = process.cwd();
// The code a /start submission runs: the action, the submit path and its alert.
const SUBMIT_PATH = [
  "src/app/control/start/actions.ts",
  "src/app/control/start/claim-request.ts",
  "src/app/_lib/intake/submit.ts",
  "src/app/_lib/intake/store.ts",
  "src/app/_lib/intake/schema.ts",
  "src/app/_lib/intake/serve.ts",
  "src/app/_lib/ops/intake-alert.ts",
];
const BANNED = [/@\/app\/_lib\/sms(\/|$)/, /@\/lib\/providers\/telephony/, /twilio/i, /@\/app\/_lib\/leads\/text-consent/];

describe("/start sends no text (#68)", () => {
  it("the files a /start submission runs import no SMS, telephony or Twilio code", () => {
    const hits: string[] = [];
    for (const rel of SUBMIT_PATH) {
      const text = readFileSync(join(ROOT, rel), "utf8");
      for (const spec of text.matchAll(/(?:from|import)\s*\(?\s*["']([^"']+)["']/g)) {
        if (BANNED.some((b) => b.test(spec[1]!))) hits.push(`${rel} -> ${spec[1]}`);
      }
    }
    expect(hits).toEqual([]);
  });

  describe("a submit", () => {
    let dir: string;
    beforeEach(() => {
      dir = mkdtempSync(join(tmpdir(), "start-no-text-"));
    });
    afterEach(() => {
      rmSync(dir, { recursive: true, force: true });
      vi.unstubAllGlobals();
    });

    it("stores the request and makes no network call, so no text can go", async () => {
      const fetchSpy = vi.fn(async () => new Response("{}"));
      vi.stubGlobal("fetch", fetchSpy);
      const fd = new FormData();
      const values: Record<string, string> = {
        businessName: "Lakeshore Roofing",
        trade: "roofing",
        website: "",
        ownerName: "Sam Ortiz",
        email: "sam@example.com",
        phone: "616-555-0199",
        city: "Holland",
        state: "MI",
        towns: "Zeeland",
        services: "Roof replacement",
        hours: "",
        license: "2102000123",
        street: "412 Lake St",
        notes: "",
        consent: "on",
      };
      for (const [k, v] of Object.entries(values)) fd.set(k, v);
      const out = await submitIntake(fd, { store: filesIntakeStore(() => dir), throttle: async () => ({ ok: true }) as never, client: "203.0.113.9", now: new Date("2026-10-18T14:05:00Z") });
      expect(out).toEqual({ status: "sent" });
      expect(fetchSpy).not.toHaveBeenCalled();
      expect(sms.calls).toEqual([]);
    });
  });
});
