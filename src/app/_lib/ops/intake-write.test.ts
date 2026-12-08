import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import type { EmailMessage } from "@/lib/providers/email";
import { BusinessFacts } from "@/lib/schemas/site";
import type { StoredIntake } from "@/app/_lib/intake/store";
import type { ProspectRecord } from "@/app/_lib/sites/store";
import { opsCsrfToken } from "./csrf";
import { OPS_SESSION_COOKIE } from "./gate";
import { installOpsAccounts, inMemoryOpsAccounts, type OpsAuditEntry, type ResolvedOpsSession } from "./accounts-db";
import { applyIntakeWrite, type IntakeWriteDeps } from "./intake-write";
import { createProspectFromIntake, factsFromIntake, slugCandidates, slugPart, type IntakeProspectDeps } from "./intake-prospect";
import { previewLinkEmail } from "./preview-link-email";
import { usableTownEvidence } from "@/lib/seo/town-evidence";

/**
 * Issue #56: a /start request becomes a prospect, a preview link and an email
 * to the requester from the console. The stores, the link recipe and the
 * sender are injected; nothing leaves the process.
 */

const COOKIE = "a-session-cookie-value";
const SECRET = "z".repeat(40);
const LINK = "https://kowalski-plumbing.customerready.app/?k=v1.token.sig";
const GATE: ResolvedOpsSession = {
  session: { id: "sess-1", operatorId: "op-1", createdAt: "2026-10-23T00:00:00.000Z", expiresAt: "2026-10-24T00:00:00.000Z", revokedAt: null },
  operator: { id: "op-1", displayName: "Dana Ops", secretScrypt: "x", createdAt: "2026-10-23T00:00:00.000Z", disabledAt: null },
};

const REQUEST: StoredIntake = {
  id: "2b8f3c1e-0000-4000-8000-000000000001",
  error: null,
  submittedAt: "2026-10-23T14:00:00.000Z",
  businessName: "Kowalski Plumbing",
  trade: "plumbing",
  website: "https://kowalski.example",
  ownerName: "Ann Kowalski",
  email: "ann@kowalski.example",
  phone: "6165550100",
  acceptsTexts: true,
  city: "Grand Rapids",
  state: "MI",
  towns: ["Wyoming", "Kentwood"],
  services: ["Drain cleaning", "Water heaters"],
  hours: "7am to 7pm, every day",
  emergency: "yes",
  license: "8001234",
  notes: "Family owned since 1998.",
  consentEmail: true,
} as StoredIntake;

let store: Map<string, ProspectRecord>;
let rows: StoredIntake[];
let audit: OpsAuditEntry[];
let sent: EmailMessage[];
let ids: number;

function prospectDeps(): IntakeProspectDeps {
  return {
    reader: { listForOps: async () => rows },
    load: async (slug) => store.get(slug) ?? null,
    save: async (record) => void store.set(record.slug, record),
    vertical: async (slug) => store.get(slug)?.vertical ?? null,
    setVertical: async (slug, pack) => {
      const record = store.get(slug);
      if (record) store.set(slug, { ...record, vertical: pack });
    },
    newId: () => `00000000-0000-4000-8000-${String((ids += 1)).padStart(12, "0")}`,
  };
}

function deps(patch: Partial<IntakeWriteDeps> = {}): IntakeWriteDeps {
  return {
    prospect: prospectDeps(),
    link: { prospectExists: async (slug) => store.has(slug), link: async () => LINK },
    sender: () => ({ kind: "transactional", send: async (m) => void sent.push(m) }),
    replyTo: () => "help@customerready.example",
    approved: true,
    cookie: () => COOKIE,
    ...patch,
  };
}

