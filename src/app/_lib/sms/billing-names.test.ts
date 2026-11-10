import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import * as billingCopy from "@/app/_lib/billing/copy";
import { ALLOWANCES, LINE_ITEMS, OVERAGE_CENTS, REGISTRATION_CENTS } from "./billing-names";
import * as smsCopy from "./copy";

/**
 * Issue #12, decided Oct 24 2026: the word "Twilio" never appears in a
 * customer-facing name, on the invoice, the plan cards, /account or Terms.
 * This fails if any line item name, plan card string, texting copy or the
 * Terms fee wording names the provider. Privacy is not scanned: naming a
 * processor there is a disclosure, not a product name (and #155 owns it).
 */

const PROVIDER = /twilio/i;

function strings(value: unknown, out: string[] = [], depth = 0): string[] {
  if (depth > 6) return out;
  if (typeof value === "string") out.push(value);
  else if (typeof value === "function" && value.length === 0) {
    try {
      strings((value as () => unknown)(), out, depth + 1);
    } catch {
      // A builder that needs arguments is scanned through its source below.
    }
  } else if (Array.isArray(value)) for (const v of value) strings(v, out, depth + 1);
  else if (value && typeof value === "object") for (const v of Object.values(value)) strings(v, out, depth + 1);
  return out;
}

describe("customer-facing names never name the provider", () => {
  it("line item names", () => {
    expect(Object.values(LINE_ITEMS)).toEqual(["Text messaging", "Picture messages", "Call minutes", "Extra phone number", "Call recording", "Text messaging registration"]);
    for (const name of Object.values(LINE_ITEMS)) expect(name).not.toMatch(PROVIDER);
  });

  it("plan card copy and the texting copy shown in /account", () => {
    for (const s of strings(billingCopy)) expect(s).not.toMatch(PROVIDER);
    for (const s of strings(smsCopy)) expect(s).not.toMatch(PROVIDER);
    for (const f of ["src/app/_lib/billing/copy.ts", "src/app/_lib/sms/copy.ts", "src/app/control/account/sms.tsx"]) {
      expect(readFileSync(join(process.cwd(), f), "utf8")).not.toMatch(PROVIDER);
    }
  });

  it("Terms", () => {
    expect(readFileSync(join(process.cwd(), "docs/legal/terms.md"), "utf8")).not.toMatch(PROVIDER);
  });
});

describe("the approved numbers", () => {
  it("allowances per plan", () => {
    expect(ALLOWANCES).toEqual({
      foundation: { texts: 0, callMinutes: 0, numbers: 0 },
      growth: { texts: 200, callMinutes: 500, numbers: 1 },
      command: { texts: 1000, callMinutes: 1500, numbers: 3 },
    });
  });

  it("overage rates and registration at cost", () => {
    expect(OVERAGE_CENTS).toEqual({ texts: 3, pictureMessages: 6, callMinutes: 5, recordingMinutes: 1, extraNumber: 300 });
    expect(REGISTRATION_CENTS.brand + REGISTRATION_CENTS.vetting).toBe(1950);
  });
});
