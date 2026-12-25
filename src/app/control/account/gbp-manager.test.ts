import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { SubscriptionRecord } from "@/app/_lib/billing/store";
import { GBP_CONSENT_WORDING } from "@/app/_lib/gbp/consent";
import { MANAGER_DECLINED_LINE, MANAGER_HELD_LINE, MANAGER_MESSAGES, MANAGER_OWNERSHIP_LINE, MANAGER_STATUS_LINE, MANAGER_UNACCEPTED_LINE } from "@/app/_lib/gbp/manager-copy";
import { disconnectManager, recordInviteSent } from "@/app/_lib/gbp/manager";
import { gbpPlanAllows } from "@/app/_lib/gbp/plan";
import { memoryGbpStore } from "@/app/_lib/gbp/store";
import { ownerManagerView, ownerSecondManagerView, type OwnerManagerView } from "@/app/_lib/gbp/views";
import { GbpManagerSection, gbpMessage } from "./gbp-manager";

const noop = async () => undefined;
const EMAIL = "manager@customerready.test";
const render = (view: OwnerManagerView | null, q?: string) =>
  renderToStaticMarkup(createElement(GbpManagerSection, { view, sentAction: noop, removeAction: noop, message: gbpMessage(q) }));
const ready = (over: Partial<Extract<OwnerManagerView, { kind: "ready" }>> = {}): OwnerManagerView => ({
  kind: "ready",
  status: "not_started",
  inviteEmail: EMAIL,
  declineReason: null,
  since: null,
  canConnect: true,
  ...over,
});
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ");

describe("the /account Business Profile manager section", () => {
  it("renders nothing while hidden (GBP_ENABLED false) or with no view", () => {
    expect(render({ kind: "hidden" })).toBe("");
    expect(render(null)).toBe("");
  });

  it("before an invitation: the INV-5 lines, the steps with our address, Google's links, and unticked consent boxes", () => {
    const html = render(ready());
    expect(text(html)).toContain(MANAGER_OWNERSHIP_LINE);
    expect(html).toContain(EMAIL);
    expect(text(html)).toContain("Choose Manager as the access level. Do not choose Owner.");
    expect(html).toContain('href="https://business.google.com/"');
    expect(html).toContain('href="https://support.google.com/business/answer/3403100"');
    expect(html.match(/type="checkbox"/g)).toHaveLength(2);
    expect(html).not.toMatch(/checked/);
    for (const words of Object.values(GBP_CONSENT_WORDING)) expect(text(html)).toContain(words);
    expect(html.includes(String.fromCharCode(0x2014))).toBe(false);
  });

  it("draws no empty list when no permission is offered", () => {
    const html = render(ready({ classes: [] }));
    expect(html).not.toContain("<fieldset");
    expect(text(html)).toContain("I sent the invitation");
  });

  it("shows each status, and a way to take access back", () => {
    expect(text(render(ready({ status: "invited" })))).toContain(MANAGER_STATUS_LINE.invited);
    expect(text(render(ready({ status: "invited" })))).toContain("Cancel my invitation");
    expect(text(render(ready({ status: "pending" })))).toContain(MANAGER_STATUS_LINE.pending);
    const accepted = text(render(ready({ status: "accepted" })));
    expect(accepted).toContain(MANAGER_STATUS_LINE.accepted);
    expect(accepted).toContain("Remove CustomerReady as manager");
    expect(accepted).not.toContain("I sent the invitation");
    expect(text(render(ready({ status: "removing" })))).toContain(MANAGER_STATUS_LINE.removing);
    const removed = text(render(ready({ status: "removed" })));
    expect(removed).toContain(MANAGER_STATUS_LINE.removed);
    expect(removed).toContain("I sent the invitation");
  });

  it("explains an Owner invitation was refused and shows the steps again", () => {
    const html = text(render(ready({ status: "declined", declineReason: "not_manager_role" })));
    expect(html).toContain(MANAGER_DECLINED_LINE.not_manager_role);
    expect(html).toContain("I sent the invitation");
  });

  it("the unavailable view and the result lines come from fixed copy", () => {
    expect(text(render({ kind: "unavailable" }))).toContain("This is not available just now.");
    expect(gbpMessage("sent")).toEqual({ tone: "ok", line: "Thanks. We will look for your invitation." });
    expect(gbpMessage("<script>")).toBeUndefined();
  });
});

describe("issue #474: location 2's own section", () => {
  const second = (view: OwnerManagerView | null) => renderToStaticMarkup(createElement(GbpManagerSection, { view, sentAction: noop, removeAction: noop, location: 2 }));

  it("has its own ids and heading, and both forms say location 2", () => {
    const steps = second(ready());
    expect(steps).toContain('id="gbp-2"');
    expect(text(steps)).toContain("This is for location 2 only.");
    expect(steps).toContain('name="location" value="2"');
    expect(second(ready({ status: "accepted" }))).toContain('name="location" value="2"');
    expect(render(ready({ status: "accepted" }))).toContain('name="location" value="1"');
    expect(second(null)).toBe("");
  });
});

