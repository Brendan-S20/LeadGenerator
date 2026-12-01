import { describe, expect, it } from "vitest";
import { CLAIM_PITCH } from "@/app/_lib/accounts/copy";
import { DISCLOSURE_GBP } from "@/lib/render/html";
import * as copy from "./manager-copy";
import { CONSENT_COPY_STATUS } from "./consent";

const ALL = Object.values(copy)
  .flatMap((v) => (typeof v === "string" ? [v] : Array.isArray(v) ? v : typeof v === "object" && v ? Object.values(v) : []))
  .filter((v): v is string => typeof v === "string");

describe("the manager steps copy", () => {
  it("reuses the approved INV-5 sentences verbatim, from their sources", () => {
    expect(CLAIM_PITCH[0]).toContain(copy.MANAGER_OWNERSHIP_LINE);
    expect(copy.MANAGER_FREE_LINE).toBe(DISCLOSURE_GBP);
  });

  it("is a draft, and the consent wording it reuses is still a draft", () => {
    expect(copy.MANAGER_COPY_STATUS).toBe("draft_pending_compliance");
    expect(CONSENT_COPY_STATUS).toBe("draft_pending_compliance");
  });

  it("asks for Manager and never Owner, and makes no partnership or certification claim", () => {
    expect(copy.MANAGER_STEPS.join(" ")).toMatch(/Choose Manager as the access level\. Do not choose Owner\./);
    for (const line of ALL) {
      expect(line, line).not.toMatch(/certified|partner|guarantee|official|seamless|robust|elevate|unlock|delve/i);
      expect(line.includes(String.fromCharCode(0x2014)), line).toBe(false);
    }
  });

  it("does not say the owner asked for a removal, which a cancellation or a failed access check can also start", () => {
    expect(copy.MANAGER_STATUS_LINE.removing).not.toContain("asked");
  });

  it("links only to Google's own pages", () => {
    for (const url of [copy.GOOGLE_PROFILE_URL, copy.GOOGLE_ADD_MANAGER_HELP_URL]) expect(new URL(url).hostname).toMatch(/(^|\.)google\.com$/);
  });
});
