import { describe, expect, it } from "vitest";
import {
  COMMON_PASSWORD_COUNT,
  isCommonPassword,
  OPERATOR_PASSWORD_MAX_LENGTH,
  OPERATOR_PASSWORD_MIN_LENGTH,
  passwordRefusal,
} from "./operator-password";

/**
 * ADR-0029 decision 2: the operator password rules, from NIST SP 800-63B-4.
 * At least 15 characters and at most 128, counted as code points after the
 * same trim and NFC the hash uses; no composition rules; refused when it is
 * on the bundled common-password list or contains the email's local part or
 * "customerready". Gate tests, not skippable.
 */

const EMAIL = "brendan.north@example.com";

describe("operator password rules (ADR-0029 decision 2)", () => {
  it("the bounds are NIST's single-factor floor and a 128 character ceiling", () => {
    expect(OPERATOR_PASSWORD_MIN_LENGTH).toBe(15);
    expect(OPERATOR_PASSWORD_MAX_LENGTH).toBe(128);
  });

  it("accepts a 15 character password with no composition rules at all", () => {
    expect(passwordRefusal("tall pines slow", { email: EMAIL })).toBeNull();
    expect(passwordRefusal("a".repeat(7) + " b".repeat(4), { email: EMAIL })).toBeNull();
  });

  it("refuses 14 characters and 129, and counts after trim and by code point", () => {
    expect(passwordRefusal("x".repeat(14), { email: EMAIL })).toBe("too_short");
    expect(passwordRefusal(`   ${"tall pines sl"}   `, { email: EMAIL })).toBe("too_short");
    expect(passwordRefusal("y".repeat(129), { email: EMAIL })).toBe("too_long");
    expect(passwordRefusal("z".repeat(128), { email: EMAIL })).not.toBe("too_long");
    // Fifteen emoji are fifteen characters, not thirty UTF-16 units.
    expect(passwordRefusal("\u{1F332}".repeat(15), { email: EMAIL })).toBeNull();
    expect(passwordRefusal("\u{1F332}".repeat(14), { email: EMAIL })).toBe("too_short");
  });

  it("refuses an entry on the bundled common-password list, in any case", () => {
    expect(COMMON_PASSWORD_COUNT).toBeGreaterThan(10_000);
    expect(isCommonPassword("1qaz2wsx3edc4rfv")).toBe(true);
    expect(passwordRefusal("1qaz2wsx3edc4rfv", { email: EMAIL })).toBe("common");
    expect(passwordRefusal("PasswordPassword", { email: EMAIL })).toBe("common");
    expect(passwordRefusal("123456789987654321", { email: EMAIL })).toBe("common");
    expect(isCommonPassword("tall pines slow")).toBe(false);
  });

  it("refuses a password containing the email's local part, in any case", () => {
    expect(passwordRefusal("my name is Brendan.North ok", { email: EMAIL })).toBe("contains_email");
    expect(passwordRefusal("BRENDAN.NORTH and the lake", { email: "Brendan.North@Example.com" })).toBe("contains_email");
    // The rest of the address is not the local part.
    expect(passwordRefusal("example.com is just a domain", { email: EMAIL })).toBeNull();
  });

  it("refuses customerready in any case, with or without an email", () => {
    expect(passwordRefusal("my CustomerReady login 77", { email: EMAIL })).toBe("contains_product");
    expect(passwordRefusal("customerready forever and ever", { email: null })).toBe("contains_product");
  });

  it("a local part under three characters is not a word, so it does not refuse", () => {
    expect(passwordRefusal("a blue heron at dusk", { email: "b@example.com" })).toBeNull();
    expect(passwordRefusal("a blue heron at dusk", { email: "bl@example.com" })).toBeNull();
    expect(passwordRefusal("a blue heron at dusk", { email: "blu@example.com" })).toBe("contains_email");
  });
});