describe("issue #64: what /account says when the plan does not allow a connection", () => {
  const SLUG = "held-roofing";
  type Plan = Pick<SubscriptionRecord, "state" | "tier">;
  const REFUSED: Record<string, Plan> = {
    canceled: { state: "canceled", tier: "growth" },
    Foundation: { state: "active", tier: "foundation" },
    "Foundation past due": { state: "past_due", tier: "foundation" },
    "no subscription record": { state: "none", tier: null },
    claimed: { state: "claimed", tier: null },
  };
  const ALLOWED: Plan = { state: "active", tier: "growth" };

  async function invited(state: "invited" | "pending" | "accepted" | null) {
    const store = memoryGbpStore();
    if (state) {
      const r = await recordInviteSent({ tenantSlug: SLUG, invitedBy: "owner:a", classes: [], allowDraftCopy: true }, { enabled: true, store });
      if (!r.ok) throw new Error(r.reason);
      const accepted = state === "accepted" ? { ref: { accountId: "1", locationId: "2" }, acceptedAt: new Date() } : {};
      if (state !== "invited") await store.updateInvite(r.invite.id, { state, updatedAt: new Date(), ...accepted });
    }
    return store;
  }
  const deps = (store: ReturnType<typeof memoryGbpStore>, plan: Plan) => ({ enabled: true, store, inviteEmail: EMAIL, connectAllowed: gbpPlanAllows(plan), allowDraftCopy: true });
  const page = async (state: Parameters<typeof invited>[0], plan: Plan, q?: string) => text(render(await ownerManagerView(SLUG, deps(await invited(state), plan)), q));

  for (const [name, plan] of Object.entries(REFUSED)) {
    it(`${name}: an open invitation is not shown as waiting or being accepted`, async () => {
      for (const state of ["invited", "pending"] as const) {
        const html = await page(state, plan);
        expect(html).toContain(MANAGER_HELD_LINE[state]);
        expect(html).not.toContain(MANAGER_STATUS_LINE[state]);
        expect(html).toContain("Cancel my invitation");
      }
    });

    it(`${name}: a refused post is answered, with no way to invite`, async () => {
      const html = await page(null, plan, "plan");
      expect(html).toContain(MANAGER_MESSAGES.plan);
      expect(html).not.toContain("I sent the invitation");
      expect(html).not.toContain(EMAIL);
      expect(await page(null, plan)).toBe("");
    });
  }

  it("a plan that allows it keeps the current lines, and a typed ?gbp=plan shows nothing", async () => {
    for (const state of ["invited", "pending"] as const) {
      const html = await page(state, ALLOWED, "plan");
      expect(html).toContain(MANAGER_STATUS_LINE[state]);
      expect(html).not.toContain("current plan");
    }
    expect(await page(null, ALLOWED, "plan")).not.toContain("current plan");
  });

  it("an earlier open invitation is on file, so the page never also says it was not recorded", async () => {
    const html = await page("invited", REFUSED.canceled!, "plan");
    expect(html).toContain(MANAGER_HELD_LINE.invited);
    expect(html).not.toContain("We did not record");
  });

  it("an accepted connection keeps its line", async () => {
    const html = await page("accepted", REFUSED.Foundation!, "plan");
    expect(html).toContain(MANAGER_STATUS_LINE.accepted);
    expect(html).not.toContain("current plan");
  });

  const removedPage = async (store: ReturnType<typeof memoryGbpStore>, plan: Plan) => text(render(await ownerManagerView(SLUG, deps(store, plan))));

  it("an invitation cancelled before we ever saw it says so, on any plan", async () => {
    for (const plan of [ALLOWED, REFUSED.canceled!]) {
      const store = await invited("invited");
      expect((await disconnectManager(SLUG, { store })).ok).toBe(true);
      const html = await removedPage(store, plan);
      expect(html).toContain(MANAGER_UNACCEPTED_LINE.cancelled);
      expect(html).not.toContain("no longer a manager");
    }
  });

  it("one we saw at Google and never recorded as accepted claims neither way", async () => {
    const store = await invited("invited");
    const invite = (await store.latestInvite(SLUG))!;
    await store.updateInvite(invite.id, { state: "removed", googleInvitation: "accounts/1/invitations/2", removeRequestedAt: new Date(), removedAt: new Date(), updatedAt: new Date() });
    const html = await removedPage(store, ALLOWED);
    expect(html).toContain(MANAGER_UNACCEPTED_LINE.unproven);
    expect(html).not.toContain("no longer a manager");
    expect(html).not.toContain("was cancelled");
  });

  it("one we had accepted keeps the current line", async () => {
    const store = await invited("accepted");
    const invite = (await store.latestInvite(SLUG))!;
    await store.updateInvite(invite.id, { state: "removed", removeRequestedAt: new Date(), removedAt: new Date(), updatedAt: new Date() });
    const html = await removedPage(store, ALLOWED);
    expect(html).toContain(MANAGER_STATUS_LINE.removed);
    expect(html).not.toContain(MANAGER_UNACCEPTED_LINE.unproven);
  });

  it("location 2's refused post is answered in its own section", async () => {
    const view = await ownerSecondManagerView(SLUG, deps(await invited(null), REFUSED.Foundation!), false);
    const at = (q?: string) => renderToStaticMarkup(createElement(GbpManagerSection, { view, sentAction: noop, removeAction: noop, location: 2, message: gbpMessage(q) }));
    expect(text(at("plan"))).toContain(MANAGER_MESSAGES.plan);
    expect(at()).toBe("");
  });

  it("the flag off shows nothing, whatever the address says", async () => {
    const view = await ownerManagerView(SLUG, { ...deps(await invited(null), REFUSED.canceled!), enabled: false });
    expect(render(view, "plan")).toBe("");
  });
});
