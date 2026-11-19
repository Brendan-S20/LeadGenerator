import { afterEach, describe, expect, it } from "vitest";
import { inMemoryLeadStore, installLeadStore, type LeadInsert } from "./store";
import { deleteOwnerRequest, ownerRequests, ownerRequestsCsv, ownerRequestsVisible, setOwnerNotRequest } from "./owner";
import { runRequesterCli } from "./requester-cli";

/**
 * The owner's own requests on /account (compliance ll2 condition 5, INV-27;
 * ll3b P9 and P12 rest on it): the list, delete one (real deletion), mark as
 * not a request (ADR-0028 decision 8), and a CSV of all of them. Every call is
 * keyed by the signed-in owner's slug, so one owner never reaches another's.
 * And the operator's requester-deletion CLI, which prints counts only.
 */

const at = (iso: string) => new Date(iso);
const lead = (patch: Partial<LeadInsert> = {}): LeadInsert => ({
  pack: "trades_replacement",
  formVersion: "a".repeat(64),
  name: "Ana Ruiz",
  phone: "(616) 555-0142",
  email: "ana@example.com",
  message: "Leak over the kitchen",
  extra: { town_or_zip: "49503" },
  receivedAt: at("2026-10-01T12:00:00Z"),
  ...patch,
});

afterEach(() => installLeadStore(null));

describe("the owner's requests", () => {
  it("lists only this tenant's requests, newest first, with every field the visitor gave", async () => {
    const s = inMemoryLeadStore();
    await s.insert("tenant-a", lead({ receivedAt: at("2026-10-01T12:00:00Z") }));
    await s.insert("tenant-a", lead({ name: "Bo", receivedAt: at("2026-10-02T12:00:00Z") }));
    await s.insert("tenant-b", lead({ name: "Other" }));
    const rows = await ownerRequests("tenant-a", s);
    expect(rows?.map((r) => r.name)).toEqual(["Bo", "Ana Ruiz"]);
    expect(rows?.[1]).toMatchObject({ phone: "(616) 555-0142", email: "ana@example.com", message: "Leak over the kitchen", extra: { town_or_zip: "49503" }, notRequest: false });
    expect(await ownerRequests("tenant-c", s)).toEqual([]);
  });

  it("delete one is real deletion, and only for the owner's own tenant", async () => {
    const s = inMemoryLeadStore();
    await s.insert("tenant-a", lead());
    await s.insert("tenant-b", lead());
    const [a] = (await ownerRequests("tenant-a", s))!;
    const [b] = (await ownerRequests("tenant-b", s))!;
    expect(await deleteOwnerRequest("tenant-a", b!.id, s)).toBe(false);
    expect(s.rows()).toHaveLength(2);
    expect(await deleteOwnerRequest("tenant-a", a!.id, s)).toBe(true);
    expect(s.rows().map((r) => r.slug)).toEqual(["tenant-b"]);
  });

  it("mark not a request, and undo it; it leaves the count", async () => {
    const s = inMemoryLeadStore();
    await s.insert("tenant-a", lead());
    const [a] = (await ownerRequests("tenant-a", s))!;
    const range = { from: at("2026-09-01T00:00:00Z"), to: at("2026-11-01T00:00:00Z") };
    expect(await setOwnerNotRequest("tenant-a", a!.id, true, s)).toBe(true);
    expect(await s.countForTenant("tenant-a", range)).toBe(0);
    expect((await ownerRequests("tenant-a", s))?.[0]?.notRequest).toBe(true);
    expect(await setOwnerNotRequest("tenant-b", a!.id, false, s)).toBe(false);
    expect(await setOwnerNotRequest("tenant-a", a!.id, false, s)).toBe(true);
    expect(await s.countForTenant("tenant-a", range)).toBe(1);
  });

  it("CSV: a header, one row each, quoted, and no cell a spreadsheet would run as a formula", async () => {
    const s = inMemoryLeadStore();
    await s.insert("tenant-a", lead({ name: '=HYPERLINK("http://evil.example")', message: 'two\nlines, "quoted"' }));
    const csv = await ownerRequestsCsv("tenant-a", s);
    const lines = csv!.split("\r\n");
    expect(lines[0]).toBe("Received (UTC),Name,Phone,Email,What they need,Town or ZIP,Year make and model,Not a request,Garment,Quantity,Sizes,Colors,Needed by,Artwork files");
    expect(csv).toContain(`"'=HYPERLINK(""http://evil.example"")"`);
    expect(csv).toContain('"two\nlines, ""quoted"""');
    expect(csv).not.toContain("tenant-b");
  });

  it("is unavailable, not empty, on a store without the owner methods (the Db.siteLeads join point)", async () => {
    const full = inMemoryLeadStore();
    const { listForTenant: _l, deleteForTenant: _d, setNotRequest: _n, deleteForRequester: _r, ...countsOnly } = full;
    expect(await ownerRequests("tenant-a", countsOnly)).toBeNull();
    expect(await ownerRequestsCsv("tenant-a", countsOnly)).toBeNull();
    expect(await deleteOwnerRequest("tenant-a", "x", countsOnly)).toBe(false);
  });

  it("visible with the switch on and a published site, as the count is", () => {
    const sub = { publishedAt: "2026-09-15T00:00:00Z" };
    expect(ownerRequestsVisible(sub, {}, true)).toBe(false);
    expect(ownerRequestsVisible(sub, { LEAD_FORM_ENABLED: "true", LEAD_FORM_SECRET: "k".repeat(40) }, true)).toBe(true);
    expect(ownerRequestsVisible({ publishedAt: null }, { LEAD_FORM_ENABLED: "true", LEAD_FORM_SECRET: "k".repeat(40) }, true)).toBe(false);
    expect(ownerRequestsVisible(sub, { LEAD_FORM_ENABLED: "true", LEAD_FORM_SECRET: "k".repeat(40) }, false)).toBe(false);
  });
});

