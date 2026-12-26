import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { itWithReference, referenceDoc, withReference } from "@/test/reference-docs";
import { EMAIL_FOOTER } from "@/app/_lib/photos/copy";
import { watchedReplyTo } from "@/app/_lib/photos/email";
import { STOCK_POSITIONS } from "@/lib/design/stock-positions";
import { isEmailError } from "./errors";
import { fakeTransactionalEmailProvider } from "./fake";
import { silentEmailLogger } from "./log";
import { renderMail, smtpTransactionalEmailProvider, type SmtpMail } from "./smtp";
import {
  buildStockPhotoRemovedEmail,
  STOCK_PHOTO_REMOVED_V1,
  STOCK_PHOTO_REMOVED_VERSION,
  STOCK_REMOVED_NOTICE_APPROVED,
  stockPhotoRemovedBlockLines,
  stockPhotoRemovedCopy,
  type StockPhotoRemovedInput,
  type StockPhotoRemovedMessage,
} from "./stock-removed";
import { STOCK_REMOVED_POSITION_LINES, STOCK_WITHDRAW_REASONS, watchedReplyToOf, type EmailMessage } from "./templates";
import { sendProblemOf, stockPhotoRemovedProblemOf } from "./validate";

/**
 * INV-29 P3's customer notice, `stock_photo_removed` version 1, against the
 * ruling (docs/03 INV-29, "Ruling 2026-09-28 (sprint jj), P3's customer
 * notice") and the INV-8 amendment 2026-09-28. SR5 is proven here: the
 * entries are the block byte for byte and hash to the pin; each branch; the
 * throws; nothing from the photo record in the text. Also the payload
 * validator (exactly the approved fields, Reply-To `NORTHLIGHT_REPLY_TO`, the
 * pinned words only) and the gate: every send refuses while
 * `STOCK_REMOVED_NOTICE_APPROVED` is false. The delivered shape once the gate
 * opens is in `stock-removed-approved.test.ts`.
 */

const PIN = "e3d648ddce500c50dd922f56a30e017e230dc1a145d29a563c3ea305a9ac51ef";
const MARKER = "**Approved verbatim as transactional notice `stock_photo_removed`, version 1**";
const sha = (value: string) => createHash("sha256").update(value, "utf8").digest("hex");

/** The fenced block after the marker, its lines joined by one newline, no trailing newline (the pin rule). */
function approvedBlock(): string {
  const doc = referenceDoc("docs/03-compliance.md");
  const start = doc.indexOf(MARKER);
  expect(start, MARKER).toBeGreaterThan(0);
  expect(doc.indexOf(MARKER, start + 1), "the marker appears once").toBe(-1);
  const lines = doc.slice(start).split("\n");
  const open = lines.findIndex((l) => l.startsWith("```"));
  const close = lines.findIndex((l, i) => i > open && l.startsWith("```"));
  expect(open).toBeGreaterThan(0);
  expect(close).toBeGreaterThan(open);
  return lines.slice(open + 1, close).join("\n");
}

const branches = (prefix: string) =>
  approvedBlock()
    .split("\n")
    .filter((l) => l.startsWith(`${prefix}.`))
    .map((l) => l.slice(prefix.length + 1, l.indexOf(" = ")))
    .sort();

const REPLY_TO = "help@customerready.example";
const ENV = { NORTHLIGHT_REPLY_TO: ` ${REPLY_TO.toUpperCase()} ` };
const NOW = new Date("2026-09-28T16:00:00.000Z");
const PHOTO_ID = "3f2b6a0e-9c1d-4e7a-8b5f-0a1b2c3d4e5f";
const SITE = "https://vandenberg-roofing.customerready.app/?k=v1.abc";

const input = (over: Partial<StockPhotoRemovedInput> = {}, photo: Record<string, unknown> = {}): StockPhotoRemovedInput => ({
  tenantSlug: "vandenberg-roofing",
  to: "owner@vandenberg.example",
  businessName: "Vandenberg Roofing",
  siteUrl: SITE,
  plan: true,
  photos: [{ stockPhotoId: PHOTO_ID, positionId: "tr-home-faq", reason: "broke_photo_rules", withdrawnAt: "2026-09-28T13:30:00.000Z", ...photo }],
  ...over,
});

const build = (over: Partial<StockPhotoRemovedInput> = {}, photo: Record<string, unknown> = {}) =>
  buildStockPhotoRemovedEmail(input(over, photo), { env: ENV, now: NOW });

const paragraphs = (m: StockPhotoRemovedMessage) => m.data.text.split("\n\n");

