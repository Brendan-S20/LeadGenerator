import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { filesMagicLinkUseStore } from "@/app/_lib/accounts/magic-link-use";
import { takeSlots } from "@/app/_lib/accounts/throttle";
import { NOT_SENT_MARKER, SENT_MARKER } from "@/app/_lib/leads/copy";
import { deliverLead, type LeadDeliveryDeps } from "@/app/_lib/leads/delivery";
import type { LeadFormState } from "@/app/_lib/leads/eligibility";
import { handleLeadPost, type LeadPostDeps } from "@/app/_lib/leads/handler";
import { ownerRequests, ownerRequestsCsv, deleteOwnerRequest } from "@/app/_lib/leads/owner";
import { inMemoryLeadStore } from "@/app/_lib/leads/store";
import { issueLeadToken } from "@/app/_lib/leads/token";
import type { EmailMessage } from "@/lib/providers/email";
import { leadReceivedProblemOf } from "@/lib/providers/email/validate";
import { memoryCustomOrderFileStore, type CustomOrderFileStore } from "@/lib/providers/db/custom-order-files";
import type { TransactionalEmail } from "@/lib/providers/types";
import { CUSTOM_ORDER_MAX_BODY_BYTES, CUSTOM_ORDER_MAX_FILE_BYTES } from "@/lib/schemas/custom-order";
import { LEAD_HONEYPOT_FIELD, LEAD_TOKEN_FIELD } from "@/lib/schemas/lead";
import { customOrderEligibilityDeps, handleCustomOrderPost, type CustomOrderPostDeps } from "./custom-order-handler";
import { ownerFileResponse, ownerFilesByLead } from "./custom-order-owner";

/**
 * Issue #178, the done-when list: a request with two artwork files reaches the
 * owner's list and the owner's email; a wrong type or an over-cap file is
 * refused with nothing stored; another tenant cannot read the files. Plus the
 * quote form's contract carried over: 404 before the body while off, same
 * origin, the bot traps, and "sent" only after both the row and the files are
 * stored.
 */

const SECRET = "k".repeat(40);
const SLUG = "harbor-threads";
const OTHER = "other-print-co";
const T0 = new Date("2026-11-11T15:00:00Z");
const LATER = new Date(T0.getTime() + 60_000);

const PNG = (n = 64) => {
  const b = new Uint8Array(n);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return b;
};
const PDF = (body = "1 0 obj << /Type /Catalog >> endobj") => new TextEncoder().encode(`%PDF-1.7\n${body}\n%%EOF`);

function harness(opts: { on?: boolean; pack?: string; files?: CustomOrderFileStore | null; failFiles?: boolean } = {}) {
  const store = inMemoryLeadStore();
  const files =
    opts.files === undefined
      ? memoryCustomOrderFileStore((slug, id) => store.rows().some((r) => r.slug === slug && r.id === id))
      : opts.files;
  const filesUsed: CustomOrderFileStore | null =
    files && opts.failFiles
      ? {
          ...files,
          insertFiles: async () => {
            throw new Error("boom");
          },
        }
      : files;
  const throttle = filesMagicLinkUseStore(mkdtempSync(join(tmpdir(), "nl-custom-order-throttle-")));
  const scheduled: Array<() => Promise<void>> = [];
  let stateReads = 0;
  const state = (): LeadFormState => ({
    live: true,
    slug: SLUG,
    pack: (opts.pack ?? "apparel_print") as "apparel_print",
    fields: ["name", "phone", "email", "message"],
    secret: SECRET,
    store,
  });
  const deps: CustomOrderPostDeps = {
    on: opts.on ?? true,
    state: async () => {
      stateReads += 1;
      return state();
    },
    files: () => filesUsed,
    now: () => LATER,
    throttle: (rules) => takeSlots(rules, { now: LATER, store: throttle }),
    business: async () => ({ name: "Harbor Threads", phone: "(616) 555-0190" }),
    log: () => undefined,
    noticeVersion: () => "n".repeat(64),
    schedule: (task) => {
      scheduled.push(task);
    },
    deliver: async () => undefined,
  };
  return { store, files, deps, scheduled, reads: () => stateReads };
}

