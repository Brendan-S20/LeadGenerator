import { describe, expect, it } from "vitest";
import { fakeCommandService } from "@/lib/providers/db/command-service-fake";
import type { PublishEventRow, PublishReviewRow } from "@/lib/providers/db";
import type { EmailMessage as Mail } from "@/lib/providers/email";
import { sendProblemOf } from "@/lib/providers/email/validate";
import type { TransactionalEmail } from "@/lib/providers/types";
import { changeLines, closeRefresh, emailRefresh, refreshQueue, REFRESH_INTERVAL_DAYS } from "./refresh";

/** Issue #70, acceptance 1: /ops lists Command tenants due for a refresh, and a refresh closes only after the owner's review. */

const T0 = new Date("2026-11-02T15:00:00.000Z");
const DAY = 24 * 60 * 60 * 1000;
const ago = (days: number) => new Date(T0.getTime() - days * DAY).toISOString();

const table = () => fakeCommandService({ tenantOrThrow: (_op, s) => ({ id: s }), tenantBySlug: (s) => ({ id: s }), slugOf: (id) => id }).commandService;
const review = (at: string): PublishReviewRow => ({ slug: "a", accountId: "acct", ownerEmail: "o@a.example", siteRef: "v2", pagesSha256: "x", paths: ["/"], confirmedAt: at });

describe("the refresh queue", () => {
  it("lists only Command tenants on a live plan, open first, then by due day, from the plan start or the last refresh", () => {
    const rows = refreshQueue(
      [
        { slug: "new-command", state: "active", tier: "command", startedAt: ago(10) },
        { slug: "old-command", state: "past_due", tier: "command", startedAt: ago(200) },
        { slug: "soon-command", state: "active", tier: "command", startedAt: ago(80) },
        { slug: "busy-command", state: "active", tier: "command", startedAt: ago(300) },
        { slug: "growth", state: "active", tier: "growth", startedAt: ago(300) },
        { slug: "gone", state: "canceled", tier: "command", startedAt: ago(300) },
      ],
      [
        { id: "r1", slug: "busy-command", seasonNote: "Fall", startedBy: "ops:1", startedAt: ago(2), changes: null, closedAt: null, emailedAt: null },
        { id: "r0", slug: "new-command", seasonNote: "x", startedBy: "ops:1", startedAt: ago(5), changes: "Hours", closedAt: ago(4), emailedAt: ago(4) },
      ],
      T0,
    );
    expect(rows.map((r) => [r.slug, r.status])).toEqual([
      ["busy-command", "open"],
      ["old-command", "overdue"],
      ["soon-command", "due"],
      ["new-command", "upcoming"],
    ]);
    expect(rows.find((r) => r.slug === "new-command")!.dueAt).toBe(new Date(T0.getTime() + (REFRESH_INTERVAL_DAYS - 5) * DAY).toISOString());
  });

  it("reads the change list one line each, without dashes or blanks", () => {
    expect(changeLines("- Spring hours\n\n * New photo of the crew \r\nGutter guards first")).toEqual(["Spring hours", "New photo of the crew", "Gutter guards first"]);
  });
});

describe("closing and emailing a refresh", () => {
  it("refuses to close until the owner confirmed a review after the start, and a live site published after it", async () => {
    const t = table();
    const r = await t.startRefresh("a", { seasonNote: "Spring", by: "ops:1", at: new Date(ago(3)) });
    const base = { table: t, live: async () => false, latestPublish: async () => null as PublishEventRow | null };
    expect(await closeRefresh("a", r.id, { changes: "Hours", at: T0 }, { ...base, latestReview: async () => null })).toEqual({ ok: false, reason: "no_review" });
    expect(await closeRefresh("a", r.id, { changes: "Hours", at: T0 }, { ...base, latestReview: async () => review(ago(4)) })).toEqual({ ok: false, reason: "no_review" });
    const live = { ...base, live: async () => true, latestReview: async () => review(ago(1)) };
    expect(await closeRefresh("a", r.id, { changes: "Hours", at: T0 }, { ...live, latestPublish: async () => null })).toEqual({ ok: false, reason: "no_review" });
    expect(await closeRefresh("a", r.id, { changes: "  \n- ", at: T0 }, live)).toEqual({ ok: false, reason: "invalid" });
    expect(await closeRefresh("a", r.id, { changes: "Hours \u2014 shorter", at: T0 }, live)).toEqual({ ok: false, reason: "style" });
    const published: PublishEventRow = { slug: "a", action: "publish", result: "live", actor: "owner:acct", siteRef: "v2", rules: [], at: ago(1) };
    expect(await closeRefresh("a", r.id, { changes: "- Spring hours\n- Gutter guards first", at: T0 }, { ...live, latestPublish: async () => published })).toEqual({ ok: true });
    expect((await t.listRefreshes("a"))[0]!.changes).toBe("Spring hours\nGutter guards first");
  });

  it("emails the owner once, from the support address, only with the flag on and a sender", async () => {
    const t = table();
    const r = await t.startRefresh("a", { seasonNote: "Spring", by: "ops:1", at: new Date(ago(3)) });
    await t.closeRefresh("a", r.id, { changes: "Spring hours\nGutter guards first", at: T0 });
    const sent: Mail[] = [];
    const email: TransactionalEmail = {
      kind: "transactional",
      async send(m) {
        const problem = sendProblemOf(m, {});
        if (problem) throw new Error(problem.message);
        sent.push(m);
      },
    };
    const party = { businessName: "Alpha Roofing", ownerEmail: "owner@alpha.example", siteUrl: "https://alpha-roofing.customerready.app/?k=t" };
    expect(await emailRefresh("a", r.id, party, { table: t, email, enabled: false })).toEqual({ ok: false, reason: "flag_off" });
    expect(await emailRefresh("a", r.id, party, { table: t, email: null, enabled: true })).toEqual({ ok: false, reason: "no_sender" });
    expect(await emailRefresh("a", r.id, party, { table: t, email, enabled: true, now: T0 })).toEqual({ ok: true });
    expect(await emailRefresh("a", r.id, party, { table: t, email, enabled: true, now: T0 })).toEqual({ ok: false, reason: "not_closed" });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ to: "owner@alpha.example", template: "quarterly_refresh" });
    const text = (sent[0] as Extract<Mail, { template: "quarterly_refresh" }>).data.text;
    expect(text).toContain("- Spring hours\n- Gutter guards first");
    expect(text).toContain(party.siteUrl);
  });
});
