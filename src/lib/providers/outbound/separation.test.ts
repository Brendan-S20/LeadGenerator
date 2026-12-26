/**
 * INV-8 separation, as a test: the lint rule ADR-0005 promises. Transactional
 * (`providers/email/`) and outbound (`providers/outbound/`) mail are separate
 * systems; neither tree imports the other, no template crosses, and no
 * application module reaches for both.
 *
 * This file reads source text and resolves import specifiers itself. It
 * imports nothing from either tree, so it cannot be its own violation.
 */

import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const HERE = dirname(fileURLToPath(import.meta.url));
const PROVIDERS = resolve(HERE, "..");
const SRC = resolve(PROVIDERS, "../..");
const REPO = resolve(SRC, "..");
const EMAIL_DIR = join(PROVIDERS, "email");
const OUTBOUND_DIR = join(PROVIDERS, "outbound");

/**
 * The one module allowed to name both trees: the provider type aggregator,
 * which re-exports `TransactionalEmail` and `OutboundEmailProvider` side by
 * side so the composition root can hold both. Types only, no runtime import.
 */
const BOTH_TREES_ALLOWED = new Set([join(PROVIDERS, "types.ts")]);

function listSources(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name === ".next" || name.startsWith(".")) continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...listSources(path));
    else if (/\.(ts|tsx|mts|cts|js|mjs)$/.test(name)) out.push(path);
  }
  return out;
}