describe("SR5: the entries are the approved block, byte for byte, and hash to the pin", () => {
  itWithReference("the ruling's block in docs/03 still hashes to the pin", () => {
    expect(sha(approvedBlock())).toBe(PIN);
  });

  it("the composer's entries, as key = value lines, are byte-equal to the block and hash to the pin", () => {
    withReference((e) => e(stockPhotoRemovedBlockLines().join("\n")).toBe(approvedBlock()));
    expect(sha(stockPhotoRemovedBlockLines().join("\n"))).toBe(PIN);
  });

  it("version 1, and body.12 is the shared footer constant", () => {
    expect(STOCK_PHOTO_REMOVED_VERSION).toBe(1);
    expect(STOCK_PHOTO_REMOVED_V1.find(([k]) => k === "body.12")?.[1]).toBe(EMAIL_FOOTER);
  });

  it("the closed codes are exactly the block's reason_line branches, and the positions exactly STOCK_POSITIONS", () => {
    withReference((e) => e([...STOCK_WITHDRAW_REASONS].sort()).toEqual(branches("reason_line")));
    withReference((e) => e([...new Set(Object.values(STOCK_REMOVED_POSITION_LINES))].sort()).toEqual(branches("position_line")));
    const placed = Object.values(STOCK_POSITIONS).flatMap((list) => list.map((p) => p.id)).sort();
    expect(Object.keys(STOCK_REMOVED_POSITION_LINES).sort()).toEqual(placed);
  });
});

describe("the branches", () => {
  it("the full notice, broke_photo_rules with a plan: every paragraph, in order", () => {
    const m = build();
    expect(m.data.subject).toBe("We took a photo off your website");
    expect(m.data.text).toBe(
      [
        "Hi,",
        "We took a photo off Vandenberg Roofing's website on Monday, September 28.",
        "It was the wide photo near the bottom of your home page.",
        "It was a stock photo we added, not one you sent us.",
        "We looked at it again, and it broke one of our rules for photos on customer sites.",
        "We did not put another photo in its place.",
        "Your site:",
        SITE,
        "Your plan and your bill did not change.",
        "You don't need to do anything about this photo.",
        "If you have a question, reply to this email.",
        "CustomerReady, a product of The North.",
      ].join("\n\n"),
    );
  });

  it("rights_request: its own reason line and action_line.tell_us, never action_line.none", () => {
    const p = paragraphs(build({}, { reason: "rights_request" }));
    expect(p[4]).toBe("We got a request about the rights to it, so we took it down.");
    expect(p).toContain("If anyone contacts you about this photo, reply to this email and tell us.");
    expect(p).not.toContain("You don't need to do anything about this photo.");
  });

  it("source_removed: its own reason line and action_line.none", () => {
    const p = paragraphs(build({}, { reason: "source_removed" }));
    expect(p[4]).toBe("The photo library we got it from took it down, so we did too.");
    expect(p).toContain("You don't need to do anything about this photo.");
    expect(p).not.toContain("If anyone contacts you about this photo, reply to this email and tell us.");
  });

  it("broke_photo_rules takes action_line.none", () => {
    const p = paragraphs(build({}, { reason: "broke_photo_rules" }));
    expect(p).toContain("You don't need to do anything about this photo.");
    expect(p).not.toContain("If anyone contacts you about this photo, reply to this email and tell us.");
  });

  it("plan_line.unchanged only when plan is true; without a plan body.9 is gone, not an empty paragraph", () => {
    const withPlan = paragraphs(build({ plan: true }));
    const without = paragraphs(build({ plan: false }));
    expect(withPlan).toContain("Your plan and your bill did not change.");
    expect(without).not.toContain("Your plan and your bill did not change.");
    expect(without).toHaveLength(withPlan.length - 1);
    expect(without).not.toContain("");
    expect(without.slice(7, 9)).toEqual([SITE, "You don't need to do anything about this photo."]);
  });

  it("body.6 is fixed in every branch: no replaced variant exists", () => {
    for (const reason of STOCK_WITHDRAW_REASONS) {
      for (const plan of [true, false]) {
        const p = paragraphs(build({ plan }, { reason }));
        expect(p[5], `${reason} ${plan}`).toBe("We did not put another photo in its place.");
      }
    }
  });

  it("every position names home_after_faq", () => {
    for (const positionId of Object.keys(STOCK_REMOVED_POSITION_LINES)) {
      expect(paragraphs(build({}, { positionId }))[2]).toBe("It was the wide photo near the bottom of your home page.");
    }
  });

  it("the withdraw date follows the notice date rule: Detroit, the year only when it is not this year", () => {
    expect(paragraphs(build({}, { withdrawnAt: "2026-09-28T02:00:00.000Z" }))[1]).toBe(
      "We took a photo off Vandenberg Roofing's website on Sunday, September 27.",
    );
    expect(paragraphs(build({}, { withdrawnAt: new Date("2025-12-31T18:00:00.000Z") }))[1]).toContain("on Wednesday, December 31, 2025.");
  });
});