function form(patch: Record<string, string> = {}, files: Array<{ bytes: Uint8Array; name: string; type?: string }> = []): FormData {
  const f = new FormData();
  const fields: Record<string, string> = {
    [LEAD_TOKEN_FIELD]: issueLeadToken(SLUG, SECRET, T0),
    [LEAD_HONEYPOT_FIELD]: "",
    name: "Dana Kowalski",
    phone: "(616) 555-0177",
    email: "dana@example.com",
    message: "Left chest logo, names on the back.",
    garment: "Hoodies",
    quantity: "24",
    sizes: "8 M, 10 L, 6 XL",
    colors: "Navy, white ink",
    due_date: "2026-12-05",
    ...patch,
  };
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  for (const file of files) f.append("artwork", new Blob([new Uint8Array(file.bytes)], { type: file.type ?? "" }), file.name);
  return f;
}

async function post(body: FormData | string, headers: Record<string, string> = {}): Promise<Request> {
  // Serialize the multipart body once, so its content-type carries the boundary.
  const encoded = typeof body === "string" ? new Response(body) : new Response(body);
  const type = typeof body === "string" ? "application/x-www-form-urlencoded" : (encoded.headers.get("content-type") as string);
  const bytes = new Uint8Array(await encoded.arrayBuffer());
  return new Request(`http://${SLUG}.customerready.app/_lead/custom-order`, {
    method: "POST",
    body: bytes,
    headers: {
      host: `${SLUG}.customerready.app`,
      origin: `http://${SLUG}.customerready.app`,
      "content-type": type,
      "content-length": String(bytes.byteLength),
      "x-northlight-slug": SLUG,
      "x-forwarded-for": "203.0.113.20",
      ...headers,
    },
  });
}

describe("POST /_lead/custom-order: refused before the body", () => {
  it("404 while custom orders are off, without reading the tenant's state", async () => {
    const h = harness({ on: false });
    const res = await handleCustomOrderPost(await post(form()), h.deps);
    expect(res.status).toBe(404);
    expect(h.reads()).toBe(0);
    expect(h.store.rows()).toHaveLength(0);
  });

  it("404 with no artwork store wired (0063 unapplied)", async () => {
    const h = harness({ files: null });
    expect((await handleCustomOrderPost(await post(form()), h.deps)).status).toBe(404);
    expect(h.reads()).toBe(0);
  });

  it("404 for a live form whose pack is not apparel_print", async () => {
    const h = harness({ pack: "trades_replacement" });
    expect((await handleCustomOrderPost(await post(form()), h.deps)).status).toBe(404);
  });

  it("404 from another origin", async () => {
    const h = harness();
    expect((await handleCustomOrderPost(await post(form(), { origin: "https://evil.example" }), h.deps)).status).toBe(404);
    expect(h.store.rows()).toHaveLength(0);
  });

  it("eligibility for the custom form: the base fields on apparel_print, no form on any other pack", () => {
    const deps = customOrderEligibilityDeps({ fieldsFor: () => ["name"] } as never);
    expect(deps.fieldsFor("apparel_print", undefined)).toEqual(["name", "phone", "email", "message"]);
    expect(deps.fieldsFor("trades_replacement", undefined)).toBeNull();
    expect(deps.fieldsFor(null, undefined)).toBeNull();
  });
});

