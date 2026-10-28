import { describe, expect, it } from "vitest";
import { OFFER_REASONS } from "@/lib/pipeline/offer-banner";
import { offerMessage } from "./offer-banner";

describe("offerMessage", () => {
  it("shows only fixed copy: known reason codes become their sentences and anything else is dropped", () => {
    const msg = offerMessage("claims", "up_to,financing,<script>,up_to,toString");
    expect(msg?.tone).toBe("error");
    expect(msg?.lines).toEqual(["We can't put that offer on your site yet.", OFFER_REASONS.up_to, OFFER_REASONS.financing]);
  });

  it("covers the saved, removed, unavailable, dates and length outcomes, and ignores an unknown value", () => {
    expect(offerMessage("saved", undefined)?.tone).toBe("ok");
    expect(offerMessage("removed", undefined)?.tone).toBe("ok");
    expect(offerMessage("unavailable", undefined)?.lines[0]).toMatch(/Growth and Command/);
    expect(offerMessage("dates", undefined)?.lines[0]).toMatch(/end date/);
    expect(offerMessage("length", undefined)?.lines[0]).toMatch(/characters/);
    expect(offerMessage("nope", undefined)).toBeUndefined();
  });
});
