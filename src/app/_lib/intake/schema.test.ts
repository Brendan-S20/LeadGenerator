import { describe, expect, it } from "vitest";
import { PACKS } from "@/lib/industry/packs";
import {
  INTAKE_HONEYPOT,
  INTAKE_MAX,
  INTAKE_TRADES,
  normalizeWebsite,
  parseIntakeForm,
  phoneDigits,
  splitList,
  splitTowns,
  townName,
  tradeNeedsHours,
  tradeNeedsLicense,
  tradeNeedsStreet,
} from "./schema";

/**
 * The /start schema (ADR-0032): what a trade owner must give us before ops
 * can build from it, and the refusals they see when they have not.
 */

const VALID: Record<string, string> = {
  businessName: "Ruiz Plumbing",
  trade: "plumbing",
  website: "ruizplumbing.com",
  ownerName: "Ana Ruiz",
  email: "ana@example.com",
  phone: "(616) 555-0142",
  acceptsTexts: "on",
  city: "Grand Rapids",
  state: "MI",
  towns: "Wyoming\nKentwood\nWalker",
  services: "Drain cleaning\nWater heaters\nLeak repair",
  hours: "Mon to Fri 7am to 6pm",
  emergency: "yes",
  license: "",
  notes: "Family run since 1998.",
  consent: "on",
};

function form(values: Record<string, string | undefined>): FormData {
  const fd = new FormData();
  for (const [k, v] of Object.entries(values)) if (v !== undefined) fd.set(k, v);
  return fd;
}

function without(...keys: string[]): Record<string, string | undefined> {
  const out: Record<string, string | undefined> = { ...VALID };
  for (const k of keys) delete out[k];
  return out;
}

function errorsFor(values: Record<string, string | undefined>) {
  const parsed = parseIntakeForm(form(values));
  if (parsed.kind !== "invalid") throw new Error(`expected invalid, got ${parsed.kind}`);
  return parsed.errors;
}

