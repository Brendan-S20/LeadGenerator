import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { GBP_ENABLED } from "@/app/_lib/gbp/flag";
import { REVIEW_REPLY_DIGEST_APPROVED } from "@/lib/providers/email/review-reply-drafts";
import { REVIEW_REPLIES_LIVE } from "./flag";
import { REPLY_CONSENT_STATUS } from "./copy";

/**
 * Issue #69, dark: every switch is off in code, and no production caller can
 * turn one on for itself. Each entry point takes `enabled`, `publishEnabled`,
 * `allowDraftCopy` or a `gbp` poster only so a test can drive it; this scans
 * every non-test source file outside `src/app/_lib/review-replies/` for a
 * caller that passes one.
 */

const ROOT = process.cwd();
const SRC = join(ROOT, "src");
const ENTRY_POINTS = /\b(draftNewReplies|ownerReplyView|editReply|approveReply|skipReply|turnOnReplies|turnOffReplies|postApprovedReplies|opsReplyView|sendReplyDigest)\b/;
const OVERRIDES = /\b(enabled|publishEnabled|allowDraftCopy|gbp)\s*:/;

function files(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      if (name === "node_modules" || name === "__fixtures__") continue;
      files(path, out);
    } else if (/\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name)) {
      out.push(path);
    }
  }
  return out;
}

describe("review replies stay dark", () => {
  it("every switch is off in code", () => {
    expect(REVIEW_REPLIES_LIVE).toBe(false);
    expect(GBP_ENABLED).toBe(false);
    expect(REVIEW_REPLY_DIGEST_APPROVED).toBe(false);
    expect(REPLY_CONSENT_STATUS).toBe("draft_pending_compliance");
  });

  it("no production caller passes an override", () => {
    const offenders: string[] = [];
    for (const file of files(SRC)) {
      const rel = relative(SRC, file).split("\\").join("/");
      if (rel.startsWith("app/_lib/review-replies/")) continue;
      const text = readFileSync(file, "utf8");
      if (ENTRY_POINTS.test(text) && OVERRIDES.test(text)) offenders.push(rel);
    }
    expect(offenders).toEqual([]);
  });

  it("inside the feature, overrides only fall back to the flags", () => {
    const dir = join(SRC, "app/_lib/review-replies");
    for (const name of ["drafts.ts", "owner.ts", "post.ts", "ops.ts", "email.ts", "post-batch.ts"]) {
      const text = readFileSync(join(dir, name), "utf8");
      for (const m of text.matchAll(/\?\? ?\(?([A-Z_]+(?: && [A-Z_]+)?)\)?/g)) {
        if (/LIVE|ENABLED/.test(m[1]!)) expect(m[1], name).toMatch(/^(REVIEW_REPLIES_LIVE|GBP_ENABLED && REVIEW_REPLIES_LIVE)$/);
      }
    }
  });

  it("no env file sets the new flag", () => {
    for (const name of readdirSync(ROOT).filter((f) => f.startsWith(".env"))) {
      expect(readFileSync(join(ROOT, name), "utf8"), name).not.toMatch(/REVIEW_REPLIES_LIVE|REVIEW_REPLY_DIGEST_APPROVED/);
    }
  });
});