function req(fields: Record<string, string>, opts: { origin?: string; csrf?: string } = {}): NextRequest {
  const csrf = opts.csrf ?? (opsCsrfToken(COOKIE, { OPS_SESSION_SIGNING_SECRET: SECRET }) as string);
  return new NextRequest("http://localhost/control/ops/intake/act", {
    method: "POST",
    headers: {
      host: "localhost:3000",
      origin: opts.origin ?? "http://localhost:3000",
      "content-type": "application/x-www-form-urlencoded",
      cookie: `${OPS_SESSION_COOKIE}=${COOKIE}`,
    },
    body: new URLSearchParams({ ...fields, csrf }).toString(),
  });
}

const location = (res: Response) => res.headers.get("location");

beforeEach(() => {
  process.env.OPS_SESSION_SIGNING_SECRET = SECRET;
  store = new Map();
  rows = [REQUEST];
  audit = [];
  sent = [];
  ids = 0;
  installOpsAccounts({ ...inMemoryOpsAccounts(), appendAudit: async (e) => void audit.push(e) });
});

afterEach(() => {
  delete process.env.OPS_SESSION_SIGNING_SECRET;
});

describe("the request's facts, as a preview record holds them", () => {
  it("copies the typed facts that have a true home, and nothing else", () => {
    const facts = factsFromIntake(REQUEST, "00000000-0000-4000-8000-000000000009");
    expect(BusinessFacts.parse(facts)).toEqual(facts);
    expect(facts).toMatchObject({
      legalName: "Kowalski Plumbing",
      displayName: "Kowalski Plumbing",
      phone: "(616) 555-0100",
      city: "Grand Rapids",
      region: "MI",
      serviceArea: ["Wyoming", "Kentwood"],
      services: [{ name: "Drain cleaning" }, { name: "Water heaters" }],
      licenses: [{ kind: "License", number: "8001234" }],
      acceptsTexts: true,
    });
    // The owner's own email, the hours line, the website and the note are not facts the site may state.
    const text = JSON.stringify(facts);
    for (const absent of ["ann@kowalski.example", "7am", "kowalski.example", "Family owned"]) expect(text).not.toContain(absent);
  });

  // Issue #484: the street typed on /start reaches the facts, so INV-11 mi-builder-address holds on the first build.
  it("copies the street when the request has one, and adds none when it does not", () => {
    const tenant = "00000000-0000-4000-8000-000000000009";
    expect(factsFromIntake({ ...REQUEST, street: " 412 Lake St " }, tenant).street).toBe("412 Lake St");
    expect(factsFromIntake({ ...REQUEST, street: null }, tenant).street).toBeUndefined();
    expect(factsFromIntake(REQUEST, tenant).street).toBeUndefined();
  });

  // Issue #522: /start keeps "Toledo, OH" on the request for ops; the site's facts hold the town alone,
  // so town pages and their copy checks read bare names (Sentry's FAIL on #523).
  it("puts each town in the facts without its state, once", () => {
    const tenant = "00000000-0000-4000-8000-000000000009";
    const facts = factsFromIntake({ ...REQUEST, towns: ["Toledo, OH", "Akron, Ohio", "Kentwood", "Wyoming"] }, tenant);
    expect(facts.serviceArea).toEqual(["Toledo", "Akron", "Kentwood", "Wyoming"]);
  });

  it("issue #522: copy with only the town swapped is still refused for towns typed with their state", () => {
    const tenant = "00000000-0000-4000-8000-000000000009";
    const entry = (town: string) => ({
      town,
      job: `Replaced a full tear-off roof on a ranch house in ${town} after hail.`,
      detail: `Crews park on the street in ${town}, permits take a week.`,
      review: { author: "Pat", body: `Great work in ${town}, on time.`, rating: 5 },
    });
    const facts = {
      ...factsFromIntake({ ...REQUEST, towns: ["Toledo, OH", "Akron, OH"] }, tenant),
      townEvidence: [entry("Toledo"), entry("Akron")],
    };
    expect(usableTownEvidence(facts, "Toledo")).toBeNull();
    expect(usableTownEvidence(facts, "Akron")).toBeNull();
  });

  it("makes slugs that are tenant slugs: the name, then name and city, then numbered", () => {
    expect(slugPart("Joe's Plumbing & Heating, LLC")).toBe("joe-s-plumbing-and-heating-llc");
    expect(slugCandidates("Kowalski Plumbing", "Grand Rapids").slice(0, 3)).toEqual([
      "kowalski-plumbing",
      "kowalski-plumbing-grand-rapids",
      "kowalski-plumbing-grand-rapids-2",
    ]);
    expect(slugCandidates("!!", "X")).toEqual([]);
    for (const s of slugCandidates("A".repeat(90), "B".repeat(40))) expect(s).toMatch(/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/);
  });
});