describe("POST /_lead/custom-order: a request with two artwork files", () => {
  it("is stored, listed for its owner with both files, and the owner's email passes the gate", async () => {
    const h = harness();
    const res = await handleCustomOrderPost(
      await post(form({}, [
        { bytes: PNG(2048), name: "logo.png", type: "image/png" },
        { bytes: PDF(), name: "back print.pdf", type: "application/pdf" },
      ])),
      h.deps,
    );
    expect(res.status).toBe(200);
    expect(await res.text()).toContain(SENT_MARKER);

    const [row] = h.store.rows();
    expect(row?.pack).toBe("apparel_print");
    expect(row?.message).toBe("Left chest logo, names on the back.");
    expect(row?.extra).toEqual({ garment: "Hoodies", quantity: "24", sizes: "8 M, 10 L, 6 XL", colors: "Navy, white ink", due_date: "2026-12-05", artwork_files: "2" });
    expect(row?.formVersion).toMatch(/^[0-9a-f]{64}$/);

    // The owner's list (/account) and its files.
    const list = await ownerRequests(SLUG, h.store);
    expect(list).toHaveLength(1);
    const byLead = await ownerFilesByLead(SLUG, h.files);
    expect(byLead?.[row!.id]?.map((f) => [f.filename, f.contentType, f.position])).toEqual([
      ["logo.png", "image/png", 0],
      ["back print.pdf", "application/pdf", 1],
    ]);
    const csv = await ownerRequestsCsv(SLUG, h.store);
    expect(csv).toContain('"Hoodies","24","8 M, 10 L, 6 XL","Navy, white ink","2026-12-05","2"');

    // The owner's email: the first attempt runs after the response.
    expect(h.scheduled).toHaveLength(1);
    const sent: EmailMessage[] = [];
    const sender: TransactionalEmail = { kind: "transactional", send: async (m) => void sent.push(m) };
    const deliveryDeps: LeadDeliveryDeps = {
      store: h.store,
      ownerAddress: async () => "owner@example.com",
      businessName: async () => "Harbor Threads",
      sender: () => sender,
      accountUrl: () => "https://customerready.app/account",
      now: () => LATER,
      log: () => undefined,
    };
    expect(await deliverLead(SLUG, row!.id, deliveryDeps)).toBe("sent");
    expect(sent).toHaveLength(1);
    const message = sent[0]!;
    expect(message.to).toBe("owner@example.com");
    expect(message.template === "lead_received" && leadReceivedProblemOf(message)).toBeNull();
    const text = message.template === "lead_received" ? message.data.text : "";
    expect(text).toContain("Garment: Hoodies");
    expect(text).toContain("Quantity: 24");
    expect(text).toContain("Needed by: 2026-12-05");
    expect(text).toContain("Artwork files: 2");
    // File names are the buyer's words too; they stay in the account.
    expect(text).not.toContain("logo.png");
  });

  it("deleting the request deletes its files (0063's cascade, mirrored)", async () => {
    const h = harness();
    await handleCustomOrderPost(await post(form({}, [{ bytes: PNG(), name: "a.png" }])), h.deps);
    const id = h.store.rows()[0]!.id;
    expect(await ownerFilesByLead(SLUG, h.files)).not.toEqual({});
    expect(await deleteOwnerRequest(SLUG, id, h.store)).toBe(true);
    expect(await ownerFilesByLead(SLUG, h.files)).toEqual({});
  });

  it("a request with no artwork is still a request, with a count of 0", async () => {
    const h = harness();
    expect((await handleCustomOrderPost(await post(form()), h.deps)).status).toBe(200);
    expect(h.store.rows()[0]?.extra.artwork_files).toBe("0");
  });

  it("when the files cannot be stored, the request is withdrawn and the visitor told it was not sent", async () => {
    const h = harness({ failFiles: true });
    const res = await handleCustomOrderPost(await post(form({}, [{ bytes: PNG(), name: "a.png" }])), h.deps);
    expect(res.status).toBe(503);
    expect(await res.text()).toContain(NOT_SENT_MARKER);
    expect(h.store.rows()).toHaveLength(0);
    expect(h.scheduled).toHaveLength(0);
  });
});

