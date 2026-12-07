import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createProspectFromIntake, type IntakeProspectDeps } from "@/app/_lib/ops/intake-prospect";
import { filesIntakeReader } from "@/app/_lib/ops/intake";
import { IntakeList } from "@/app/control/ops/intake/intake-list";
import { StartFormView } from "@/app/control/start/start-form-view";
import { START_HELP, START_LABELS } from "@/app/control/start/copy";
import {
  INTAKE_MAX,
  INTAKE_TRADES,
  OTHER_DESCRIPTION_ERROR,
  OTHER_DESCRIPTION_PLAIN_ERROR,
  OTHER_REVIEW_LABEL,
  OTHER_TRADE,
  otherDescription,
  packForTrade,
  parseIntakeForm,
  tradeLabel,
} from "./schema";
import { filesIntakeStore, type TradeIntakeWriter } from "./store";
import { submitIntake } from "./submit";

/**
 * Issue #240 (ADR-0032 decision 1, amended): /start takes any local business
 * through one "Other business" choice and a required description. Such a
 * request is stored in the existing fields (no migration), lands in ops
 * marked for manual review, and never starts a build, a generation job, a
 * publish or a checkout. All data here is made up.
 */

const OTHER: Record<string, string> = {
  businessName: "TEST Paws and Suds",
  trade: "other",
  tradeDescription: "  Dog grooming\n and   boarding  ",
  website: "",
  ownerName: "TEST Owner",
  email: "owner@example.com",
  phone: "(555) 555-0100",
  city: "Testville",
  state: "OH",
  towns: "",
  services: "Grooming\nBoarding",
  hours: "",
  license: "",
  notes: "",
  consent: "on",
};

function form(values: Record<string, string | undefined>): FormData {
  const fd = new FormData();
  for (const [k, v] of Object.entries(values)) if (v !== undefined) fd.set(k, v);
  return fd;
}

const dirs: string[] = [];
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "intake-other-"));
  dirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const allow = async () => ({ ok: true as const });

