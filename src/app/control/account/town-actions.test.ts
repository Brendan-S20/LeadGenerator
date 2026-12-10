import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Issue #487: the /account town step's server action. The business and the
 * account come from the session, never from the form; a signed-out visitor and
 * a sample record save nothing. The store is a recording fake: no database.
 */

const state = vi.hoisted(() => ({
  session: { slug: "vandenberg", accountId: "acct_1" } as { slug: string; accountId: string } | null,
  calls: [] as Array<{ fn: "save" | "remove"; slug: string; input: Record<string, unknown> }>,
  result: { kind: "saved" } as { kind: string },
  revalidated: [] as string[],
}));

vi.mock("next/cache", () => ({ revalidatePath: (p: string) => void state.revalidated.push(p) }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw Object.assign(new Error("NEXT_REDIRECT"), { to });
  },
}));
vi.mock("@/app/_lib/accounts/current-session", () => ({ currentSession: async () => state.session }));
vi.mock("@/app/_lib/accounts/town-evidence", () => ({
  saveTownEvidence: async (slug: string, input: Record<string, unknown>) => {
    state.calls.push({ fn: "save", slug, input });
    return state.result;
  },
  removeTownEvidence: async (slug: string, input: Record<string, unknown>) => {
    state.calls.push({ fn: "remove", slug, input });
    return state.result;
  },
}));

const { townEvidenceAction } = await import("./town-actions");

const form = (fields: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
};
const prev = { kind: "idle" } as never;

beforeEach(() => {
  state.session = { slug: "vandenberg", accountId: "acct_1" };
  state.calls = [];
  state.result = { kind: "saved" };
  state.revalidated = [];
});

describe("townEvidenceAction", () => {
  it("takes the business and account from the session, ignoring any the form carries", async () => {
    await townEvidenceAction(prev, form({ town: "Harper Woods", job: "j", detail: "d", review: "r", author: "A.", rating: "5", slug: "someone-else", accountId: "acct_evil", attest: "on" }));
    expect(state.calls).toHaveLength(1);
    expect(state.calls[0]).toMatchObject({ fn: "save", slug: "vandenberg", input: { accountId: "acct_1", town: "Harper Woods", attested: true } });
    expect(state.calls[0]!.input).not.toHaveProperty("slug");
    expect(state.revalidated).toEqual(["/account"]);
  });

  it("an unticked attestation is not attested", async () => {
    await townEvidenceAction(prev, form({ town: "Harper Woods", job: "j" }));
    expect(state.calls[0]!.input.attested).toBe(false);
  });

  it("the remove intent removes and saves nothing", async () => {
    state.result = { kind: "removed" };
    await townEvidenceAction(prev, form({ town: "Harper Woods", intent: "remove" }));
    expect(state.calls.map((c) => c.fn)).toEqual(["remove"]);
    expect(state.calls[0]).toMatchObject({ slug: "vandenberg", input: { accountId: "acct_1" } });
  });

  it("an error result is handed back to the form and the page is not revalidated", async () => {
    state.result = { kind: "error" };
    expect(await townEvidenceAction(prev, form({ town: "Harper Woods" }))).toEqual({ kind: "error" });
    expect(state.revalidated).toEqual([]);
  });

  it("a signed-out visitor is sent to sign in and nothing is saved or removed", async () => {
    state.session = null;
    for (const intent of ["save", "remove"]) {
      await expect(townEvidenceAction(prev, form({ town: "Harper Woods", intent }))).rejects.toMatchObject({ to: "/account?error=signed_out" });
    }
    expect(state.calls).toEqual([]);
  });

  it("a sample record is refused before anything is saved or removed", async () => {
    state.session = { slug: "tessaloma-plumbing", accountId: "acct_1" };
    for (const intent of ["save", "remove"]) {
      await expect(townEvidenceAction(prev, form({ town: "Harper Woods", intent }))).rejects.toMatchObject({ name: "SampleRecordRefusal" });
    }
    expect(state.calls).toEqual([]);
  });
});
