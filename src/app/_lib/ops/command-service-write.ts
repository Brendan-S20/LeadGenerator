import type { NextRequest } from "next/server";
import { loadProspect } from "@/app/_lib/sites/store";
import { loadSubscription } from "@/app/_lib/billing/store";
import { accountAddress, siteLinkFor } from "@/app/_lib/photos/wiring";
import { publishStore } from "@/app/_lib/publish/store";
import { cancelCall, type CallParty } from "@/app/_lib/command-service/calls";
import { createLandingPage } from "@/app/_lib/command-service/landing";
import { closeRefresh, emailRefresh } from "@/app/_lib/command-service/refresh";
import { commandServiceStore } from "@/app/_lib/command-service/store";
import { CALL_MINUTES_MAX, CALL_MINUTES_MIN, contactEmailOk, isCommandRowId, normalizeContactEmail } from "@/lib/providers/db/command-service";
import { isDbError } from "@/lib/providers/db/errors";
import type { CommandServiceTable } from "@/lib/providers/db";
import { ownerTimeZone } from "@/lib/geo/us-states";
import { callablePhone } from "@/app/_lib/accounts/phone-gate";
import { transactionalEmailFromEnv } from "@/lib/providers/email/select";
import type { ResolvedOpsSession } from "./accounts-db";
import { isSameOrigin, verifyOpsCsrf } from "./csrf";
import { recordOpsAudit, withAuditFlag } from "./write-audit";
import { opsSessionCookieValue } from "./write-session";

/**
 * Issue #70: the /ops Command service writes, one route
 * (`src/app/control/ops/command/act/route.ts`, whose first statement is
 * `requireWriteOperator()`). Same-origin and the per-session CSRF token on
 * every write; one `ops_audit` row per completed write naming the operator
 * (ADR-0024). Nine verbs:
 *
 *   slot_add          an open call time, entered in The North's own zone
 *   slot_withdraw     an open time nobody booked
 *   booking_cancel    a tenant's booking (emails the owner and the named contact while the flag is on)
 *   contact_set       a tenant's named contact; blank goes back to the default
 *   refresh_start     a refresh, with the season note
 *   refresh_close     what changed; refused until the owner reviewed after the start (ADR-0034)
 *   refresh_email     the what-changed email, once, while the flag is on
 *   landing_add       an ad landing page, gated before it is saved
 *   landing_retire    a landing page down
 *
 * None acts on customer property under a consent grant: each changes The
 * North's own calendar, a booking the owner made with us, or the tenant's own
 * site built from its own confirmed facts (INV-1 needs no grant id).
 */

/** The North's calendar zone: operators enter call times in it. */
export const OPS_TIME_ZONE = "America/Detroit";

const SLUG = /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/;
const LOCAL = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/;

export function commandRefusal(reason = "refused"): Response {
  return new Response(`Command service action refused: ${reason}.`, { status: 400 });
}

/** "2026-11-04T10:00" in `zone` as a UTC instant, or null. Handles daylight time by one correction pass. */
export function zonedLocalToUtc(local: string, zone: string = OPS_TIME_ZONE): Date | null {
  const m = LOCAL.exec(local);
  if (!m) return null;
  const [y, mo, d, h, mi] = m.slice(1).map(Number) as [number, number, number, number, number];
  const guess = Date.UTC(y, mo - 1, d, h, mi);
  const offsetAt = (ms: number) => {
    const parts = Object.fromEntries(
      new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" })
        .formatToParts(new Date(ms))
        .map((p) => [p.type, p.value]),
    );
    return Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour), Number(parts.minute)) - ms;
  };
  let at = guess - offsetAt(guess);
  at = guess - offsetAt(at);
  const result = new Date(at);
  return Number.isNaN(result.getTime()) ? null : result;
}

async function partyOf(slug: string): Promise<CallParty> {
  const prospect = await loadProspect(slug);
  return { businessName: prospect?.facts.displayName ?? slug, hasPhone: callablePhone(prospect?.facts) !== null, ownerEmail: await accountAddress(slug).catch(() => null), timeZone: ownerTimeZone(prospect?.facts.region) };
}

export interface CommandWriteDeps {
  readonly table?: CommandServiceTable;
  readonly now?: () => Date;
}