describe("issue #240: the /start form offers Other business", () => {
  it("the select keeps the ten trades, in order and unchanged, then one Other choice last", () => {
    const html = renderToStaticMarkup(createElement(StartFormView, { state: { status: "idle" }, action: "/start", links: { terms: true, privacy: true } }));
    const options = [...html.matchAll(/<option value="([^"]*)"[^>]*>([^<]*)<\/option>/g)].map((m) => [m[1], m[2]]);
    const tradeOptions = options.slice(1, 1 + INTAKE_TRADES.length + 1);
    expect(tradeOptions).toEqual([...INTAKE_TRADES.map((t) => [t.id, t.label]), ["other", "Other business, tell us what you do"]]);
    expect(INTAKE_TRADES.map((t) => t.id)).toEqual(["plumbing", "drains", "hvac", "locksmith", "roofing", "siding", "windows", "remodeling", "auto_repair", "marine"]);
    expect(OTHER_TRADE.label).toBe("Other business, tell us what you do");
    expect(START_LABELS.tradeDescription).toBe("What does your business do?");
    // No build promise to an Other request: a person decides and replies by email.
    expect(START_HELP.tradeDescription).toBe("Required if you picked Other business. For example: Dog grooming. A person reads it and tells you by email if we can build your site.");
    expect(html).toContain(`<label for="st-tradeDescription">What does your business do?</label>`);
    const input = html.match(/<input id="st-tradeDescription"[^>]*>/)?.[0] ?? "";
    for (const attr of ['type="text"', 'maxLength="200"', 'name="tradeDescription"']) expect(input).toContain(attr);
    // Not required in markup: only an Other request needs it, and the schema says so beside the field.
    expect(input).not.toContain("required");
  });

  it("a valid Other request stores the description, trimmed and on one line, in the existing trade field", () => {
    const parsed = parseIntakeForm(form(OTHER));
    expect(parsed.kind).toBe("valid");
    if (parsed.kind !== "valid") return;
    expect(parsed.data.trade).toBe("other: Dog grooming and boarding");
    expect(otherDescription(parsed.data.trade)).toBe("Dog grooming and boarding");
    // No pack, so no hours, emergency or license rule applies.
    expect(packForTrade(parsed.data.trade)).toBeNull();
    expect(parsed.data.hours).toBeNull();
    expect(parsed.data.emergency).toBeNull();
    // The record has exactly the fields a trade request has: nothing new to store, no migration.
    const trade = parseIntakeForm(form({ ...OTHER, trade: "roofing", tradeDescription: "" }));
    expect(trade.kind).toBe("valid");
    if (trade.kind === "valid") expect(Object.keys(parsed.data).sort()).toEqual(Object.keys(trade.data).sort());
  });

  it("an empty or whitespace-only description is refused with a clear message beside the field", () => {
    for (const blank of [undefined, "", "   ", "\n\t "]) {
      const parsed = parseIntakeForm(form({ ...OTHER, tradeDescription: blank }));
      expect(parsed.kind, JSON.stringify(blank)).toBe("invalid");
      if (parsed.kind !== "invalid") continue;
      expect(parsed.errors.tradeDescription).toBe(OTHER_DESCRIPTION_ERROR);
      expect(OTHER_DESCRIPTION_ERROR).toBe("Tell us what your business does.");
      const html = renderToStaticMarkup(
        createElement(StartFormView, { state: { status: "invalid", errors: parsed.errors, values: parsed.values }, action: "/start", links: { terms: true, privacy: true } }),
      );
      expect(html).toContain(`<p class="np-error st-error" id="st-tradeDescription-error">${OTHER_DESCRIPTION_ERROR}</p>`);
      const input = html.match(/<input id="st-tradeDescription"[^>]*>/)?.[0] ?? "";
      expect(input).toContain('aria-invalid="true"');
      expect(input).toContain('aria-describedby="st-tradeDescription-help st-tradeDescription-error"');
      // The summary links to the field, and Other stays selected.
      expect(html).toContain(`<a href="#st-tradeDescription">${OTHER_DESCRIPTION_ERROR}</a>`);
      expect(html).toContain(`<option value="other" selected="">`);
    }
  });

  it("a description over the limit, or with markup, is refused; a trade request ignores the field", () => {
    const long = parseIntakeForm(form({ ...OTHER, tradeDescription: "x".repeat(INTAKE_MAX.tradeDescription + 1) }));
    expect(long.kind === "invalid" && long.errors.tradeDescription).toBe("Keep it under 200 characters.");
    const exact = parseIntakeForm(form({ ...OTHER, tradeDescription: "x".repeat(INTAKE_MAX.tradeDescription) }));
    expect(exact.kind).toBe("valid");
    const tags = parseIntakeForm(form({ ...OTHER, tradeDescription: "<b>Dog grooming</b>" }));
    expect(tags.kind === "invalid" && tags.errors.tradeDescription).toBe(OTHER_DESCRIPTION_PLAIN_ERROR);
    const plumbing = parseIntakeForm(form({ ...OTHER, trade: "plumbing", hours: "Mon to Fri 8 to 5", emergency: "no", tradeDescription: "" }));
    expect(plumbing.kind === "valid" && plumbing.data.trade).toBe("plumbing");
  });

  it("the ten trades still require what their packs require", () => {
    const plumbing = parseIntakeForm(form({ ...OTHER, trade: "plumbing" }));
    expect(plumbing.kind === "invalid" && Object.keys(plumbing.errors).sort()).toEqual(["emergency", "hours"]);
    const roofing = parseIntakeForm(form({ ...OTHER, trade: "roofing", state: "MI" }));
    expect(roofing.kind === "invalid" && Object.keys(roofing.errors)).toEqual(["license", "street"]);
    const bogus = parseIntakeForm(form({ ...OTHER, trade: "dentistry" }));
    expect(bogus.kind === "invalid" && bogus.errors.trade).toBe("Pick your type of business.");
  });
});