describe("parseIntakeForm: a valid request", () => {
  it("parses every field into the shape ops builds from", () => {
    const parsed = parseIntakeForm(form(VALID));
    expect(parsed.kind).toBe("valid");
    if (parsed.kind !== "valid") return;
    expect(parsed.data).toEqual({
      businessName: "Ruiz Plumbing",
      trade: "plumbing",
      website: "https://ruizplumbing.com/",
      ownerName: "Ana Ruiz",
      email: "ana@example.com",
      phone: "6165550142",
      acceptsTexts: true,
      city: "Grand Rapids",
      state: "MI",
      towns: ["Wyoming", "Kentwood", "Walker"],
      services: ["Drain cleaning", "Water heaters", "Leak repair"],
      hours: "Mon to Fri 7am to 6pm",
      emergency: "yes",
      license: null,
      street: null,
      notes: "Family run since 1998.",
      consentEmail: true,
    });
  });

  it("leaves optional fields null and the texts box false when they are absent", () => {
    const parsed = parseIntakeForm(form(without("website", "acceptsTexts", "towns", "license", "notes")));
    expect(parsed.kind).toBe("valid");
    if (parsed.kind !== "valid") return;
    expect(parsed.data.website).toBeNull();
    expect(parsed.data.acceptsTexts).toBe(false);
    expect(parsed.data.towns).toEqual([]);
    expect(parsed.data.license).toBeNull();
    expect(parsed.data.notes).toBeNull();
  });

  it("trims, drops blank lines and case-blind duplicates from lists", () => {
    expect(splitList("  Wyoming \n\nwyoming\nKentwood\n  Walker ")).toEqual(["Wyoming", "Kentwood", "Walker"]);
  });

  it("issue #529: one service per line keeps its commas; a single comma line still splits", () => {
    expect(splitList("Drain cleaning, snaking and jetting\nLeak repair, pipes and fixtures\n")).toEqual([
      "Drain cleaning, snaking and jetting",
      "Leak repair, pipes and fixtures",
    ]);
    expect(splitList("Drain cleaning, water heaters,  leak repair")).toEqual(["Drain cleaning", "water heaters", "leak repair"]);
    expect(splitList("Drain cleaning; Leak repair, pipes")).toEqual(["Drain cleaning", "Leak repair, pipes"]);
    expect(splitList("Heating, ventilation\r\nPlumbing")).toEqual(["Heating, ventilation", "Plumbing"]);
    expect(splitList("Drain cleaning,\n, Leak repair, pipes ,\nDrain cleaning")).toEqual(["Drain cleaning", "Leak repair, pipes"]);
    expect(splitList(",;,")).toEqual([]);
    expect(splitList(",\n,\n")).toEqual([]);
    const t0 = performance.now();
    expect(splitList(`a\nb${",".repeat(40_000)}${" ".repeat(40_000)}x`)).toEqual(["a", `b${",".repeat(40_000)} x`]);
    expect(splitList(`a\n${", ".repeat(40_000)}`)).toEqual(["a"]);
    expect(performance.now() - t0).toBeLessThan(500);
    expect(errorsFor({ ...VALID, services: ",;," }).services).toMatch(/at least one service/);
    const six = [
      "Drain cleaning, snaking and jetting",
      "Leak repair, pipes and fixtures",
      "Water heaters, tank and tankless",
      "Toilets, sinks and faucets",
      "Sump pumps, install and repair",
      "Gas lines, repair and install",
    ];
    const parsed = parseIntakeForm(form({ ...VALID, services: six.join("\r\n") }));
    expect(parsed.kind).toBe("valid");
    if (parsed.kind === "valid") expect(parsed.data.services).toEqual(six);
  });

  it("issue #522: keeps a town with the state typed after its comma, and splits other commas", () => {
    expect(splitTowns("Toledo, OH\nOkemos\nAnn Arbor, michigan\nKentwood,  Walker\ntoledo, oh")).toEqual([
      "Toledo, OH",
      "Okemos",
      "Ann Arbor, michigan",
      "Kentwood",
      "Walker",
    ]);
    expect(splitTowns("Wyoming\nFort Wayne, IN, Toledo, OH")).toEqual(["Wyoming", "Fort Wayne, IN", "Toledo, OH"]);
    expect(splitTowns("Toledo, OH 43604\nErie, P.A.")).toEqual(["Toledo, OH 43604", "Erie, P.A."]);
    expect(splitTowns(", OH\n\n")).toEqual(["OH"]);
  });

  it("issue #522: a full state name joins only on a 'Town, State' line, so a comma list of towns stays split", () => {
    expect(splitTowns("Grand Rapids, Wyoming, Kentwood")).toEqual(["Grand Rapids", "Wyoming", "Kentwood"]);
    expect(splitTowns("Columbus, Delaware, Marion")).toEqual(["Columbus", "Delaware", "Marion"]);
    expect(splitTowns("Akron, Ohio")).toEqual(["Akron, Ohio"]);
  });

  it("issue #522: the same town with and without its state counts once", () => {
    expect(splitTowns("Gary, IN\nGary\nGary, Indiana")).toEqual(["Gary, IN"]);
    expect(splitTowns("Gary\nGary, IN\nGary, Indiana")).toEqual(["Gary"]);
  });

  it("issue #924: keeps two towns that share a name in different states", () => {
    expect(splitTowns("Kansas City, KS\nKansas City, MO")).toEqual(["Kansas City, KS", "Kansas City, MO"]);
    expect(splitTowns("Texarkana, Texas\nTexarkana, AR 71854\nTexarkana, TX")).toEqual(["Texarkana, Texas", "Texarkana, AR 71854"]);
    expect(splitTowns("Bristol, TN, Bristol, VA")).toEqual(["Bristol, TN", "Bristol, VA"]);
    // With the bare name in the list too, wherever it sits, it is still two towns.
    expect(splitTowns("Kansas City\nKansas City, KS\nKansas City, MO")).toEqual(["Kansas City", "Kansas City, MO"]);
    expect(splitTowns("Kansas City, KS\nKansas City\nKansas City, MO")).toEqual(["Kansas City, KS", "Kansas City, MO"]);
  });

  it("issue #926: a full state name with a ZIP code after it stays with its town", () => {
    expect(splitTowns("Kansas City, Kansas 66101\nOlathe")).toEqual(["Kansas City, Kansas 66101", "Olathe"]);
    expect(splitTowns("Charlotte, north carolina 28202-1234")).toEqual(["Charlotte, north carolina 28202-1234"]);
    // The same town in another spelling counts once, and the other state is still a second town.
    expect(splitTowns("Kansas City, Kansas 66101\nKansas City, KS\nKansas City, Missouri 64106")).toEqual([
      "Kansas City, Kansas 66101",
      "Kansas City, Missouri 64106",
    ]);
    // Wyoming, Michigan is a town: a ZIP on each one, or a longer list, is a list of towns.
    expect(splitTowns("Grand Rapids 49503, Wyoming 49509")).toEqual(["Grand Rapids 49503", "Wyoming 49509"]);
    expect(splitTowns("Grand Rapids, Wyoming 49509, Kentwood")).toEqual(["Grand Rapids", "Wyoming 49509", "Kentwood"]);
    expect(splitTowns("Olathe, Lenexa 66215")).toEqual(["Olathe", "Lenexa 66215"]);
    expect(townName("Kansas City, Kansas 66101")).toBe("Kansas City");
    expect(townName("Wyoming 49509")).toBe("Wyoming 49509");
  });

  it("issue #926: five towns typed with their state's name and ZIP code pass the 8-town cap", () => {
    const towns = ["Olathe, Kansas 66061", "Lenexa, Kansas 66215", "Shawnee, Kansas 66203", "Liberty, Missouri 64068", "Belton, Missouri 64012"];
    const parsed = parseIntakeForm(form({ ...VALID, towns: towns.join("\n") }));
    expect(parsed.kind).toBe("valid");
    if (parsed.kind === "valid") expect(parsed.data.towns).toEqual(towns);
  });

  it("issue #928: on a longer line a full state name with its own ZIP code stays with its town", () => {
    expect(splitTowns("Olathe, Kansas 66061, Lenexa, Kansas 66215")).toEqual(["Olathe, Kansas 66061", "Lenexa, Kansas 66215"]);
    expect(splitTowns("Olathe, Kansas 66061, Lenexa, Liberty, MO 64068")).toEqual(["Olathe, Kansas 66061", "Lenexa", "Liberty, MO 64068"]);
    expect(splitTowns("Boston, Massachusetts 02108-1234, Salem, New Hampshire 03079")).toEqual([
      "Boston, Massachusetts 02108-1234",
      "Salem, New Hampshire 03079",
    ]);
    // A ZIP from another state means the name is a town: Wyoming, MI and Delaware, OH.
    expect(splitTowns("Grand Rapids, Wyoming 49509, Kentwood")).toEqual(["Grand Rapids", "Wyoming 49509", "Kentwood"]);
    expect(splitTowns("Columbus, Delaware 43015, Marion")).toEqual(["Columbus", "Delaware 43015", "Marion"]);
    // New York is a city in its own state, and a ZIP on each town is a list of towns.
    expect(splitTowns("Yonkers, New York 10001, White Plains")).toEqual(["Yonkers", "New York 10001", "White Plains"]);
    expect(splitTowns("Yonkers, New York 10701, White Plains")).toEqual(["Yonkers, New York 10701", "White Plains"]);
    expect(splitTowns("Olathe 66061, Kansas 66215, Lenexa")).toEqual(["Olathe 66061", "Kansas 66215", "Lenexa"]);
  });

  it("issue #928: five towns with full state names and ZIP codes on one line pass the 8-town cap", () => {
    const towns = ["Olathe, Kansas 66061", "Lenexa, Kansas 66215", "Shawnee, Kansas 66203", "Liberty, Missouri 64068", "Belton, Missouri 64012"];
    const parsed = parseIntakeForm(form({ ...VALID, towns: towns.join(", ") }));
    expect(parsed.kind).toBe("valid");
    if (parsed.kind === "valid") expect(parsed.data.towns).toEqual(towns);
  });

  it("issue #1003: drops the 'and' that joins the last entry of a typed list", () => {
    expect(splitTowns("Kentwood, Wyoming, and Walker")).toEqual(["Kentwood", "Wyoming", "Walker"]);
    expect(splitTowns("Kentwood, Wyoming, & Walker")).toEqual(["Kentwood", "Wyoming", "Walker"]);
    expect(splitTowns("Kentwood\nWyoming\nAnd  Walker")).toEqual(["Kentwood", "Wyoming", "Walker"]);
    expect(splitTowns("Toledo, OH, and Monroe, MI")).toEqual(["Toledo, OH", "Monroe, MI"]);
    expect(splitTowns("Olathe, Kansas 66061, and Lenexa, Kansas 66215")).toEqual(["Olathe, Kansas 66061", "Lenexa, Kansas 66215"]);
    expect(splitTowns("Walker, and Walker")).toEqual(["Walker"]);
    expect(splitList("Drain cleaning, water heaters, and leak repair")).toEqual(["Drain cleaning", "water heaters", "leak repair"]);
    expect(splitList("Drain cleaning,\nWater heaters,\n& leak repair")).toEqual(["Drain cleaning", "Water heaters", "leak repair"]);
  });

  it("issue #1003: a town after 'and' is never read as the state of the one before it", () => {
    expect(splitTowns("Grand Rapids, and Wyoming")).toEqual(["Grand Rapids", "Wyoming"]);
    expect(splitTowns("Columbus, and Delaware 43015")).toEqual(["Columbus", "Delaware 43015"]);
  });

  it("issue #1003: an 'and' inside a name stays, and so does a word that starts with it", () => {
    expect(splitTowns("Town and Country, Andover, Anderson")).toEqual(["Town and Country", "Andover", "Anderson"]);
    expect(splitList("Toilets, sinks and faucets")).toEqual(["Toilets", "sinks and faucets"]);
  });

  it("issue #522: townName drops a trailing state and nothing else", () => {
    expect(townName("Toledo, OH")).toBe("Toledo");
    expect(townName("Toledo, OH 43604")).toBe("Toledo");
    expect(townName("Akron, Ohio")).toBe("Akron");
    expect(townName("Wyoming")).toBe("Wyoming");
    expect(townName("Winston-Salem")).toBe("Winston-Salem");
  });

  it("issue #522: eight towns typed with their states pass the 8-town cap and are saved as eight", () => {
    const towns = ["Toledo, OH", "Ann Arbor, MI", "Fort Wayne, IN", "Gary, IN", "Erie, PA", "Akron, OH", "Flint, MI", "Elkhart, IN"];
    const parsed = parseIntakeForm(form({ ...VALID, towns: towns.join("\n") }));
    expect(parsed.kind).toBe("valid");
    if (parsed.kind !== "valid") return;
    expect(parsed.data.towns).toEqual(towns);
  });

  it("accepts a ten digit number, or eleven with a leading 1, and nothing else", () => {
    expect(phoneDigits("616.555.0142")).toBe("6165550142");
    expect(phoneDigits("+1 616 555 0142")).toBe("6165550142");
    expect(phoneDigits("555-0142")).toBeNull();
  });

  it("adds https to a bare domain and refuses what is not a web address", () => {
    expect(normalizeWebsite("ruiz.com")).toBe("https://ruiz.com/");
    expect(normalizeWebsite("http://ruiz.com/about")).toBe("http://ruiz.com/about");
    expect(normalizeWebsite("not a site")).toBeNull();
    expect(normalizeWebsite("javascript:alert(1)")).toBeNull();
    expect(normalizeWebsite("https://user:pw@ruiz.com")).toBeNull();
  });
});