describe("POST /_lead/custom-order: refused files store nothing", () => {
  const refused = async (files: Array<{ bytes: Uint8Array; name: string; type?: string }>, status = 422) => {
    const h = harness();
    const res = await handleCustomOrderPost(await post(form({}, files)), h.deps);
    expect(res.status).toBe(status);
    expect(await res.text()).toContain(NOT_SENT_MARKER);
    expect(h.store.rows()).toHaveLength(0);
    expect(await ownerFilesByLead(SLUG, h.files)).toEqual({});
  };

  it("a file whose bytes are not PNG, JPEG or PDF, whatever its name says", async () => {
    await refused([{ bytes: new TextEncoder().encode("<svg onload=alert(1)>"), name: "logo.png", type: "image/png" }]);
    await refused([{ bytes: new TextEncoder().encode("MZ executable"), name: "logo.pdf", type: "application/pdf" }]);
  });

  it("a real PNG named as something else, or declared as another type", async () => {
    await refused([{ bytes: PNG(), name: "logo.svg" }]);
    await refused([{ bytes: PNG(), name: "logo.png", type: "image/svg+xml" }]);
  });

  it("a PDF that names a script or launch action", async () => {
    await refused([{ bytes: PDF("<< /OpenAction << /S /JavaScript /JS (app.alert(1)) >> >>"), name: "art.pdf" }]);
  });

  it("a file over the 3 MB cap", async () => {
    await refused([{ bytes: PNG(CUSTOM_ORDER_MAX_FILE_BYTES + 1), name: "big.png", type: "image/png" }]);
  });

  it("a fifth file", async () => {
    await refused(Array.from({ length: 5 }, (_, i) => ({ bytes: PNG(), name: `f${i}.png` })));
  });

  it("a body over the 4 MB cap, before it is parsed", async () => {
    const h = harness();
    const files = [0, 1].map((i) => ({ bytes: PNG(CUSTOM_ORDER_MAX_BODY_BYTES / 2), name: `half${i}.png` }));
    const res = await handleCustomOrderPost(await post(form({}, files)), h.deps);
    expect(res.status).toBe(413);
    expect(h.store.rows()).toHaveLength(0);
  });

  it("a urlencoded post", async () => {
    const h = harness();
    expect((await handleCustomOrderPost(await post("name=a"), h.deps)).status).toBe(413);
  });

  it("bad fields: no garment, a quantity of 0, a past due date", async () => {
    for (const patch of <Record<string, string>[]>[{ garment: "" }, { quantity: "0" }, { quantity: "12.5" }, { due_date: "2025-01-01" }, { due_date: "2026-02-30" }, { phone: "" }]) {
      const h = harness();
      const res = await handleCustomOrderPost(await post(form(patch)), h.deps);
      expect(res.status, JSON.stringify(patch)).toBe(422);
      expect(h.store.rows()).toHaveLength(0);
    }
  });

  it("the honeypot and a forged time-trap token", async () => {
    for (const patch of <Record<string, string>[]>[{ [LEAD_HONEYPOT_FIELD]: "x" }, { [LEAD_TOKEN_FIELD]: issueLeadToken(SLUG, "z".repeat(40), T0) }, { [LEAD_TOKEN_FIELD]: issueLeadToken(SLUG, SECRET, LATER) }]) {
      const h = harness();
      const res = await handleCustomOrderPost(await post(form(patch)), h.deps);
      expect(res.status).toBe(400);
      expect(h.store.rows()).toHaveLength(0);
    }
  });
});