describe("SR5: the builder throws, and nothing is built", () => {
  const cases: Array<[string, Partial<StockPhotoRemovedInput>, Record<string, unknown>]> = [
    ["an unknown position", {}, { positionId: "te-home-hero" }],
    ["a missing position", {}, { positionId: undefined }],
    ["an unknown reason code", {}, { reason: "we_liked_it_less" }],
    ["a free-text reason", {}, { reason: "The photographer asked us to" }],
    ["a missing reason", {}, { reason: undefined }],
    ["the struck replaced outcome as a code", {}, { reason: "replaced" }],
    ["a missing business name", { businessName: undefined as unknown as string }, {}],
    ["a blank business name", { businessName: "  " }, {}],
    ["a business name carrying a slot", { businessName: "{site_url}" }, {}],
    ["a business name on two lines", { businessName: "Vandenberg\nRoofing" }, {}],
    ["a missing withdraw time", {}, { withdrawnAt: undefined }],
    ["a withdraw time that is not a time", {}, { withdrawnAt: "yesterday" }],
    ["an invalid Date", {}, { withdrawnAt: new Date("nope") }],
    ["a missing site link", { siteUrl: undefined as unknown as string }, {}],
    ["an upload link", { siteUrl: "https://vandenberg-roofing.customerready.app/u/abc" }, {}],
    ["a sign-in link", { siteUrl: "https://customerready.app/auth/verify?token=abc" }, {}],
    ["a photo link", { siteUrl: "https://vandenberg-roofing.customerready.app/_media/abc.webp" }, {}],
    ["a site link with another query key", { siteUrl: "https://vandenberg-roofing.customerready.app/?k=a&t=b" }, {}],
    ["a site link with a fragment", { siteUrl: `${SITE}#photo` }, {}],
    ["a non-web link", { siteUrl: "javascript:alert(1)" }, {}],
    ["a plan that is not a boolean", { plan: "true" as unknown as boolean }, {}],
    ["a missing plan", { plan: undefined as unknown as boolean }, {}],
    ["a missing tenant slug", { tenantSlug: "" }, {}],
    ["a malformed tenant slug", { tenantSlug: "Vandenberg Roofing" }, {}],
    ["a Pexels id where the library id goes", {}, { stockPhotoId: "1234567" }],
    ["a missing library id", {}, { stockPhotoId: undefined }],
    ["a missing account address", { to: "" }, {}],
    ["an address list", { to: "a@b.example, c@d.example" }, {}],
    ["no photo", { photos: [] }, {}],
    ["no photo list", { photos: undefined as unknown as StockPhotoRemovedInput["photos"] }, {}],
  ];
  for (const [label, over, photo] of cases) {
    it(label, () => {
      expect(() => build(over, photo)).toThrow();
    });
  }

  it("more than one withdrawn photo for one tenant in one send", () => {
    const one = input().photos[0]!;
    expect(() => build({ photos: [one, { ...one, stockPhotoId: "9f2b6a0e-9c1d-4e7a-8b5f-0a1b2c3d4e5f" }] })).toThrow(/more than one/);
    expect(() => build({ photos: [one, one] })).toThrow(/more than one/);
  });

  it("no reply-to: NORTHLIGHT_REPLY_TO unset or not one address, and never a fallback", () => {
    for (const env of [{}, { NORTHLIGHT_REPLY_TO: "" }, { NORTHLIGHT_REPLY_TO: "a@b.example, c@d.example" }]) {
      expect(() => buildStockPhotoRemovedEmail(input(), { env, now: NOW })).toThrow(/NORTHLIGHT_REPLY_TO/);
    }
  });

  it("the error never quotes a value", () => {
    const secret = "https://vandenberg-roofing.customerready.app/u/SECRET-TOKEN";
    let caught: unknown;
    try {
      build({ siteUrl: secret });
    } catch (e) {
      caught = e;
    }
    expect(String(caught)).not.toContain("SECRET-TOKEN");
  });
});