export async function applyCommandServiceWrite(req: NextRequest, gate: ResolvedOpsSession, deps: CommandWriteDeps = {}): Promise<Response> {
  const form = await req.formData();
  const cookie = await opsSessionCookieValue();
  if (!isSameOrigin(req) || !cookie || !verifyOpsCsrf(cookie, form.get("csrf"))) return commandRefusal();
  const field = (name: string) => String(form.get(name) ?? "").trim();
  const verb = field("verb");
  const slug = field("slug");
  const id = field("id");
  const table = deps.table ?? commandServiceStore();
  const now = deps.now?.() ?? new Date();
  const by = `ops:${gate.operator.id}`;
  const done = async (action: string, target: string | null, detail: Record<string, string | number>, anchor: string) => {
    const audited = await recordOpsAudit({ operatorId: gate.operator.id, action: `command.${action}`, target, detail });
    return Response.redirect(new URL(withAuditFlag(`/ops/businesses/command#${anchor}`, audited), req.url), 303);
  };
  const needsSlug = !["slot_add", "slot_withdraw"].includes(verb);
  if (needsSlug && !SLUG.test(slug)) return commandRefusal();

  try {
    switch (verb) {
      case "slot_add": {
        const startsAt = zonedLocalToUtc(field("starts"));
        const minutes = Number(field("minutes"));
        if (!startsAt || startsAt.getTime() <= now.getTime()) return commandRefusal("time");
        if (!Number.isInteger(minutes) || minutes < CALL_MINUTES_MIN || minutes > CALL_MINUTES_MAX) return commandRefusal("minutes");
        const slot = await table.addSlot({ startsAt, minutes, by, at: now });
        return done("slot_add", null, { id: slot.id, startsAt: slot.startsAt, minutes }, "times");
      }
      case "slot_withdraw": {
        if (!isCommandRowId(id) || !(await table.withdrawSlot(id, now))) return commandRefusal("booked_or_gone");
        return done("slot_withdraw", null, { id }, "times");
      }
      case "booking_cancel": {
        const outcome = await cancelCall(slug, await loadSubscription(slug), { bookingId: id, actor: "ops", party: await partyOf(slug) }, { table, now, email: transactionalEmailFromEnv() });
        if (!outcome.ok) return commandRefusal(outcome.reason);
        return done("booking_cancel", slug, { id, emailed: outcome.emailed }, "bookings");
      }
      case "contact_set": {
        const raw = field("email");
        const email = raw === "" ? null : normalizeContactEmail(raw);
        if (email !== null && !contactEmailOk(email)) return commandRefusal("email");
        await table.setContact(slug, { email, by, at: now });
        return done("contact_set", slug, { email: email ?? "default" }, "contacts");
      }
      case "refresh_start": {
        await table.startRefresh(slug, { seasonNote: field("note"), by, at: now });
        return done("refresh_start", slug, {}, "refresh");
      }
      case "refresh_close": {
        const store = publishStore();
        const result = await closeRefresh(slug, id, { changes: String(form.get("changes") ?? ""), at: now }, {
          table,
          latestReview: () => store.latestReview(slug),
          live: async () => (await store.state(slug)).status === "live",
          latestPublish: () => store.latestEvent(slug, "publish"),
        });
        if (!result.ok) return commandRefusal(result.reason);
        return done("refresh_close", slug, { id }, "refresh");
      }
      case "refresh_email": {
        const party = await partyOf(slug);
        const result = await emailRefresh(slug, id, { businessName: party.businessName, ownerEmail: party.ownerEmail, siteUrl: await siteLinkFor(slug) }, { table, email: transactionalEmailFromEnv(), now });
        if (!result.ok) return commandRefusal(result.reason);
        return done("refresh_email", slug, { id }, "refresh");
      }
      case "landing_add": {
        const result = await createLandingPage(slug, { serviceName: field("service"), areaName: field("area"), requestNote: field("note"), by, at: now }, { table });
        if (!result.ok) return commandRefusal(result.rules?.length ? `${result.reason} (${result.rules.join(", ")})` : result.reason);
        return done("landing_add", slug, { id: result.landing.id, path: result.landing.path }, "landing");
      }
      case "landing_retire": {
        if (!isCommandRowId(id) || !(await table.retireLandingPage(slug, id, now))) return commandRefusal("gone");
        return done("landing_retire", slug, { id }, "landing");
      }
      default:
        return commandRefusal();
    }
  } catch (error) {
    if (isDbError(error) && error.kind === "conflict") return commandRefusal("conflict");
    if (isDbError(error) && error.kind === "invalid_request") return commandRefusal("invalid");
    return commandRefusal("failed");
  }
}