describe("#908: a rejected order request is charged to the rejected allowance only", () => {
  const bad = () => post(form({ phone: "abc" }));
  const badFile = () => post(form({}, [{ bytes: PNG(), name: "logo.svg" }]));
  const elsewhere = { "x-forwarded-for": "198.51.100.4" };

  /** The quote form over the same throttle store, for the same tenant and visitor. */
  const quote = async (h: ReturnType<typeof harness>, phone: string) => {
    const state = await h.deps.state(SLUG);
    const deps: LeadPostDeps = {
      state: async () => state,
      now: h.deps.now,
      throttle: h.deps.throttle,
      business: h.deps.business,
      log: () => undefined,
      noticeVersion: () => "n".repeat(64),
      schedule: () => undefined,
      deliver: async () => undefined,
    };
    const body = new URLSearchParams({ [LEAD_TOKEN_FIELD]: issueLeadToken(SLUG, SECRET, T0), name: "Dana Kowalski", phone }).toString();
    return handleLeadPost(await post(body, {}), deps);
  };

  it("bad fields and bad files use up nothing: the corrected send is stored", async () => {
    const h = harness();
    for (const req of [bad, badFile, bad, badFile]) expect((await handleCustomOrderPost(await req(), h.deps)).status).toBe(422);
    expect((await handleCustomOrderPost(await post(form()), h.deps)).status).toBe(200);
    expect(h.store.rows()).toHaveLength(1);
  });

  it("10 an hour per visitor, counted across both forms, and the 3 real sends are left alone", async () => {
    const h = harness();
    const lines: string[] = [];
    const deps = { ...h.deps, log: (line: string) => lines.push(line) };
    for (let i = 0; i < 5; i += 1) expect((await quote(h, "abc")).status, `quote ${i}`).toBe(422);
    for (let i = 0; i < 5; i += 1) expect((await handleCustomOrderPost(await bad(), deps)).status, `order ${i}`).toBe(422);
    expect(lines).toEqual([]);
    expect((await handleCustomOrderPost(await bad(), deps)).status).toBe(429);
    expect(lines).toEqual(["[custom-order] cap reached (rejected); nothing stored"]);
    expect((await handleCustomOrderPost(await badFile(), deps)).status).toBe(429);
    expect((await quote(h, "abc")).status).toBe(429);
    expect((await handleCustomOrderPost(await post(form({ phone: "abc" }), elsewhere), deps)).status).toBe(422);
    for (let i = 0; i < 3; i += 1) expect((await handleCustomOrderPost(await post(form()), deps)).status).toBe(200);
    expect((await handleCustomOrderPost(await post(form()), deps)).status).toBe(429);
    expect(h.store.rows()).toHaveLength(3);
  });

  it("rejected sends do not use up the business's 30 a day", async () => {
    const h = harness();
    const from = (i: number) => ({ "x-forwarded-for": `198.51.100.${i}` });
    for (let i = 0; i < 40; i += 1) await handleCustomOrderPost(await post(form({ garment: "" }), from(i)), h.deps);
    for (let i = 0; i < 30; i += 1) expect((await handleCustomOrderPost(await post(form(), from(i)), h.deps)).status, String(i)).toBe(200);
    expect((await handleCustomOrderPost(await post(form(), from(200)), h.deps)).status).toBe(429);
  });

  it("values at their limits are still accepted", async () => {
    const h = harness();
    const patch = { name: "n".repeat(100), phone: "1".repeat(32), message: "m".repeat(1000), garment: "g".repeat(80), quantity: "10000", sizes: "s".repeat(120), colors: "c".repeat(120) };
    expect((await handleCustomOrderPost(await post(form(patch)), h.deps)).status).toBe(200);
  });

  it.each([
    ["name", "n".repeat(500_000)],
    ["phone", "1" + " ".repeat(500_000) + "!"],
    ["email", "a@" + ".".repeat(500_000) + "@"],
    ["message", "m".repeat(500_000)],
    ["garment", "g \u0000".repeat(150_000)],
    ["quantity", "9".repeat(500_000)],
    ["sizes", " x".repeat(250_000)],
    ["colors", "\u{1F600}".repeat(150_000)],
    ["due_date", "2026-".repeat(100_000)],
  ])("refuses a huge hostile %s: nothing stored, nothing logged from it, no long value in the base patterns", async (key, value) => {
    const h = harness();
    const keys: string[] = [];
    const lines: string[] = [];
    const deps: CustomOrderPostDeps = {
      ...h.deps,
      log: (line) => lines.push(line),
      throttle: (rules) => {
        keys.push(...rules.map((r) => r.key.split(":").slice(0, 2).join(":")));
        return h.deps.throttle(rules);
      },
    };
    const req = await post(form({ [key]: value }));
    const test = vi.spyOn(RegExp.prototype, "test");
    let seen: number[] = [];
    let status = 0;
    try {
      status = (await handleCustomOrderPost(req, deps)).status;
      if (key === "phone" || key === "email") seen = test.mock.calls.map(([input]) => String(input).length);
    } finally {
      test.mockRestore();
    }
    expect(status).toBe(422);
    expect(Math.max(0, ...seen)).toBeLessThan(1000);
    expect(keys).toEqual(["lead:rejected"]);
    expect(lines).toEqual([]);
    expect(h.store.rows()).toHaveLength(0);
  });

  it("a field sent as a file, a huge file name and a huge active PDF are refused the same way", async () => {
    const h = harness();
    const asFile = form();
    asFile.set("quantity", new Blob(["24"]), "q.txt");
    const cases = [
      asFile,
      form({}, [{ bytes: PNG(), name: `${"../".repeat(100_000)}x.svg` }]),
      form({}, [{ bytes: PDF(`${"/J ".repeat(500_000)}/JavaScript`), name: "a.pdf" }]),
    ];
    for (const body of cases) expect((await handleCustomOrderPost(await post(body), h.deps)).status).toBe(422);
    expect(h.store.rows()).toHaveLength(0);
    // All three came out of the one allowance: 7 more, then capped.
    for (let i = 0; i < 7; i += 1) expect((await handleCustomOrderPost(await bad(), h.deps)).status).toBe(422);
    expect((await handleCustomOrderPost(await bad(), h.deps)).status).toBe(429);
  });
});

