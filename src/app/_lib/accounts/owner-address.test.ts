import { createElement } from "react";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setProviders } from "@/lib/providers";
import { fakeModelProvider } from "@/lib/providers/models/fake";
import { BusinessFacts } from "@/lib/schemas/site";
import { parseFixtureProof } from "@/lib/pipeline/fixture-proof";
import { runQaGate } from "@/lib/pipeline/qa";
import { PACK_IDS, type PackId } from "@/lib/industry/packs";
import { STATE_LICENSE_RULES } from "@/lib/industry/state-rules";
import { buildCandidate } from "@/app/_lib/sites/candidate";
import { loadProspect, saveProspect, type ProspectRecord, type StoreRoots } from "@/app/_lib/sites/store";
import { filesOwnerEnteredStore, guardedOwnerEnteredStore, type OwnerEnteredStore } from "@/app/_lib/sites/owner-entered-facts";
import { factValueDigest } from "@/app/_lib/sites/attestations";
import { FactsStep } from "@/app/control/account/facts-step";
import {
  OWNER_ADDRESS_ATTEST_LINE,
  OWNER_ADDRESS_ERROR_LINES,
  OWNER_ADDRESS_HEADING,
  OWNER_ADDRESS_SAVED_LINE,
  ownerAddressWhyLine,
} from "./owner-address-copy";
import { checkOwnerStreet, isPoBox, ownerAddressView, saveOwnerAddress, streetRuleFor, type OwnerAddressDeps, type OwnerAddressView } from "./owner-address";

/**
 * Issue #227, the owner address step (spec comment 6920721437). Files
 * backend in a temp directory; the regenerate is the real candidate build
 * over the vandenberg fixture replay (no model spend, no network).
 */

const VANDENBERG = join(process.cwd(), "src/lib/pipeline/__fixtures__/vandenberg-roofing");
const fixtureFacts = () => BusinessFacts.parse(JSON.parse(readFileSync(join(VANDENBERG, "facts.json"), "utf8")) as unknown);
const proof = () => parseFixtureProof(readFileSync(join(VANDENBERG, "proof.json"), "utf8"), join(VANDENBERG, "proof.json"));
/** The fixture's own street: the replayed copy was written beside it. A fixture tenant only, never a real one. */
const FIXTURE_STREET = fixtureFacts().street!;

const SLUG = "owner-address-roofing";
const ACCOUNT = "acct_owner_227";

let dir: string;
let roots: StoreRoots;
let ledger: OwnerEnteredStore;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "nl-owner-address-"));
  roots = { prospectsRoot: join(dir, "prospects"), sitesRoot: join(dir, "sites") };
  ledger = guardedOwnerEnteredStore(filesOwnerEnteredStore(join(dir, "facts")));
  setProviders({
    models: fakeModelProvider(VANDENBERG),
    places: null as never,
    gbp: null as never,
    domains: null as never,
    email: null as never,
    outbound: null as never,
  });
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

function deps(pack: PackId | null = "trades_replacement"): OwnerAddressDeps {
  return {
    loadProspect: (s) => loadProspect(s, roots),
    saveProspect: (r) => saveProspect(r, roots),
    loadPack: async () => pack,
    store: ledger,
    now: () => new Date("2026-11-16T16:00:00.000Z"),
  };
}

/** The fixture with the street removed: a Michigan roofer whose public record had none. */
async function seedNoStreet(over: Partial<BusinessFacts> = {}): Promise<ProspectRecord> {
  const { street: _street, ...rest } = fixtureFacts();
  const record: ProspectRecord = { slug: SLUG, facts: BusinessFacts.parse({ ...rest, ...over }), proof: proof(), vertical: "trades_replacement" };
  await saveProspect(record, roots);
  return record;
}

const noop = async () => {};
const step = (view: OwnerAddressView, notice?: string) =>
  renderToStaticMarkup(
    createElement(FactsStep, { gate: null, confirmAction: noop, reportAction: noop, address: { view, action: noop, notice } }),
  );