describe("createProspectFromIntake", () => {
  it("records the request as the tenant's intake_request_id (0069), but not a files-backend file name", async () => {
    await createProspectFromIntake(REQUEST.id, prospectDeps());
    expect(store.get("kowalski-plumbing")?.intakeRequestId).toBe(REQUEST.id);
    store.clear();
    rows = [{ ...REQUEST, id: "2026-10-23T14-00-00-000Z-abcd1234.json" }];
    await createProspectFromIntake("2026-10-23T14-00-00-000Z-abcd1234.json", prospectDeps());
    expect(store.get("kowalski-plumbing")).not.toHaveProperty("intakeRequestId");
  });

  it("creates an unconfirmed preview record with an empty proof feed, and a second click makes nothing new", async () => {
    expect(await createProspectFromIntake(REQUEST.id, prospectDeps())).toEqual({ kind: "created", slug: "kowalski-plumbing", pack: "trades_emergency" });
    expect(store.get("kowalski-plumbing")?.proof).toEqual({ reviews: [] });
    expect(store.get("kowalski-plumbing")?.vertical).toBe("trades_emergency");
    expect(await createProspectFromIntake(REQUEST.id, prospectDeps())).toEqual({ kind: "existing", slug: "kowalski-plumbing", pack: "trades_emergency", packRecorded: false });
    expect(store.size).toBe(1);
  });

  it("a slug held by another business moves to the name and city", async () => {
    store.set("kowalski-plumbing", { slug: "kowalski-plumbing", facts: factsFromIntake({ ...REQUEST, phone: "3135550199" }, "00000000-0000-4000-8000-000000000099") });
    expect(await createProspectFromIntake(REQUEST.id, prospectDeps())).toMatchObject({ kind: "created", slug: "kowalski-plumbing-grand-rapids" });
  });

  it("refuses a request that is gone or unreadable, writing nothing", async () => {
    expect(await createProspectFromIntake("nope", prospectDeps())).toEqual({ kind: "refused", reason: "no_request" });
    rows = [{ ...REQUEST, error: "bad json" }];
    expect(await createProspectFromIntake(REQUEST.id, prospectDeps())).toEqual({ kind: "refused", reason: "unreadable" });
    expect(store.size).toBe(0);
  });
});