describe("the payload: exactly the approved fields, nothing from the photo record", () => {
  it("the message is to, replyTo from NORTHLIGHT_REPLY_TO, the template, and the ten approved data fields", () => {
    const m = build();
    expect(m).toEqual({
      to: "owner@vandenberg.example",
      replyTo: REPLY_TO,
      template: "stock_photo_removed",
      data: {
        tenantSlug: "vandenberg-roofing",
        stockPhotoId: PHOTO_ID,
        positionId: "tr-home-faq",
        reason: "broke_photo_rules",
        withdrawnAt: new Date("2026-09-28T13:30:00.000Z"),
        businessName: "Vandenberg Roofing",
        siteUrl: SITE,
        plan: true,
        subject: "We took a photo off your website",
        text: stockPhotoRemovedCopy(
          { businessName: "Vandenberg Roofing", withdrawnAt: "2026-09-28T13:30:00.000Z", positionId: "tr-home-faq", reason: "broke_photo_rules", siteUrl: SITE, plan: true },
          NOW,
        ).text,
      },
    });
  });

  it("a whole photo record handed in carries nothing past the four named fields", () => {
    const record = {
      alt: "ALT-TEXT-roof at dusk",
      photographer: "PHOTOGRAPHER-Jane Doe",
      pexelsId: "PEXELS-998877",
      sourceUrl: "https://www.pexels.com/photo/998877/",
      storagePath: "stock/STORAGE-PATH.webp",
      withdrawnBy: "OPERATOR-brendan",
      note: "FREE-TEXT from a claimant",
    };
    const m = build({}, record);
    expect(Object.keys(m).sort()).toEqual(["data", "replyTo", "template", "to"]);
    expect(Object.keys(m.data).sort()).toEqual([
      "businessName",
      "plan",
      "positionId",
      "reason",
      "siteUrl",
      "stockPhotoId",
      "subject",
      "tenantSlug",
      "text",
      "withdrawnAt",
    ]);
    const wire = JSON.stringify(m);
    for (const value of Object.values(record)) expect(wire, value).not.toContain(value);
  });

  it("no identifier reaches the text: not the library id, the position, the code or the slug", () => {
    for (const reason of STOCK_WITHDRAW_REASONS) {
      // The slug is part of the site's host, so the one site-link line is set aside.
      const m = build({}, { reason });
      const prose = paragraphs(m).filter((p) => p !== SITE).join("\n\n");
      for (const id of [PHOTO_ID, "tr-home-faq", reason, "vandenberg-roofing"]) expect(prose, id).not.toContain(id);
      for (const id of [PHOTO_ID, "tr-home-faq", reason]) expect(m.data.text, id).not.toContain(id);
      expect(m.data.subject).not.toContain(PHOTO_ID);
    }
  });

  it("the provider's watched-inbox rule is the app's watchedReplyTo, value for value", () => {
    for (const raw of [undefined, "", " Help@CustomerReady.Example ", "a@b", "a@b.example, c@d.example", "A <a@b.example>", "x@y.example\r\nBcc: z@q.example"]) {
      expect(watchedReplyToOf({ NORTHLIGHT_REPLY_TO: raw }), String(raw)).toBe(watchedReplyTo({ NORTHLIGHT_REPLY_TO: raw }));
    }
  });

  it("the wire subject and text are the payload's, verbatim", () => {
    const m = build();
    expect(renderMail(m)).toEqual({ subject: m.data.subject, text: m.data.text });
  });
});