describe("parseIntakeForm: each required field missing", () => {
  const REQUIRED: Array<[string, RegExp]> = [
    ["businessName", /business name/],
    ["trade", /Pick your type of business/],
    ["ownerName", /your name/],
    ["email", /your email/],
    ["phone", /business phone/],
    ["city", /main city/],
    ["state", /^Pick your state\.$/],
    ["services", /at least one service/],
    ["consent", /Tick the box/],
  ];

  for (const [field, message] of REQUIRED) {
    it(`refuses without ${field}, with a message on that field`, () => {
      const errors = errorsFor(without(field));
      expect(errors[field as keyof typeof errors]).toMatch(message);
    });

    if (field !== "consent") {
      it(`refuses ${field} that is only spaces`, () => {
        const errors = errorsFor({ ...VALID, [field]: "   " });
        expect(errors[field as keyof typeof errors]).toBeDefined();
      });
    }
  }

  it("lists every problem on the first refusal, cross-field ones included", () => {
    const errors = errorsFor({ trade: "plumbing", phone: "123", website: "not a site" });
    expect(Object.keys(errors).sort()).toEqual(
      ["businessName", "city", "consent", "email", "emergency", "hours", "ownerName", "phone", "services", "state", "website"].sort(),
    );
    expect(errors.phone).toMatch(/10 digit/);
  });

  it("echoes what was typed so the page can draw it again", () => {
    const parsed = parseIntakeForm(form(without("email")));
    if (parsed.kind !== "invalid") throw new Error("expected invalid");
    expect(parsed.values.businessName).toBe("Ruiz Plumbing");
    expect(parsed.values.services).toBe(VALID.services);
    expect(parsed.values.email).toBeUndefined();
  });

  it("refuses an email that is not one, and a trade we do not build for", () => {
    expect(errorsFor({ ...VALID, email: "ana at example" }).email).toMatch(/email address/);
    expect(errorsFor({ ...VALID, trade: "dental" }).trade).toMatch(/Pick your type of business/);
  });
});

