import { describe, expect, it } from "vitest";
import { parseCustomerCsv, REVIEW_CSV_MAX_BYTES, REVIEW_CSV_MAX_ROWS } from "./csv";

describe("parseCustomerCsv", () => {
  it("reads name and email, skips a header and blank lines, and normalizes the address", () => {
    expect(parseCustomerCsv("name,email\r\nAnn Lee, Ann@Example.com \n\n\"Diaz, Bo\",bo@example.com\n")).toEqual({
      ok: true,
      rows: [
        { name: "Ann Lee", email: "ann@example.com" },
        { name: "Diaz, Bo", email: "bo@example.com" },
      ],
    });
    expect(parseCustomerCsv("﻿Name,E-mail\nAnn,ann@example.com")).toEqual({ ok: true, rows: [{ name: "Ann", email: "ann@example.com" }] });
  });

  it("refuses the whole file and names the bad lines", () => {
    expect(parseCustomerCsv("Ann,ann@example.com\nBo,not-an-address\nCy,cy@example.com,555-0100\n,dee@example.com\n\"Ed,ed@example.com")).toEqual({
      ok: false,
      reason: "lines",
      lines: [2, 3, 4, 5],
    });
    expect(parseCustomerCsv("<b>Ann</b>,ann@example.com")).toMatchObject({ ok: false, reason: "lines", lines: [1] });
  });

  it("refuses an empty file, too many rows and too many bytes", () => {
    expect(parseCustomerCsv("name,email\n\n")).toEqual({ ok: false, reason: "empty" });
    const many = Array.from({ length: REVIEW_CSV_MAX_ROWS + 1 }, (_, i) => `C${i},c${i}@example.com`).join("\n");
    expect(parseCustomerCsv(many)).toEqual({ ok: false, reason: "too_many" });
    expect(parseCustomerCsv("a".repeat(REVIEW_CSV_MAX_BYTES + 1))).toEqual({ ok: false, reason: "too_big" });
  });
});