describe("the requester-deletion CLI (operator)", () => {
  const harness = () => {
    const out: string[] = [];
    const err: string[] = [];
    return { out, err, io: { out: (l: string) => out.push(l), err: (l: string) => err.push(l) } };
  };

  it("deletes a requester's requests on one tenant by phone or email, printing counts only", async () => {
    const s = inMemoryLeadStore();
    await s.insert("tenant-a", lead());
    await s.insert("tenant-a", lead({ phone: "616.555.0142", email: null }));
    await s.insert("tenant-a", lead({ name: "Someone else", phone: "6165550199", email: "other@example.com" }));
    await s.insert("tenant-b", lead());
    const h = harness();
    expect(await runRequesterCli(["delete", "--slug", "tenant-a", "--phone", "616-555-0142"], h.io, { store: s })).toBe(0);
    expect(h.out).toEqual(["deleted 2 requests for tenant-a"]);
    expect(h.out.join("\n")).not.toMatch(/Ana|555|example/);
    expect(s.rows().map((r) => r.slug).sort()).toEqual(["tenant-a", "tenant-b"]);
    const byEmail = harness();
    expect(await runRequesterCli(["delete", "--slug", "tenant-b", "--email", "ANA@example.com"], byEmail.io, { store: s })).toBe(0);
    expect(byEmail.out).toEqual(["deleted 1 request for tenant-b"]);
  });

  it("refuses without a slug or a match, and reports a store without the method as unavailable", async () => {
    const s = inMemoryLeadStore();
    const h = harness();
    expect(await runRequesterCli(["delete", "--phone", "6165550142"], h.io, { store: s })).toBe(1);
    expect(await runRequesterCli(["delete", "--slug", "tenant-a"], h.io, { store: s })).toBe(1);
    expect(await runRequesterCli(["delete", "--slug", "tenant-a", "--phone", "12"], h.io, { store: s })).toBe(1);
    expect(await runRequesterCli(["delete", "--slug", "tenant-a", "--phone", "6165550142"], h.io, { store: null })).toBe(4);
  });
});