describe("parseIntakeForm: trade-specific requirements", () => {
  it("offers only the trades, emergency, replacement and auto and marine packs, nothing medical, legal or insurance", () => {
    const packs = new Set(INTAKE_TRADES.map((t) => t.pack));
    expect([...packs].sort()).toEqual(["auto_marine", "trades_emergency", "trades_replacement"]);
    for (const t of INTAKE_TRADES) expect(PACKS[t.pack]).toBeDefined();
  });

  it("asks hours and emergency of exactly the packs that require responsePromise", () => {
    for (const t of INTAKE_TRADES) {
      const requires = PACKS[t.pack].requiredData.some((p) => p.field === "responsePromise");
      expect(tradeNeedsHours(t.id), t.id).toBe(requires);
    }
  });

  it("in Michigan, asks a license of exactly the packs that require licenses", () => {
    for (const t of INTAKE_TRADES) {
      const requires = PACKS[t.pack].requiredData.some((p) => p.field === "licenses");
      expect(tradeNeedsLicense(t.id, "MI"), t.id).toBe(requires);
    }
  });

  it("outside a state with a rule, or with no state, asks a license of no trade", () => {
    for (const t of INTAKE_TRADES) {
      expect(tradeNeedsLicense(t.id, "OK"), t.id).toBe(false);
      expect(tradeNeedsLicense(t.id, null), t.id).toBe(false);
    }
  });

  it("an emergency trade needs hours and an emergency answer", () => {
    const errors = errorsFor(without("hours", "emergency"));
    expect(errors.hours).toMatch(/when you answer calls/);
    expect(errors.emergency).toMatch(/emergency calls/);
  });

  it("a replacement trade in Michigan needs a license number and not hours", () => {
    const roofing = { ...without("hours", "emergency"), trade: "roofing" };
    expect(errorsFor(roofing)).toEqual({
      license: "Enter your license number. Michigan requires it on your site.",
      street: "Enter your business street address. Michigan requires it on your site.",
    });
    expect(parseIntakeForm(form({ ...roofing, license: "2101234567", street: "412 Lake St" })).kind).toBe("valid");
  });

  // Issue #484: without a street, INV-11 mi-builder-address blocks the first build.
  it("in Michigan, asks a street of exactly the trades whose state rule requires it", () => {
    for (const t of INTAKE_TRADES) {
      expect(tradeNeedsStreet(t.id, "MI"), t.id).toBe(t.pack === "trades_replacement");
      expect(tradeNeedsStreet(t.id, "OK"), t.id).toBe(false);
      expect(tradeNeedsStreet(t.id, null), t.id).toBe(false);
    }
  });

  it("keeps the street a Michigan roofer typed, trimmed, and leaves it null when another trade leaves it blank", () => {
    const roofing = { ...without("hours", "emergency"), trade: "roofing", license: "2101234567", street: "  412 Lake St " };
    const parsed = parseIntakeForm(form(roofing));
    expect(parsed.kind).toBe("valid");
    if (parsed.kind === "valid") expect(parsed.data.street).toBe("412 Lake St");
    const plumbing = parseIntakeForm(form(VALID));
    expect(plumbing.kind).toBe("valid");
    if (plumbing.kind === "valid") expect(plumbing.data.street).toBeNull();
  });

  it("refuses a PO box, a phone number or n/a as the street, with the /account step's own words (Sentry on #488)", () => {
    const roofing = { ...without("hours", "emergency"), trade: "roofing", license: "2101234567" };
    expect(errorsFor({ ...roofing, street: "PO Box 12" }).street).toBe("A PO box does not count. Enter the street address where your business is.");
    expect(errorsFor({ ...roofing, street: "616-555-0142" }).street).toBe("Enter the number and street where your business is.");
    expect(errorsFor({ ...roofing, street: "n/a" }).street).toBe("Enter the number and street where your business is.");
    expect(errorsFor({ ...VALID, street: "P.O. Box 9" }).street).toMatch(/PO box does not count/);
    expect(parseIntakeForm(form({ ...roofing, street: "88 Box Elder Rd" })).kind).toBe("valid");
    expect(parseIntakeForm(form({ ...roofing, street: "12 Post Office Rd" })).kind).toBe("valid");
    expect(parseIntakeForm(form({ ...roofing, street: "12 Post Office Parkway" })).kind).toBe("valid");
  });

  it("refuses a street past the cap", () => {
    expect(errorsFor({ ...VALID, street: "x".repeat(INTAKE_MAX.street + 1) }).street).toMatch(/under 120 characters/);
  });

  it("a replacement trade in another state may leave the license blank", () => {
    const roofing = { ...without("hours", "emergency"), trade: "roofing", city: "Tulsa", state: "OK" };
    const parsed = parseIntakeForm(form(roofing));
    expect(parsed.kind).toBe("valid");
    if (parsed.kind === "valid") expect(parsed.data.state).toBe("OK");
  });

  it("with no state, says to pick one and does not ask for a license", () => {
    const roofing = { ...without("hours", "emergency", "state"), trade: "roofing" };
    expect(errorsFor(roofing)).toEqual({ state: "Pick your state." });
  });

  it("refuses a state that is not one of the fifty plus DC", () => {
    expect(errorsFor({ ...VALID, state: "Ontario" }).state).toBe("Pick your state.");
    expect(errorsFor({ ...VALID, state: "PR" }).state).toBe("Pick your state.");
  });

  it("auto and marine needs neither", () => {
    expect(parseIntakeForm(form({ ...without("hours", "emergency"), trade: "auto_repair" })).kind).toBe("valid");
  });

  it("refuses an emergency answer other than yes or no", () => {
    expect(errorsFor({ ...VALID, emergency: "maybe" }).emergency).toMatch(/yes or no/);
  });
});