const IMPORT_PATTERNS = [
  /\b(?:import|export)\s[^'"`;]*?\bfrom\s*['"]([^'"]+)['"]/g,
  /\bimport\s*['"]([^'"]+)['"]/g,
  /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
  /\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
  /\bvi\.mock\s*\(\s*['"]([^'"]+)['"]/g,
];

function importSpecifiers(source: string): string[] {
  const found: string[] = [];
  for (const pattern of IMPORT_PATTERNS) {
    for (const match of source.matchAll(pattern)) if (match[1]) found.push(match[1]);
  }
  return found;
}

function resolveSpecifier(fromFile: string, spec: string): string | null {
  if (spec.startsWith("./") || spec.startsWith("../") || spec === "." || spec === "..") return resolve(dirname(fromFile), spec);
  if (spec.startsWith("@/")) return resolve(SRC, spec.slice(2));
  if (spec.startsWith("src/")) return resolve(REPO, spec);
  return null;
}

function inside(target: string, dir: string): boolean {
  return target === dir || target.startsWith(dir + sep);
}

function importsInto(file: string, source: string, dir: string): string[] {
  return importSpecifiers(source).filter((spec) => {
    const target = resolveSpecifier(file, spec);
    return target !== null && inside(target, dir);
  });
}

function crossings(files: string[], forbidden: string): string[] {
  const hits: string[] = [];
  for (const file of files) {
    for (const spec of importsInto(file, readFileSync(file, "utf8"), forbidden)) {
      hits.push(`${relative(REPO, file)} imports ${spec}`);
    }
  }
  return hits;
}

const isTest = (file: string) => /\.test\.(ts|tsx)$/.test(file);

describe("the import scanner itself", () => {
  it("catches every import form, so a pass is never vacuous", () => {
    const file = join(OUTBOUND_DIR, "probe.ts");
    // Written with a TARGET token and filled in at runtime, so this file's own
    // text never contains a crossing import for the scan below to find.
    const forms = [
      'import { x } from "../TARGET/templates";',
      'import type {\n  EmailMessage,\n} from "../TARGET";',
      'export { y } from "@/lib/providers/TARGET/fake";',
      'export * from "../TARGET/index";',
      'import "../TARGET/outbox";',
      'const m = await import("../TARGET/log");',
      'const r = require("../TARGET/errors");',
      'vi.mock("@/lib/providers/TARGET", () => ({}));',
      'import { z } from "src/lib/providers/TARGET/templates";',
    ].map((form) => form.replace("TARGET", "email"));
    for (const form of forms) expect(importsInto(file, form, EMAIL_DIR), form).toHaveLength(1);
    expect(importsInto(file, 'import { a } from "./normalize";', EMAIL_DIR)).toHaveLength(0);
    expect(importsInto(file, 'import { b } from "../TARGETish/x";'.replace("TARGET", "email"), EMAIL_DIR)).toHaveLength(0);
  });
});

describe("INV-8: providers/email and providers/outbound never import each other", () => {
  it("both trees exist and have sources to scan", () => {
    expect(listSources(EMAIL_DIR).length).toBeGreaterThan(0);
    expect(listSources(OUTBOUND_DIR).length).toBeGreaterThan(0);
  });

  it("no file in providers/outbound imports providers/email", () => {
    expect(crossings(listSources(OUTBOUND_DIR), EMAIL_DIR)).toEqual([]);
  });

  it("no file in providers/email imports providers/outbound", () => {
    expect(crossings(listSources(EMAIL_DIR), OUTBOUND_DIR)).toEqual([]);
  });

  it("no application module outside the two trees imports both", () => {
    const roots = [SRC, join(REPO, "scripts")];
    const offenders: string[] = [];
    for (const root of roots) {
      for (const file of listSources(root)) {
        if (isTest(file) || inside(file, EMAIL_DIR) || inside(file, OUTBOUND_DIR) || BOTH_TREES_ALLOWED.has(file)) continue;
        const source = readFileSync(file, "utf8");
        if (importsInto(file, source, EMAIL_DIR).length > 0 && importsInto(file, source, OUTBOUND_DIR).length > 0) {
          offenders.push(relative(REPO, file));
        }
      }
    }
    expect(offenders).toEqual([]);
  });
});

describe("INV-8: no template crosses", () => {
  const nonTest = (dir: string) => listSources(dir).filter((f) => !isTest(f));
  const namesIn = (file: string, pattern: RegExp) =>
    [...readFileSync(file, "utf8").matchAll(pattern)].map((m) => m[1]).filter((n): n is string => Boolean(n));

  const transactional = namesIn(join(EMAIL_DIR, "templates.ts"), /template:\s*"([a-z_]+)"/g);
  const outbound = namesIn(join(OUTBOUND_DIR, "templates.ts"), /template:\s*"([a-z_]+)"/g);

  it("reads both template unions (a pattern drift fails here, not silently)", () => {
    expect(transactional).toContain("magic_link");
    // The internal ops alert (INV-8 amendment 2026-09-27c, O3) is covered by both scans below.
    expect(transactional).toContain("ops_alert");
    // INV-8 amendment 2026-09-28: INV-29 P3's customer notice, covered both ways below.
    expect(transactional).toContain("stock_photo_removed");
    // LF3 (docs/03 ruling 2026-10-01, sprint ll1, Part 2): the owner's quote request email, covered both ways below.
    expect(transactional).toContain("lead_received");
    expect(outbound).toContain("preview_invite");
  });

  it("the transactional union is exactly the INV-8 names, one of them internal", () => {
    expect([...new Set(transactional)].sort()).toEqual([
      // Issue #64: the owner's profile change notice. INV-8 amendment 2026-12-15 (docs/03):
      // every send refuses with notice_unapproved while GBP_CHANGE_NOTICE_APPROVED is false.
      "gbp_profile_changed",
      "lead_received",
      "magic_link",
      "ops_alert",
      "photo_link",
      "photos_up",
      // Issue #56: the preview link a /start requester asked for, sent on an operator's click. Pending this office's F1 ruling.
      "preview_link",
      // Issue #70: the Command owner's quarterly call and refresh emails, covered both ways below.
      "quarterly_call",
      "quarterly_refresh",
      "receipt",
      // Issue #69: the owner's digest of new review reply drafts. INV-8 amendment 2026-12-23 (docs/03):
      // every send refuses with notice_unapproved while REVIEW_REPLY_DIGEST_APPROVED is false.
      "review_reply_drafts",
      // Issue #69: the owner's "we posted your reply" notice (INV-2). INV-8 amendment 2026-12-23 (docs/03):
      // every send refuses with notice_unapproved while REVIEW_REPLY_POSTED_NOTICE_APPROVED is false.
      "review_reply_posted",
      // Issue #69: the owner's "we couldn't confirm your Google reply posted" notice. INV-8 amendment 2026-12-25 (docs/03):
      // every send refuses with notice_unapproved while REVIEW_REPLY_UNCONFIRMED_NOTICE_APPROVED is false.
      "review_reply_unconfirmed",
      // Issue #177: the owner's paid-order email. Pending this office's INV-8 amendment:
      // every send refuses with notice_unapproved while SHOP_ORDER_EMAIL_APPROVED is false.
      "shop_order_paid",
      "site_rebuilt",
      // The automatic answer to a stored /start request, fixed words (Brendan, 2026-12-26).
      "start_received",
      "stock_photo_removed",
      "subscription_canceled",
      "subscription_canceled_by_operator",
      "subscription_paused_by_operator",
    ]);
  });

  it("preview_link both ways: not an outbound name, and never a literal in providers/outbound (the cold preview is preview_invite)", () => {
    expect(outbound).not.toContain("preview_link");
    const hits = nonTest(OUTBOUND_DIR).filter((file) => readFileSync(file, "utf8").includes("preview_link"));
    expect(hits.map((f) => relative(REPO, f))).toEqual([]);
  });

  it("shop_order_paid both ways: not an outbound name, and never a literal in providers/outbound", () => {
    expect(outbound).not.toContain("shop_order_paid");
    const hits = nonTest(OUTBOUND_DIR).filter((file) => readFileSync(file, "utf8").includes("shop_order_paid"));
    expect(hits.map((f) => relative(REPO, f))).toEqual([]);
  });

  it("review_reply_drafts both ways: not an outbound name, and never a literal in providers/outbound", () => {
    expect(outbound).not.toContain("review_reply_drafts");
    const hits = nonTest(OUTBOUND_DIR).filter((file) => readFileSync(file, "utf8").includes("review_reply_drafts"));
    expect(hits.map((f) => relative(REPO, f))).toEqual([]);
  });

  it("review_reply_posted both ways: not an outbound name, and never a literal in providers/outbound", () => {
    expect(outbound).not.toContain("review_reply_posted");
    const hits = nonTest(OUTBOUND_DIR).filter((file) => readFileSync(file, "utf8").includes("review_reply_posted"));
    expect(hits.map((f) => relative(REPO, f))).toEqual([]);
  });

  it("review_reply_unconfirmed both ways: not an outbound name, and never a literal in providers/outbound", () => {
    expect(outbound).not.toContain("review_reply_unconfirmed");
    const hits = nonTest(OUTBOUND_DIR).filter((file) => readFileSync(file, "utf8").includes("review_reply_unconfirmed"));
    expect(hits.map((f) => relative(REPO, f))).toEqual([]);
  });

  it("stock_photo_removed both ways: not an outbound name, and never a literal in providers/outbound", () => {
    expect(outbound).not.toContain("stock_photo_removed");
    const hits = nonTest(OUTBOUND_DIR).filter((file) => readFileSync(file, "utf8").includes("stock_photo_removed"));
    expect(hits.map((f) => relative(REPO, f))).toEqual([]);
  });

  it("lead_received both ways: not an outbound name, never a literal in providers/outbound, and its module imports nothing outbound", () => {
    expect(outbound).not.toContain("lead_received");
    const hits = nonTest(OUTBOUND_DIR).filter((file) => readFileSync(file, "utf8").includes("lead_received"));
    expect(hits.map((f) => relative(REPO, f))).toEqual([]);
    const composer = readFileSync(join(EMAIL_DIR, "lead-received.ts"), "utf8");
    expect(composer).not.toMatch(/from\s+["'][^"']*outbound/);
    expect(composer).toContain("sender: TransactionalEmail");
  });

  for (const name of ["quarterly_call", "quarterly_refresh"]) {
    it(`${name} both ways: not an outbound name, and never a literal in providers/outbound (issue #70)`, () => {
      expect(outbound).not.toContain(name);
      const hits = nonTest(OUTBOUND_DIR).filter((file) => readFileSync(file, "utf8").includes(name));
      expect(hits.map((f) => relative(REPO, f))).toEqual([]);
    });
  }

  it("the two unions share no name", () => {
    expect(transactional.filter((n) => outbound.includes(n))).toEqual([]);
  });

  it("no outbound template name appears as a literal anywhere in providers/email", () => {
    const hits = nonTest(EMAIL_DIR).flatMap((file) =>
      outbound.filter((n) => readFileSync(file, "utf8").includes(`"${n}"`)).map((n) => `${relative(REPO, file)}: ${n}`),
    );
    expect(hits).toEqual([]);
  });

  it("no transactional template name appears as a literal anywhere in providers/outbound", () => {
    const hits = nonTest(OUTBOUND_DIR).flatMap((file) =>
      transactional.filter((n) => readFileSync(file, "utf8").includes(`"${n}"`)).map((n) => `${relative(REPO, file)}: ${n}`),
    );
    expect(hits).toEqual([]);
  });
});