describe("POST /ops/intake/act", () => {
  it("refuses a cross-site request, a bad CSRF token and an unknown action, before reading anything", async () => {
    for (const bad of [
      req({ action: "create_prospect", request: REQUEST.id }, { origin: "https://evil.example" }),
      req({ action: "create_prospect", request: REQUEST.id }, { csrf: "forged" }),
      req({ action: "delete_everything", request: REQUEST.id }),
    ]) {
      expect((await applyIntakeWrite(bad, GATE, deps())).status).toBe(400);
    }
    expect(store.size).toBe(0);
    expect(audit).toEqual([]);
  });

  it("create_prospect makes the prospect, writes one audit row with the request id, and lands on its page", async () => {
    const res = await applyIntakeWrite(req({ action: "create_prospect", request: REQUEST.id }), GATE, deps());
    expect(res.status).toBe(303);
    expect(location(res)).toBe("http://localhost:3000/ops/prospects/kowalski-plumbing?intake=created");
    expect(audit).toEqual([{ operatorId: "op-1", action: "intake.create_prospect", target: "kowalski-plumbing", detail: { request: REQUEST.id, pack: "trades_emergency" } }]);
    // No fact value rides on the audit row.
    expect(JSON.stringify(audit)).not.toMatch(/6165550100|ann@|Kowalski Plumbing/);
  });

  it("preview_link answers the link once, uncached, and audits the slug only", async () => {
    store.set("kowalski-plumbing", { slug: "kowalski-plumbing", facts: factsFromIntake(REQUEST, "00000000-0000-4000-8000-000000000001") });
    const res = await applyIntakeWrite(req({ action: "preview_link", slug: "kowalski-plumbing" }), GATE, deps());
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("referrer-policy")).toBe("no-referrer");
    const html = await res.text();
    expect(html).toContain(LINK.replace(/&/g, "&amp;"));
    expect(html).toContain('value="send_preview_email"');
    expect(audit).toEqual([{ operatorId: "op-1", action: "intake.preview_link", target: "kowalski-plumbing", detail: { slug: "kowalski-plumbing" } }]);
    expect(JSON.stringify(audit)).not.toContain("k=");
  });

  it("preview_link refuses a slug with no prospect, and makes no link", async () => {
    const res = await applyIntakeWrite(req({ action: "preview_link", slug: "nobody-here" }), GATE, deps());
    expect(location(res)).toBe("http://localhost:3000/ops/prospects/nobody-here?link=no_prospect");
    expect(audit).toEqual([]);
  });

  it("while the email's words are not approved, the link page offers no send and the send action refuses", async () => {
    store.set("kowalski-plumbing", { slug: "kowalski-plumbing", facts: factsFromIntake(REQUEST, "00000000-0000-4000-8000-000000000001") });
    const page = await (await applyIntakeWrite(req({ action: "preview_link", slug: "kowalski-plumbing" }), GATE, deps({ approved: false }))).text();
    expect(page).not.toContain("send_preview_email");
    const res = await applyIntakeWrite(req({ action: "send_preview_email", slug: "kowalski-plumbing" }), GATE, deps({ approved: false }));
    expect(location(res)).toBe("http://localhost:3000/ops/prospects/kowalski-plumbing?preview_email=unapproved");
    expect(sent).toEqual([]);
  });

  it("send_preview_email sends the link to the matching request's address from the support inbox, once, on the click", async () => {
    store.set("kowalski-plumbing", { slug: "kowalski-plumbing", facts: factsFromIntake(REQUEST, "00000000-0000-4000-8000-000000000001") });
    const res = await applyIntakeWrite(req({ action: "send_preview_email", slug: "kowalski-plumbing" }), GATE, deps());
    expect(location(res)).toBe("http://localhost:3000/ops/prospects/kowalski-plumbing?preview_email=sent");
    expect(sent).toHaveLength(1);
    const message = sent[0]!;
    expect(message).toMatchObject({ to: "ann@kowalski.example", replyTo: "help@customerready.example", template: "preview_link" });
    const { subject, text } = previewLinkEmail({ ownerName: "Ann Kowalski", businessName: "Kowalski Plumbing", link: LINK });
    expect(message.data).toEqual({ businessName: "Kowalski Plumbing", siteUrl: LINK, subject, text });
    expect(audit).toEqual([{ operatorId: "op-1", action: "intake.send_preview_email", target: "kowalski-plumbing", detail: { request: REQUEST.id } }]);
    expect(JSON.stringify(audit)).not.toContain("ann@");
  });

  describe("preview_sent (0069)", () => {
    const send = (patch: Partial<IntakeWriteDeps>) =>
      applyIntakeWrite(req({ action: "send_preview_email", slug: "kowalski-plumbing" }), GATE, deps(patch));

    it("stamps the tenant and counts preview_sent once, after the email has gone", async () => {
      store.set("kowalski-plumbing", { slug: "kowalski-plumbing", facts: factsFromIntake(REQUEST, "00000000-0000-4000-8000-000000000001") });
      const stamped: string[] = [];
      const tracked: string[] = [];
      const order: string[] = [];
      const res = await send({
        sender: () => ({ kind: "transactional", send: async () => void order.push("send") }),
        markPreviewSent: async (slug) => (order.push("mark"), stamped.push(slug), "first"),
        track: (name) => void tracked.push(name),
      });
      expect(location(res)).toContain("preview_email=sent");
      expect(order).toEqual(["send", "mark"]);
      expect(stamped).toEqual(["kowalski-plumbing"]);
      expect(tracked).toEqual(["preview_sent"]);
    });

    it("does not count a resend, a test request, or one of our own tenants", async () => {
      store.set("kowalski-plumbing", { slug: "kowalski-plumbing", facts: factsFromIntake(REQUEST, "00000000-0000-4000-8000-000000000001") });
      const tracked: string[] = [];
      const track = (name: string) => void tracked.push(name);
      await send({ markPreviewSent: async () => "again", track });
      rows = [{ ...REQUEST, isTest: true }];
      await send({ markPreviewSent: async () => "first", track });
      rows = [REQUEST];
      process.env.ANALYTICS_INTERNAL_TENANTS = "kowalski-plumbing";
      try {
        await send({ markPreviewSent: async () => "first", track });
      } finally {
        delete process.env.ANALYTICS_INTERNAL_TENANTS;
      }
      expect(tracked).toEqual([]);
    });

    it("a failure recording it never undoes or fails a send that already happened", async () => {
      store.set("kowalski-plumbing", { slug: "kowalski-plumbing", facts: factsFromIntake(REQUEST, "00000000-0000-4000-8000-000000000001") });
      const res = await send({
        markPreviewSent: async () => {
          throw new Error("db down");
        },
      });
      expect(location(res)).toContain("preview_email=sent");
      expect(sent).toHaveLength(1);
    });

    it("records and counts nothing when the email fails", async () => {
      store.set("kowalski-plumbing", { slug: "kowalski-plumbing", facts: factsFromIntake(REQUEST, "00000000-0000-4000-8000-000000000001") });
      let marked = false;
      const res = await send({
        sender: () => ({
          kind: "transactional",
          send: async () => {
            throw new Error("provider refused");
          },
        }),
        markPreviewSent: async () => ((marked = true), "first"),
      });
      expect(location(res)).toContain("preview_email=failed");
      expect(marked).toBe(false);
    });
  });

  it("send_preview_email refuses with no matching request or no sender, and sends nothing", async () => {
    store.set("kowalski-plumbing", { slug: "kowalski-plumbing", facts: factsFromIntake({ ...REQUEST, phone: "3135550199" }, "00000000-0000-4000-8000-000000000001") });
    expect(location(await applyIntakeWrite(req({ action: "send_preview_email", slug: "kowalski-plumbing" }), GATE, deps()))).toContain("preview_email=no_request");
    store.set("kowalski-plumbing", { slug: "kowalski-plumbing", facts: factsFromIntake(REQUEST, "00000000-0000-4000-8000-000000000001") });
    expect(location(await applyIntakeWrite(req({ action: "send_preview_email", slug: "kowalski-plumbing" }), GATE, deps({ sender: () => null })))).toContain("preview_email=no_sender");
    expect(sent).toEqual([]);
  });
});

describe("the preview email's words", () => {
  it("carry the link, one line of subject, no dash and no promise beyond the link", () => {
    const { subject, text } = previewLinkEmail({ ownerName: "Ann\nKowalski", businessName: "Kowalski\r\nPlumbing", link: LINK });
    expect(subject).toBe("Your CustomerReady preview for Kowalski Plumbing");
    expect(text).toContain(LINK);
    expect(text).toContain("Hi Ann Kowalski,");
    for (const dash of [0x2014, 0x2013].map((c) => String.fromCharCode(c))) expect(`${subject}${text}`).not.toContain(dash);
  });
});