describe("parseIntakeForm: length caps", () => {
  const CAPPED: Array<[string, number]> = [
    ["businessName", INTAKE_MAX.businessName],
    ["ownerName", INTAKE_MAX.ownerName],
    ["phone", INTAKE_MAX.phone],
    ["website", INTAKE_MAX.website],
    ["city", INTAKE_MAX.city],
    ["hours", INTAKE_MAX.hours],
    ["license", INTAKE_MAX.license],
    ["notes", INTAKE_MAX.notes],
  ];
  for (const [field, max] of CAPPED) {
    it(`refuses ${field} over ${max} characters`, () => {
      const errors = errorsFor({ ...VALID, [field]: "a".repeat(max + 1) });
      expect(errors[field as keyof typeof errors]).toBeDefined();
    });
  }

  it("refuses an email over 254 characters", () => {
    expect(errorsFor({ ...VALID, email: `${"a".repeat(250)}@example.com` }).email).toBeDefined();
  });

  it("allows 8 towns and 10 services, refuses 9 and 11", () => {
    const towns = (n: number) => Array.from({ length: n }, (_, i) => `Town ${i}`).join("\n");
    const services = (n: number) => Array.from({ length: n }, (_, i) => `Service ${i}`).join("\n");
    expect(parseIntakeForm(form({ ...VALID, towns: towns(8), services: services(10) })).kind).toBe("valid");
    expect(errorsFor({ ...VALID, towns: towns(9) }).towns).toMatch(/up to 8/);
    expect(errorsFor({ ...VALID, services: services(11) }).services).toMatch(/up to 10/);
  });

  it("refuses one town or service over its own cap", () => {
    expect(errorsFor({ ...VALID, towns: "x".repeat(INTAKE_MAX.town + 1) }).towns).toMatch(/each town/);
    expect(errorsFor({ ...VALID, services: "x".repeat(INTAKE_MAX.service + 1) }).services).toMatch(/each service/);
  });

  it("caps the echo of a huge value", () => {
    const parsed = parseIntakeForm(form({ ...VALID, notes: "n".repeat(50_000) }));
    if (parsed.kind !== "invalid") throw new Error("expected invalid");
    expect(parsed.values.notes?.length).toBe(2000);
  });
});

