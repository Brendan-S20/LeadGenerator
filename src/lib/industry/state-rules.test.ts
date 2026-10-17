import { describe, expect, it } from "vitest";
import { licenseRuleFor, packHasStateLicenseRule } from "./state-rules";

describe("STATE_LICENSE_RULES", () => {
  it("holds Michigan replacement trades to R 338.1532(1)", () => {
    const rule = licenseRuleFor("MI", "trades_replacement");
    expect(rule?.citation).toBe("R 338.1532(1)");
    expect(rule?.requires).toEqual(["licensedName", "licenseNumber", "streetAddress"]);
  });

  it("has no rule for another state, another pack, or no state", () => {
    expect(licenseRuleFor("TX", "trades_replacement")).toBeNull();
    expect(licenseRuleFor("MI", "trades_emergency")).toBeNull();
    expect(licenseRuleFor(null, "trades_replacement")).toBeNull();
  });

  it("knows which packs some state holds to a rule", () => {
    expect(packHasStateLicenseRule("trades_replacement")).toBe(true);
    expect(packHasStateLicenseRule("auto_marine")).toBe(false);
  });
});