describe("#908: too many files or too long a name is refused before any file is read", () => {
  /** A file name of exactly `length` UTF-16 units, ending .png. */
  const named = (length: number, fill = "a") => `${fill.repeat((length - 4) / fill.length)}.png`;
  const pngs = (count: number) => Array.from({ length: count }, (_, i) => ({ bytes: PNG(), name: `f${i}.png` }));

  /** Sends one request and counts the file reads the handler made. */
  const send = async (h: ReturnType<typeof harness>, files: Array<{ bytes: Uint8Array; name: string }>, lines: string[] = []) => {
    const req = await post(form({}, files));
    const read = vi.spyOn(Blob.prototype, "arrayBuffer");
    try {
      const res = await handleCustomOrderPost(req, { ...h.deps, log: (line) => lines.push(line) });
      return { status: res.status, reads: read.mock.calls.length };
    } finally {
      read.mockRestore();
    }
  };

  it.each([
    ["five files", pngs(5), "too_many_files"],
    ["thousands of tiny files", pngs(3000), "too_many_files"],
    ["a name one over the limit", [{ bytes: PNG(), name: named(256) }], "name_too_long"],
    ["one long name among good files", [...pngs(3), { bytes: PNG(), name: named(100_000) }], "name_too_long"],
  ])("%s: 422, no file read, nothing stored, one rejected slot", async (_, files, reason) => {
    const h = harness();
    const keys: string[] = [];
    const lines: string[] = [];
    const deps = {
      ...h.deps,
      throttle: (rules: Parameters<typeof h.deps.throttle>[0]) => {
        keys.push(...rules.map((r) => r.key.split(":").slice(0, 2).join(":")));
        return h.deps.throttle(rules);
      },
    };
    expect(await send({ ...h, deps }, files, lines)).toEqual({ status: 422, reads: 0 });
    expect(keys).toEqual(["lead:rejected"]);
    expect(lines).toEqual([`[custom-order] files refused (${reason}); nothing stored`]);
    expect(h.store.rows()).toHaveLength(0);
  });

  it("exactly 4 files, with an empty file input beside them, are accepted and read", async () => {
    const h = harness();
    const sent = await send(h, [...pngs(4), { bytes: new Uint8Array(), name: "" }]);
    expect(sent.status).toBe(200);
    expect(sent.reads).toBeGreaterThanOrEqual(4);
  });

  it.each([
    ["plain", "a"],
    ["two units a character", "\u{1F600}"],
  ])("a name exactly at the limit is accepted and stored cut to the column (%s)", async (_, fill) => {
    const h = harness();
    const name = named(256 - (fill.length === 2 ? 2 : 1), fill);
    const atLimit = fill.length === 2 ? `a${name}` : name;
    expect(atLimit).toHaveLength(255);
    expect((await send(h, [{ bytes: PNG(), name: atLimit }])).status).toBe(200);
    const [stored] = (await ownerFilesByLead(SLUG, h.files))![h.store.rows()[0]!.id]!;
    expect([...stored!.filename].length).toBeLessThanOrEqual(120);
    expect(stored!.filename.endsWith(".png")).toBe(true);
  });

  it("past the rejected allowance a refused file is not logged, only the cap", async () => {
    const h = harness();
    const lines: string[] = [];
    for (let i = 0; i < 10; i += 1) expect((await send(h, pngs(5), lines)).status).toBe(422);
    expect(lines).toHaveLength(10);
    lines.length = 0;
    expect((await send(h, pngs(5), lines)).status).toBe(429);
    expect((await send(h, [{ bytes: PNG(), name: "logo.svg" }], lines)).status).toBe(429);
    expect(lines).toEqual(Array(2).fill("[custom-order] cap reached (rejected); nothing stored"));
  });
});