describe("the send gate's payload check (runs before the approval gate)", () => {
  const ok = () => build();
  const withData = (patch: Record<string, unknown>) => ({ ...ok(), data: { ...ok().data, ...patch } }) as unknown as StockPhotoRemovedMessage;
  const problem = (m: StockPhotoRemovedMessage, env: Record<string, string | undefined> = ENV) => stockPhotoRemovedProblemOf(m, env);

  it("a built message passes, in either form of the date rule (a notice built December 31 may send January 1)", () => {
    expect(problem(ok())).toBeNull();
    const lateDecember = buildStockPhotoRemovedEmail(input({}, { withdrawnAt: "2026-12-31T20:00:00.000Z" }), { env: ENV, now: new Date("2026-12-31T21:00:00.000Z") });
    expect(stockPhotoRemovedProblemOf(lateDecember, ENV)).toBeNull();
    const nextYear = buildStockPhotoRemovedEmail(input({}, { withdrawnAt: "2026-12-31T20:00:00.000Z" }), { env: ENV, now: new Date("2027-01-01T06:00:00.000Z") });
    expect(nextYear.data.text).toContain("December 31, 2026.");
    expect(stockPhotoRemovedProblemOf(nextYear, ENV)).toBeNull();
  });

  const refused: Array<[string, () => StockPhotoRemovedMessage]> = [
    ["an extra data field", () => withData({ alt: "roof at dusk" })],
    ["an outcome field (the struck replaced variant)", () => withData({ outcome: "replaced" })],
    ["a Pexels id riding beside the payload", () => withData({ pexelsId: "998877" })],
    ["a missing data field", () => ({ ...ok(), data: (({ plan: _p, ...rest }) => rest)(ok().data) }) as unknown as StockPhotoRemovedMessage],
    ["an extra top-level field", () => ({ ...ok(), cc: "x@y.example" }) as unknown as StockPhotoRemovedMessage],
    ["a reply-to that is not NORTHLIGHT_REPLY_TO", () => ({ ...ok(), replyTo: "someone@else.example" })],
    ["one changed word in the text", () => withData({ text: ok().data.text.replace("stock photo", "free photo") })],
    ["a sentence appended to the text", () => withData({ text: `${ok().data.text}\n\nCheck out our new plans.` })],
    ["a changed subject", () => withData({ subject: "We took a photo off your site" })],
    ["the wrong action branch for rights_request", () => withData({ reason: "rights_request" })],
    ["a plan line with plan false", () => withData({ plan: false })],
    ["a reason outside the closed list", () => withData({ reason: "taste" })],
    ["an unknown position", () => withData({ positionId: "te-home-hero" })],
    ["a withdraw time as a string", () => withData({ withdrawnAt: "2026-09-28T13:30:00.000Z" })],
    ["a withdraw time on another day", () => withData({ withdrawnAt: new Date("2026-09-20T13:30:00.000Z") })],
    ["plan as a string", () => withData({ plan: "true" })],
    ["an upload link as the site link", () => withData({ siteUrl: "https://vandenberg-roofing.customerready.app/u/abc" })],
    ["a slug that is not a slug", () => withData({ tenantSlug: "../etc" })],
    ["a library id that is not a uuid", () => withData({ stockPhotoId: "998877" })],
    ["a business name that does not match the text", () => withData({ businessName: "Other Roofing" })],
    ["an address list as the recipient", () => ({ ...ok(), to: "a@b.example, c@d.example" })],
  ];
  for (const [label, make] of refused) {
    it(`refuses ${label}`, () => {
      expect(problem(make())?.kind, label).toBe("invalid_request");
    });
  }

  it("NORTHLIGHT_REPLY_TO unset at send time: not_configured, no fallback", () => {
    expect(problem(ok(), {})?.kind).toBe("not_configured");
  });
});

describe("the gate: STOCK_REMOVED_NOTICE_APPROVED is false and every send refuses", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "customerready-stock-removed-"));
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  function smtp() {
    const mails: SmtpMail[] = [];
    const provider = smtpTransactionalEmailProvider({
      config: { host: "smtp.example", port: 465, secure: true, user: "u@customerready.example", pass: "app-password", from: "hello@customerready.example" },
      logger: silentEmailLogger,
      transport: {
        async sendMail(mail) {
          mails.push(mail);
          return {};
        },
      },
      sleep: async () => undefined,
      env: ENV,
    });
    return { provider, mails };
  }

  const kindOf = (p: Promise<void>) =>
    p.then(
      () => "sent",
      (e: unknown) => (isEmailError(e) ? e.kind : "other"),
    );

  it("the flag is false in this commit", () => {
    expect(STOCK_REMOVED_NOTICE_APPROVED).toBe(false);
  });

  it("a well-formed notice is refused notice_unapproved by the fake and SMTP; no outbox file, no transport call", async () => {
    const message: EmailMessage = build();
    expect(sendProblemOf(message, ENV)?.kind).toBe("notice_unapproved");
    const email = fakeTransactionalEmailProvider({ logger: silentEmailLogger, outbox: { dir }, env: ENV });
    const { provider, mails } = smtp();
    expect(await kindOf(email.send(message))).toBe("notice_unapproved");
    expect(await kindOf(provider.send(message))).toBe("notice_unapproved");
    expect(readdirSync(dir)).toEqual([]);
    expect(mails).toEqual([]);
  });

  it("a malformed notice is named malformed first, by both adapters, and still sends nothing", async () => {
    const message = { ...build(), data: { ...build().data, alt: "roof at dusk" } } as unknown as EmailMessage;
    const email = fakeTransactionalEmailProvider({ logger: silentEmailLogger, outbox: { dir }, env: ENV });
    const { provider, mails } = smtp();
    expect(await kindOf(email.send(message))).toBe("invalid_request");
    expect(await kindOf(provider.send(message))).toBe("invalid_request");
    expect(readdirSync(dir)).toEqual([]);
    expect(mails).toEqual([]);
  });
});