const esc = (text: string) => text.replace(/&/g, "&amp;").replace(/'/g, "&#x27;").replace(/"/g, "&quot;");

async function regenerate(record: ProspectRecord) {
  return buildCandidate({ slug: SLUG, record, stockPort: null, channel: "fixture-replay", startedAt: new Date() });
}

const count = (haystack: string, needle: string) => haystack.split(needle).length - 1;

describe("done when 1: an MI trades_replacement tenant with no street gets the step, and publish is blocked", () => {
  it("shows the step with one why line and one street field, city, state and ZIP prefilled from the record", async () => {
    const record = await seedNoStreet();
    const view = ownerAddressView(record.facts, "trades_replacement");
    expect(view).toEqual({
      kind: "needed",
      stateName: "Michigan",
      citation: "R 338.1532(1)",
      city: record.facts.city,
      region: "MI",
      postalCode: record.facts.postalCode,
    });
    const html = step(view);
    expect(html).toContain(OWNER_ADDRESS_HEADING);
    expect(html).toContain(esc(ownerAddressWhyLine("Michigan", "R 338.1532(1)")));
    expect(count(html, "<input")).toBe(1);
    expect(html).toContain('name="street"');
    expect(html).not.toContain('name="city"');
    expect(html).not.toContain('name="postalCode"');
    expect(html).toContain(`${record.facts.city}, MI ${record.facts.postalCode}`);
    expect(html).toContain(esc(OWNER_ADDRESS_ATTEST_LINE));
  });

  it("adds the city and ZIP inputs only when the record has none", async () => {
    const record = await seedNoStreet({ city: undefined, postalCode: undefined });
    const html = step(ownerAddressView(record.facts, "trades_replacement"));
    expect(html).toContain('name="city"');
    expect(html).toContain('name="postalCode"');
  });

  it("the regenerate refuses and publish is blocked on INV-11 mi-builder-address, with the owner pointed to /account", async () => {
    const record = await seedNoStreet();
    const built = await regenerate(record);
    expect(built.status).toBe("qa_failed");
    if (built.status !== "qa_failed") return;
    const address = built.qa.findings.find((f) => f.rule === "INV-11 mi-builder-address");
    expect(address?.severity).toBe("blocker");
    expect(address?.detail).toContain("account page");
    expect(address?.detail).toContain("R 338.1532(1)");
    expect(address?.detail).not.toMatch(/expressly insufficient/);
  });
});

describe("done when 2: a valid save, then a regenerate passes INV-11 and the address renders once", () => {
  it("saves the street as an owner-typed fact with its audit row, and the step turns into the confirmation line", async () => {
    await seedNoStreet();
    expect(await saveOwnerAddress(SLUG, { street: `  ${FIXTURE_STREET}  `, accountId: ACCOUNT }, deps())).toEqual({ ok: true });

    const saved = (await loadProspect(SLUG, roots))!;
    expect(saved.facts.street).toBe(FIXTURE_STREET);
    expect(saved.vertical).toBe("trades_replacement");
    const rows = await ledger.listBySlug(SLUG);
    expect(rows).toEqual([
      expect.objectContaining({
        field: "street",
        provenance: "typed",
        suggestionShown: false,
        suggestionMatch: "no_suggestion_shown",
        confirmedValueSha256: factValueDigest(FIXTURE_STREET),
        attestationWording: OWNER_ADDRESS_ATTEST_LINE,
        actor: ACCOUNT,
        createdAt: "2026-11-16T16:00:00.000Z",
      }),
    ]);
    // The value itself is never on the audit row.
    expect(JSON.stringify(rows)).not.toContain(FIXTURE_STREET);

    const view = ownerAddressView(saved.facts, "trades_replacement");
    expect(view).toEqual({ kind: "saved", street: FIXTURE_STREET });
    expect(step(view, "saved")).toContain(esc(OWNER_ADDRESS_SAVED_LINE));
    expect(step(view, "saved")).not.toContain("<input");
    // Without the notice the saved step draws nothing at all.
    expect(step(view)).toBe("");

    // A second save never overwrites a street on record.
    expect(await saveOwnerAddress(SLUG, { street: "1 Other St", accountId: ACCOUNT }, deps())).toEqual({ ok: false, error: "not_needed" });
    expect((await loadProspect(SLUG, roots))!.facts.street).toBe(FIXTURE_STREET);
  });

  it("the regenerate passes INV-11 on preview and publish, and the street renders exactly once in the footer or contact block", async () => {
    await seedNoStreet();
    await saveOwnerAddress(SLUG, { street: FIXTURE_STREET, accountId: ACCOUNT }, deps());
    const record = (await loadProspect(SLUG, roots))!;
    const built = await regenerate(record);
    expect(built.status).toBe("built");
    if (built.status !== "built") return;
    const qa = built.site.generation.qa;
    expect(qa.findings.filter((f) => f.rule.startsWith("INV-11"))).toEqual([]);

    // The publish surface: the blocker list no longer mentions the address.
    const publish = runQaGate(built.site.inputs.pages, record.facts, "trades_replacement", undefined, "publish");
    expect(publish.findings.filter((f) => f.severity === "blocker").map((f) => f.rule)).not.toContain("INV-11 mi-builder-address");

    for (const [path, html] of Object.entries(built.site.pages)) {
      const footer = html.slice(html.indexOf("<footer>"), html.indexOf("</footer>"));
      expect(count(footer, FIXTURE_STREET), `${path} footer`).toBe(1);
      // The licensed name and license number sit in the same footer.
      expect(footer).toContain(record.facts.legalName);
      expect(footer).toContain(record.facts.licenses[0]!.number!);
      const contact = html.match(/<address>[\s\S]*?<\/address>/g) ?? [];
      expect(contact.length, `${path} contact blocks`).toBeLessThanOrEqual(1);
      for (const block of contact) expect(count(block, FIXTURE_STREET)).toBe(1);
      expect(html).not.toMatch(/google\.com\/maps|<iframe/i);
    }
  });

  it("writes a missing city and ZIP the owner typed, one audit row each", async () => {
    await seedNoStreet({ city: undefined, postalCode: undefined });
    const result = await saveOwnerAddress(SLUG, { street: FIXTURE_STREET, city: "Grosse Pointe Woods", postalCode: "48236", accountId: ACCOUNT }, deps());
    expect(result).toEqual({ ok: true });
    const facts = (await loadProspect(SLUG, roots))!.facts;
    expect([facts.street, facts.city, facts.postalCode]).toEqual([FIXTURE_STREET, "Grosse Pointe Woods", "48236"]);
    expect((await ledger.listBySlug(SLUG)).map((r) => r.field)).toEqual(["street", "city", "postalCode"]);
  });
});

describe("done when 3: a PO box is refused, and no other tenant sees the step", () => {
  it.each(["PO Box 412", "P.O. Box 412", "p o box 9", "POB 12", "Post Office Box 77", "Box 12", "PMB 4, 100 Main St", "P.O. Drawer 5", "General Delivery"])(
    "refuses %s inline, writing nothing",
    async (street) => {
      await seedNoStreet();
      expect(await saveOwnerAddress(SLUG, { street, accountId: ACCOUNT }, deps())).toEqual({ ok: false, error: "street_po_box" });
      expect((await loadProspect(SLUG, roots))!.facts.street).toBeUndefined();
      expect(await ledger.listBySlug(SLUG)).toEqual([]);
    },
  );

  it("shows the PO box message inline under the field", async () => {
    const record = await seedNoStreet();
    const html = step(ownerAddressView(record.facts, "trades_replacement"), "street_po_box");
    expect(html).toContain(esc(OWNER_ADDRESS_ERROR_LINES.street_po_box));
    expect(html).toContain('aria-invalid="true"');
    expect(html).toContain('id="owner-street-error"');
  });

  it.each(["", "   ", "\t\n"])("refuses an empty or whitespace street (%j)", async (street) => {
    await seedNoStreet();
    expect(await saveOwnerAddress(SLUG, { street, accountId: ACCOUNT }, deps())).toEqual({ ok: false, error: "street_empty" });
    expect(await ledger.listBySlug(SLUG)).toEqual([]);
  });

  it("refuses a phone number alone and a missing ZIP", async () => {
    await seedNoStreet({ postalCode: undefined });
    expect(await saveOwnerAddress(SLUG, { street: "(313) 555-0142", postalCode: "48236", accountId: ACCOUNT }, deps())).toEqual({ ok: false, error: "street_invalid" });
    expect(await saveOwnerAddress(SLUG, { street: FIXTURE_STREET, postalCode: "4823", accountId: ACCOUNT }, deps())).toEqual({ ok: false, error: "zip_invalid" });
    expect(await ledger.listBySlug(SLUG)).toEqual([]);
  });

  it("lets a street that only contains the letters through", () => {
    for (const street of ["120 Box Elder Rd", "88 Pobst Ave", "12 Postal Way", "4500 Boxwood Ct"]) {
      expect(isPoBox(street), street).toBe(false);
      expect(checkOwnerStreet(street), street).toEqual({ ok: true, street });
    }
  });

  it("lets a street named after the post office through, but not a box at the post office", () => {
    for (const street of ["12 Post Office Road", "1450 Post Office Rd.", "200 Post Office St, Suite 4", "7 Post Office Square", "5 Old Post Office Rd"]) {
      expect(checkOwnerStreet(street), street).toEqual({ ok: true, street });
    }
    for (const street of ["Post Office", "Post Office 12", "Post Office Box 12", "Post Office Drawer 9", "12 Post Office Rd, PO Box 4", "12 Post Office Rd, Post Office Box 4"]) {
      expect(checkOwnerStreet(street), street).toEqual({ ok: false, error: "street_po_box" });
    }
  });

  it("knows the less common street words after \"Post Office\", and still refuses a box, a lone post office or a place (issue #934)", () => {
    for (const street of [
      "12 Post Office Parkway",
      "12 Post Office Pkwy",
      "12 Post Office Pkwy. Suite 4",
      "12 Post Office Creek Rd",
      "12 Post Office Cross Road",
      "12 Post Office Park",
      "12 post office path",
      "12 Post Office Run, Unit 3",
      "12 Post Office Walk #3",
      "12 Post Office Ridge",
      "12 Post Office Rdg.",
      "12 Post Office Point Ste 200",
      "12 Post Office Pt",
      "12 Post Office Bend",
    ]) {
      expect(checkOwnerStreet(street), street).toEqual({ ok: true, street });
    }
    for (const street of [
      "Post Office Box 12",
      "Post Office Drawer 9",
      "Post Office Drawer Park",
      "Post Office Box Parkway",
      "PostOffice Box 12",
      "12 Post Office Pkwy, PO Box 4",
      "12 Post Office Park, Box 4",
      "12 Post Office Point, Post Office Drawer 4",
      "Post Office Park 12",
      "Post Office Point 12",
      "Post Office Park Ave",
      "Post Office Point Pleasant",
      "Post Office Creek",
      "Post Office, Park",
      "Main Post Office Center",
      "Post Office Village",
      "Post Office Parkways",
    ]) {
      expect(checkOwnerStreet(street), street).toEqual({ ok: false, error: "street_po_box" });
    }
  });

  it("a non-MI tenant or another pack never sees the step, and a save writes nothing", async () => {
    const ohio = await seedNoStreet({ region: "OH" });
    expect(ownerAddressView(ohio.facts, "trades_replacement")).toEqual({ kind: "hidden" });
    expect(step(ownerAddressView(ohio.facts, "trades_replacement"))).toBe("");
    expect(await saveOwnerAddress(SLUG, { street: FIXTURE_STREET, accountId: ACCOUNT }, deps())).toEqual({ ok: false, error: "not_needed" });

    const michigan = await seedNoStreet();
    for (const pack of PACK_IDS.filter((p) => p !== "trades_replacement")) {
      expect(ownerAddressView(michigan.facts, pack), pack).toEqual({ kind: "hidden" });
      expect(await saveOwnerAddress(SLUG, { street: FIXTURE_STREET, accountId: ACCOUNT }, deps(pack)), pack).toEqual({ ok: false, error: "not_needed" });
    }
    expect(ownerAddressView(michigan.facts, null)).toEqual({ kind: "hidden" });
    expect((await loadProspect(SLUG, roots))!.facts.street).toBeUndefined();
    expect(await ledger.listBySlug(SLUG)).toEqual([]);
  });

  it("is driven by STATE_LICENSE_RULES: a rule is shown only where its requires names the street", () => {
    for (const [state, rules] of Object.entries(STATE_LICENSE_RULES)) {
      for (const rule of rules ?? []) {
        expect(streetRuleFor({ region: state }, rule.pack)?.id ?? null).toBe(rule.requires.includes("streetAddress") ? rule.id : null);
      }
    }
  });

  it("refuses a sample tenant before any read", async () => {
    await expect(saveOwnerAddress("cobbanridge-roofing", { street: FIXTURE_STREET, accountId: ACCOUNT }, deps())).rejects.toThrow();
  });
});