describe("issue #240: an Other request is stored and shows in ops for manual review", () => {
  it("round trips through the files store and lists in /ops/requests marked 'Other business: manual review'", async () => {
    const dir = tempDir();
    const notify = vi.fn(async () => undefined);
    const result = await submitIntake(form(OTHER), { store: filesIntakeStore(() => dir), throttle: allow, client: "test", notify, now: new Date("2026-11-16T18:00:00.000Z") });
    expect(result).toEqual({ status: "sent" });
    const files = readdirSync(dir);
    expect(files).toHaveLength(1);
    expect(JSON.parse(readFileSync(join(dir, files[0] as string), "utf8")).trade).toBe("other: Dog grooming and boarding");

    const rows = await filesIntakeReader(() => dir).listForOps();
    expect(rows).toHaveLength(1);
    const row = rows[0]!;
    expect(row.error).toBeNull();
    expect(row.trade).toBe("other: Dog grooming and boarding");
    expect(tradeLabel(row.trade)).toBe(`${OTHER_REVIEW_LABEL} (Dog grooming and boarding)`);

    // Even for a write-capable operator, an Other request offers no "Create prospect".
    const html = renderToStaticMarkup(createElement(IntakeList, { rows, write: { csrf: "test-csrf" } }));
    expect(OTHER_REVIEW_LABEL).toBe("Other business: manual review");
    expect(html).toContain(`<p class="ix-review">Other business: manual review</p>`);
    expect(html).toContain("<dt>What the business does</dt><dd>Dog grooming and boarding</dd>");
    expect(html).toContain("no pack");
    expect(html).not.toContain("create_prospect");
    expect(html).not.toContain("Create prospect");
  });

  it("a trade request still lists with its pack and its Create prospect control", async () => {
    const dir = tempDir();
    await submitIntake(form({ ...OTHER, trade: "roofing", state: "OH" }), { store: filesIntakeStore(() => dir), throttle: allow, client: "test" });
    const rows = await filesIntakeReader(() => dir).listForOps();
    const html = renderToStaticMarkup(createElement(IntakeList, { rows, write: { csrf: "test-csrf" } }));
    expect(html).toContain("trades_replacement");
    expect(html).toContain("Create prospect");
    expect(html).not.toContain(OTHER_REVIEW_LABEL);
  });

  it("a stored trade that is neither a form trade nor a described Other request lists as unreadable", async () => {
    const dir = tempDir();
    await submitIntake(form(OTHER), { store: filesIntakeStore(() => dir), throttle: allow, client: "test" });
    const name = readdirSync(dir)[0] as string;
    for (const trade of ["other", "other: ", "other:   ", "dentistry"]) {
      const record = JSON.parse(readFileSync(join(dir, name), "utf8"));
      const bad = join(dir, name);
      const { writeFileSync } = await import("node:fs");
      writeFileSync(bad, JSON.stringify({ ...record, trade }));
      const [row] = await filesIntakeReader(() => dir).listForOps();
      expect(row?.error, trade).not.toBeNull();
    }
  });
});

describe("issue #240: an Other request never triggers a build, a generation job, a publish or a checkout", () => {
  it("submitting writes the one request and calls only the store and the ops notice", async () => {
    const insert = vi.fn<TradeIntakeWriter["insert"]>(async () => ({ id: "x" }));
    const notify = vi.fn(async () => undefined);
    const throttle = vi.fn(allow);
    expect(await submitIntake(form(OTHER), { store: { insert }, throttle, client: "test", notify })).toEqual({ status: "sent" });
    expect(insert).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledTimes(1);
    expect(insert.mock.calls[0]![0].trade).toBe("other: Dog grooming and boarding");
  });

  it("'Create prospect' refuses it with no_pack and writes nothing: no prospect, no tenant, no pack", async () => {
    const dir = tempDir();
    await submitIntake(form(OTHER), { store: filesIntakeStore(() => dir), throttle: allow, client: "test" });
    const [row] = await filesIntakeReader(() => dir).listForOps();
    const deps: IntakeProspectDeps = {
      reader: filesIntakeReader(() => dir),
      load: vi.fn(async () => null),
      save: vi.fn(async () => undefined),
      vertical: vi.fn(async () => null),
      setVertical: vi.fn(async () => undefined),
      newId: () => "00000000-0000-4000-8000-000000000000",
    };
    expect(await createProspectFromIntake(row!.id, deps)).toEqual({ kind: "refused", reason: "no_pack" });
    expect(deps.load).not.toHaveBeenCalled();
    expect(deps.save).not.toHaveBeenCalled();
    expect(deps.setVertical).not.toHaveBeenCalled();
  });

  it("nothing on the /start path or the ops request list imports billing, checkout, generation, the pipeline or publishing", () => {
    const files = [
      "src/app/_lib/intake/schema.ts",
      "src/app/_lib/intake/submit.ts",
      "src/app/_lib/intake/store.ts",
      "src/app/control/start/actions.ts",
      "src/app/control/start/page.tsx",
      "src/app/control/start/start-form.tsx",
      "src/app/control/start/start-form-view.tsx",
      "src/app/_lib/ops/intake.ts",
      "src/app/_lib/ops/intake-alert.ts",
      "src/app/control/ops/intake/intake-list.tsx",
      "src/app/control/ops/requests/page.tsx",
    ];
    for (const file of files) {
      const source = readFileSync(join(process.cwd(), file), "utf8");
      const imports = [...source.matchAll(/from\s+["']([^"']+)["']|import\(\s*["']([^"']+)["']\s*\)/g)].map((m) => m[1] ?? m[2] ?? "");
      for (const spec of imports) {
        expect(spec, `${file} imports ${spec}`).not.toMatch(/billing|checkout|stripe|generation|pipeline|publish|handoff|providers\/models/i);
      }
    }
  });
});
