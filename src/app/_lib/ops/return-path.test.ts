import { describe, expect, it } from "vitest";
import { OPS_RETURN_MAX_LENGTH, opsEnterHref, safeOpsReturnPath } from "./return-path";

/**
 * Issue #195: the return path after sign-in is a redirect target taken from a
 * request, so these are the open-redirect cases. Every one that is not a
 * same-origin `/ops` path must come back null, which sends the sign-in to
 * `/ops`.
 */

describe("safeOpsReturnPath accepts same-origin /ops paths", () => {
  it.each([
    "/ops",
    "/ops/",
    "/ops/businesses",
    "/ops/prospects/vandenberg-roofing",
    "/ops/work?filter=open",
    "/ops/requests?status=new&page=2",
    "/ops/businesses?q=acme+roofing",
    "/ops/businesses?q=a%20b",
  ])("%s", (path) => {
    expect(safeOpsReturnPath(path)).toBe(path);
  });
});

describe("safeOpsReturnPath refuses everything else (open redirect)", () => {
  it.each([
    // Not a string, empty, too long.
    [undefined],
    [null],
    [42],
    [["/ops"]],
    [""],
    [`/ops/${"a".repeat(OPS_RETURN_MAX_LENGTH)}`],
    // Absolute and scheme-relative URLs.
    ["https://evil.example/ops"],
    ["http://localhost/ops"],
    ["//evil.example"],
    ["//evil.example/ops"],
    ["///evil.example"],
    ["javascript:alert(1)"],
    ["data:text/html,hi"],
    // Backslashes, which browsers read as slashes.
    ["/\\evil.example"],
    ["\\\\evil.example"],
    ["/ops\\..\\account"],
    ["/ops/\\evil.example"],
    // Encoded tricks: every percent escape in the path is refused.
    ["/ops/%2e%2e/account"],
    ["/ops%2f..%2faccount"],
    ["/ops/%5c%5cevil.example"],
    ["/ops/%2F%2Fevil.example"],
    ["%2fops"],
    ["/ops/%0d%0aSet-Cookie:x"],
    // Malformed escape in the query.
    ["/ops?x=%zz"],
    ["/ops?x=%E0%A4%A"],
    // Dot segments and empty segments.
    ["/ops/../account"],
    ["/ops/./x"],
    ["/ops//evil.example"],
    ["/ops/x//y"],
    // Not under /ops.
    ["/"],
    ["/account"],
    ["/opsx"],
    ["/ops-evil"],
    ["ops"],
    ["ops/businesses"],
    ["/OPS"],
    ["/control/ops"],
    // Whitespace, control characters, fragments.
    [" /ops"],
    ["/ops "],
    ["/ops\t"],
    ["/ops\n//evil.example"],
    ["/ops\r\nLocation: https://evil.example"],
    ["/ops\u0000"],
    ["/ops#x"],
    ["/ops?x=<script>"],
    ["/ops?x=\"y"],
    // Never back to the form itself or to sign-out.
    ["/ops/enter"],
    ["/ops/enter/"],
    ["/ops/enter?next=/ops"],
    ["/ops/ENTER"],
    ["/ops/sign-out"],
  ])("%j", (value) => {
    expect(safeOpsReturnPath(value)).toBeNull();
  });

  it("no accepted value resolves off our own origin", () => {
    for (const path of ["/ops", "/ops/a?b=c", "/ops/x/y/"]) {
      const resolved = new URL(safeOpsReturnPath(path) as string, "https://customerready.app");
      expect(resolved.origin).toBe("https://customerready.app");
      expect(resolved.pathname.startsWith("/ops")).toBe(true);
    }
  });
});

describe("opsEnterHref", () => {
  it("carries a safe return path, encoded", () => {
    expect(opsEnterHref("/ops/businesses")).toBe("/ops/enter?next=%2Fops%2Fbusinesses");
    expect(opsEnterHref("/ops/work?filter=open")).toBe("/ops/enter?next=%2Fops%2Fwork%3Ffilter%3Dopen");
  });

  it("is the plain form for /ops, null or anything unsafe", () => {
    for (const v of ["/ops", null, "//evil.example", "https://evil.example/ops", "/account"]) {
      expect(opsEnterHref(v)).toBe("/ops/enter");
    }
  });
});