describe("parseIntakeForm: line breaks count once (#527)", () => {
  // 600 characters as the box counts them, 659 as a browser posts them.
  const note = `${Array(60).fill("abcdefghi").join("\n")}j`;
  const posted = note.replace(/\n/g, "\r\n");

  it("accepts a note at the cap and keeps it with plain line breaks", () => {
    const parsed = parseIntakeForm(form({ ...VALID, notes: posted }));
    expect(parsed.kind).toBe("valid");
    if (parsed.kind === "valid") expect(parsed.data.notes).toBe(note);
  });

  it("still refuses a note one character over", () => {
    expect(errorsFor({ ...VALID, notes: `${posted}k` }).notes).toBe("Keep this note under 600 characters.");
  });
});

describe("parseIntakeForm: honeypot", () => {
  it("reports a filled honeypot and reads nothing else", () => {
    expect(parseIntakeForm(form({ ...VALID, [INTAKE_HONEYPOT]: "555-0100" }))).toEqual({ kind: "honeypot" });
    expect(parseIntakeForm(form({ [INTAKE_HONEYPOT]: "x" }))).toEqual({ kind: "honeypot" });
  });

  it("ignores an empty or blank honeypot", () => {
    expect(parseIntakeForm(form({ ...VALID, [INTAKE_HONEYPOT]: "  " })).kind).toBe("valid");
  });
});
