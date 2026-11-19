import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { LEAD_CAPTURE_LIVE } from "@/app/control/_components/launch-flags";
import { leadFormConfig } from "./config";
import { LIVE_TEST_ENV } from "./testing";

/**
 * LL2-S1 (compliance ll2): the environment alone cannot turn lead capture on.
 * `leadFormConfig` is disabled unless the code constant LEAD_CAPTURE_LIVE is
 * true, so switching on is a reviewed commit.
 */

describe("LL2-S1: the code constant gates the switch", () => {
  it("LEAD_CAPTURE_LIVE is true in the tree since the switching commit (issue #259)", () => {
    expect(LEAD_CAPTURE_LIVE).toBe(true);
  });

  it("the default follows the constant: on with the environment, off without it", () => {
    expect(leadFormConfig(LIVE_TEST_ENV)).toEqual({ enabled: true, secret: LIVE_TEST_ENV.LEAD_FORM_SECRET });
    expect(leadFormConfig({})).toEqual({ enabled: false });
    expect(leadFormConfig(LIVE_TEST_ENV, false)).toEqual({ enabled: false });
  });

  it("only the constant AND the environment together enable it", () => {
    expect(leadFormConfig(LIVE_TEST_ENV, true)).toEqual({ enabled: true, secret: LIVE_TEST_ENV.LEAD_FORM_SECRET });
    expect(leadFormConfig({}, true)).toEqual({ enabled: false });
    expect(leadFormConfig({ ...LIVE_TEST_ENV, LEAD_FORM_ENABLED: "false" }, true)).toEqual({ enabled: false });
  });

  it("the default is the imported constant, not a value the environment could supply", () => {
    const source = readFileSync(join(process.cwd(), "src/app/_lib/leads/config.ts"), "utf8");
    expect(source).toMatch(/import \{ LEAD_CAPTURE_LIVE \} from "@\/app\/control\/_components\/launch-flags";/);
    expect(source).toMatch(/captureLive: boolean = LEAD_CAPTURE_LIVE/);
    expect(source).not.toMatch(/env\[["'`]LEAD_CAPTURE_LIVE/);
  });
});