describe("another tenant cannot read the files", () => {
  it("the owner of another tenant gets a 404 for this tenant's file id; this tenant's owner gets the bytes as a sandboxed download", async () => {
    const h = harness();
    await handleCustomOrderPost(await post(form({}, [{ bytes: PNG(300), name: "logo.png" }])), h.deps);
    const id = h.store.rows()[0]!.id;
    const fileId = (await ownerFilesByLead(SLUG, h.files))![id]![0]!.id;
    const deps = { visible: async () => true, store: h.files };

    expect((await ownerFileResponse(OTHER, fileId, deps)).status).toBe(404);
    expect(await h.files!.readFile(OTHER, fileId)).toBeNull();
    expect((await ownerFilesByLead(OTHER, h.files))).toEqual({});
    expect((await ownerFileResponse(null, fileId, deps)).status).toBe(404);
    expect((await ownerFileResponse(SLUG, fileId, { ...deps, visible: async () => false })).status).toBe(404);
    expect((await ownerFileResponse(SLUG, "../etc/passwd", deps)).status).toBe(404);

    const ok = await ownerFileResponse(SLUG, fileId, deps);
    expect(ok.status).toBe(200);
    expect(ok.headers.get("content-type")).toBe("image/png");
    expect(ok.headers.get("content-disposition")).toMatch(/^attachment; filename="logo.png"/);
    expect(ok.headers.get("content-security-policy")).toContain("sandbox");
    expect(ok.headers.get("x-content-type-options")).toBe("nosniff");
    expect(new Uint8Array(await ok.arrayBuffer())).toEqual(PNG(300));
  });

  it("a file cannot be attached to another tenant's request", async () => {
    const h = harness();
    await handleCustomOrderPost(await post(form()), h.deps);
    const id = h.store.rows()[0]!.id;
    await expect(h.files!.insertFiles(OTHER, id, [{ filename: "x.png", contentType: "image/png", bytes: PNG() }])).rejects.toThrow();
  });
});
