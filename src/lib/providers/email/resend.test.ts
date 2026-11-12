/**
 * Issue #83: the Resend HTTP adapter. Every test passes its own `fetch`
 * recorder; nothing here reaches the network or sends mail. The key is a fake,
 * shaped like a Resend key and nothing more.
 */
import { describe, expect, it } from "vitest";
import { composeMagicLinkEmail } from "@/app/_lib/accounts/notices";
import { previewLinkEmail } from "@/app/_lib/ops/preview-link-email";
import { CONTACT_INBOX } from "@/app/control/_components/launch-flags";
import { withCompanyFooterText } from "@/lib/email-chrome";
import { isEmailError } from "./errors";
import { silentEmailLogger } from "./log";
import {
  classifyResendStatus,
  readResendConfig,
  RESEND_API_URL,
  resendTransactionalEmailProvider,
  type ResendConfig,
  type ResendEmailBody,
  type ResendFetch,
} from "./resend";
import { SMTP_FROM_DISPLAY_NAME } from "./smtp";
import { sendProblemOf } from "./validate";
import { SUPPORT_INBOX, supportReplyToOf } from "./support-inbox";
import {
  TRANSACTIONAL_FROM_ADDRESS,
  TRANSACTIONAL_FROM_DISPLAY_NAME,
  type EmailMessage,
} from "./templates";

const FAKE_KEY = "re_test_fake_key_not_real_0000";
const CONFIG: ResendConfig = { apiKey: FAKE_KEY, from: "hello@customerready.app" };
const SUPPORT = CONTACT_INBOX;

interface Call {
  readonly url: string;
  readonly headers: Record<string, string>;
  readonly body: ResendEmailBody;
  readonly raw: string;
}

function recorder(statuses: number[] = [200]): { fetch: ResendFetch; calls: Call[] } {
  const calls: Call[] = [];
  let i = 0;
  const fetch: ResendFetch = async (url, init) => {
    calls.push({ url, headers: init.headers, body: JSON.parse(init.body) as ResendEmailBody, raw: init.body });
    const status = statuses[Math.min(i, statuses.length - 1)] ?? 200;
    i += 1;
    return { status, ok: status >= 200 && status < 300 };
  };
  return { fetch, calls };
}

function provider(fetch: ResendFetch, extra: { env?: Record<string, string | undefined>; maxAttempts?: number } = {}) {
  return resendTransactionalEmailProvider({
    config: CONFIG,
    fetch,
    logger: silentEmailLogger,
    sleep: async () => {},
    random: () => 0,
    idempotencyKey: () => "idem-1",
    ...extra,
  });
}

// A token shaped like the real ones (base36 expiry, base64url MAC): url safe, no `&`.
const TOKEN = "1.mabc12.Xy-_Zw8QpL3n0aBcDeFgHi";
const MAGIC_URL = `https://customerready.app/account/verify?token=${encodeURIComponent(TOKEN)}`;
const PREVIEW_URL = `https://vandenberg-roofing.customerready.app/?k=${TOKEN}`;

function magicLink(): EmailMessage {
  const copy = composeMagicLinkEmail({ businessName: "Vandenberg Roofing", linkUrl: MAGIC_URL });
  return {
    to: "owner@vandenberg.example",
    replyTo: SUPPORT,
    template: "magic_link",
    data: { businessName: "Vandenberg Roofing", linkUrl: MAGIC_URL, expiresAt: new Date("2026-11-12T12:15:00.000Z"), subject: copy.subject, text: copy.text },
  };
}

function previewLink(): EmailMessage {
  const copy = previewLinkEmail({ ownerName: "Pat", businessName: "Vandenberg Roofing", link: PREVIEW_URL });
  return {
    to: "pat@vandenberg.example",
    replyTo: SUPPORT,
    template: "preview_link",
    data: { businessName: "Vandenberg Roofing", siteUrl: PREVIEW_URL, subject: copy.subject, text: copy.text },
  };
}

function receipt(): EmailMessage {
  return {
    to: "owner@vandenberg.example",
    replyTo: SUPPORT,
    template: "receipt",
    data: {
      tenantSlug: "vandenberg-roofing",
      tierName: "Growth",
      amountUsd: 99,
      paidAt: new Date("2026-11-12T12:00:00.000Z"),
      nextChargeAt: null,
      subject: "Your CustomerReady receipt",
      text: "Thanks. Here's your receipt.",
      test: true,
    },
  };
}

const OPS_ENV = { OPS_ALERT_TO: "ops@northlight.example" };
const opsAlert = (extra: Record<string, unknown> = {}): EmailMessage =>
  ({
    to: "ops@northlight.example",
    template: "ops_alert",
    data: { kind: "intake_purge_unfinished", checkedAt: new Date("2026-11-12T12:00:00.000Z"), reason: "failed" },
    ...extra,
  }) as EmailMessage;

describe("readResendConfig", () => {
  it("is absent without a key, invalid for a malformed key or from-address, complete otherwise", () => {
    expect(readResendConfig({}).status).toBe("absent");
    expect(readResendConfig({ RESEND_API_KEY: "  " }).status).toBe("absent");
    for (const bad of ["sk_live_abc12345678", "re_short", "re_has space inside", "Bearer re_abcdefghijkl"]) {
      expect(readResendConfig({ RESEND_API_KEY: bad }).status, bad).toBe("invalid");
    }
    expect(readResendConfig({ RESEND_API_KEY: FAKE_KEY })).toEqual({ status: "complete", config: { apiKey: FAKE_KEY, from: TRANSACTIONAL_FROM_ADDRESS } });
  });

  it("pins From to hello@customerready.app: a different NORTHLIGHT_SMTP_FROM is refused, never used (PR #204 gate)", () => {
    for (const from of ["hello@customerready.example", "brendan@thenorth.example", "CustomerReady <hello@customerready.app>", SUPPORT, "not-an-address"]) {
      const result = readResendConfig({ RESEND_API_KEY: FAKE_KEY, NORTHLIGHT_SMTP_FROM: from });
      expect(result.status, from).toBe("invalid");
    }
    for (const from of ["hello@customerready.app", " Hello@CustomerReady.app ", ""]) {
      expect(readResendConfig({ RESEND_API_KEY: FAKE_KEY, NORTHLIGHT_SMTP_FROM: from }), from).toEqual({ status: "complete", config: { apiKey: FAKE_KEY, from: "hello@customerready.app" } });
    }
  });

  it("pins Reply-To to the support inbox: a different NORTHLIGHT_REPLY_TO is refused (PR #204 gate)", () => {
    for (const replyTo of ["help@customerready.example", "brendan@thenorth.example", `a@b.example, ${SUPPORT}`]) {
      expect(readResendConfig({ RESEND_API_KEY: FAKE_KEY, NORTHLIGHT_REPLY_TO: replyTo }).status, replyTo).toBe("invalid");
    }
    for (const replyTo of [SUPPORT, ` ${SUPPORT.toUpperCase()} `, ""]) {
      expect(readResendConfig({ RESEND_API_KEY: FAKE_KEY, NORTHLIGHT_REPLY_TO: replyTo }).status, replyTo).toBe("complete");
    }
  });

  it("refuses at send time any Reply-To other than support@ (except a quote request's requester), and sends nothing", async () => {
    const { fetch, calls } = recorder();
    const email = provider(fetch, { env: { NORTHLIGHT_REPLY_TO: "help@elsewhere.example" } });
    const photo = {
      to: "owner@vandenberg.example",
      replyTo: "help@elsewhere.example",
      template: "photo_link",
      data: { businessName: "Vandenberg Roofing", linkUrl: "https://customerready.app/u/tok", subject: "Photos", text: "Hi https://customerready.app/u/tok" },
    } as EmailMessage;
    await expect(email.send(photo)).rejects.toSatisfy((e: unknown) => isEmailError(e) && e.kind === "invalid_request");
    await expect(email.send({ ...magicLink(), replyTo: "help@elsewhere.example" } as EmailMessage)).rejects.toSatisfy((e: unknown) => isEmailError(e) && e.kind === "invalid_request");
    expect(calls).toHaveLength(0);
  });

  it("never echoes the key in a reason", () => {
    const result = readResendConfig({ RESEND_API_KEY: "re_bad key value" });
    expect(result.status === "invalid" && result.reason).not.toContain("bad key");
  });
});

describe("the From line (issue #83)", () => {
  it("is CustomerReady <hello@customerready.app> on every send, both adapters' one display name", async () => {
    expect(TRANSACTIONAL_FROM_DISPLAY_NAME).toBe("CustomerReady");
    expect(SMTP_FROM_DISPLAY_NAME).toBe("CustomerReady");
    expect(TRANSACTIONAL_FROM_ADDRESS).toBe("hello@customerready.app");
    const { fetch, calls } = recorder();
    const email = provider(fetch, { env: OPS_ENV });
    for (const m of [magicLink(), previewLink(), receipt(), opsAlert()]) await email.send(m);
    expect(calls.map((c) => c.body.from)).toEqual(Array(4).fill("CustomerReady <hello@customerready.app>"));
  });

  it("the Command service emails go From hello@ and reply to the support inbox; From support@ is now refused", () => {
    const refresh = (from: string, replyTo: string) =>
      ({
        to: "owner@vandenberg.example",
        from,
        replyTo,
        template: "quarterly_refresh",
        data: { businessName: "Vandenberg Roofing", tenantSlug: "vandenberg-roofing", siteUrl: "https://vandenberg-roofing.customerready.app/", subject: "S", text: "See https://vandenberg-roofing.customerready.app/" },
      }) as EmailMessage;
    expect(SUPPORT_INBOX).toBe(CONTACT_INBOX);
    expect(sendProblemOf(refresh(TRANSACTIONAL_FROM_ADDRESS, CONTACT_INBOX))).toBeNull();
    expect(sendProblemOf(refresh(CONTACT_INBOX, CONTACT_INBOX))?.kind).toBe("invalid_request");
    expect(sendProblemOf(refresh(TRANSACTIONAL_FROM_ADDRESS, TRANSACTIONAL_FROM_ADDRESS))?.kind).toBe("invalid_request");
  });
});

describe("Reply-To (issue #83)", () => {
  it("magic_link and receipt carry the support reply-to over the API", async () => {
    const { fetch, calls } = recorder();
    const email = provider(fetch);
    await email.send(magicLink());
    await email.send(receipt());
    expect(calls.map((c) => c.body.reply_to)).toEqual([SUPPORT, SUPPORT]);
  });

  it("magic_link and receipt without a reply-to are refused before any request", async () => {
    const { fetch, calls } = recorder();
    const email = provider(fetch);
    for (const m of [magicLink(), receipt()]) {
      const { replyTo: _drop, ...bare } = m as EmailMessage & { replyTo: string };
      await expect(email.send(bare as unknown as EmailMessage)).rejects.toSatisfy((e: unknown) => isEmailError(e) && e.kind === "invalid_request");
      await expect(email.send({ ...m, replyTo: "a@b.example, c@d.example" } as EmailMessage)).rejects.toSatisfy((e: unknown) => isEmailError(e) && e.kind === "invalid_request");
    }
    expect(calls).toHaveLength(0);
  });

  it("supportReplyToOf is pinned to support@ in code: no env can move it", () => {
    expect(SUPPORT).toBe(SUPPORT_INBOX);
    expect(supportReplyToOf()).toBe(SUPPORT);
    const before = process.env.NORTHLIGHT_REPLY_TO;
    process.env.NORTHLIGHT_REPLY_TO = "help@elsewhere.example";
    try {
      expect(supportReplyToOf()).toBe(SUPPORT);
    } finally {
      if (before === undefined) delete process.env.NORTHLIGHT_REPLY_TO;
      else process.env.NORTHLIGHT_REPLY_TO = before;
    }
  });

  it("the ops alert still omits Reply-To, and refuses one", async () => {
    const { fetch, calls } = recorder();
    const email = provider(fetch, { env: OPS_ENV });
    await email.send(opsAlert());
    expect(calls).toHaveLength(1);
    expect("reply_to" in (calls[0]?.body ?? {})).toBe(false);
    await expect(email.send(opsAlert({ replyTo: SUPPORT }))).rejects.toSatisfy((e: unknown) => isEmailError(e) && e.kind === "invalid_request");
    expect(calls).toHaveLength(1);
  });
});

describe("tracking off, token URLs untouched", () => {
  it("the request carries no tracking field and no custom header, only the documented keys", async () => {
    const { fetch, calls } = recorder();
    await provider(fetch).send(magicLink());
    const call = calls[0]!;
    expect(call.url).toBe(RESEND_API_URL);
    expect(Object.keys(call.body).sort()).toEqual(["from", "html", "reply_to", "subject", "text", "to"]);
    expect(call.raw).not.toMatch(/track|headers|open_|click_/i);
    expect(Object.keys(call.headers).sort()).toEqual(["Authorization", "Content-Type", "Idempotency-Key"]);
  });

  for (const [label, build, url] of [
    ["magic link (sign-in and claim)", magicLink, MAGIC_URL],
    ["preview link", previewLink, PREVIEW_URL],
  ] as const) {
    it(`${label}: the text, the HTML and the API body carry the token URL exactly as minted`, async () => {
      const { fetch, calls } = recorder();
      const message = build();
      await provider(fetch).send(message);
      const body = calls[0]!.body;
      // Text: the template's words, byte for byte, then the company footer.
      expect(body.text).toBe(withCompanyFooterText((message.data as { text: string }).text));
      expect(body.text.split("\n")).toContain(url);
      // HTML: the link's href and its visible text are the URL itself, not a redirect.
      expect(body.html).toContain(`href="${url}"`);
      expect(body.html).toContain(`>${url}</a>`);
      // The JSON on the wire holds the same URL, unescaped and unwrapped.
      expect(calls[0]!.raw).toContain(url);
      const hrefs = [...(body.html ?? "").matchAll(/href="([^"]+)"/g)].map((m) => m[1]);
      const tokenHrefs = hrefs.filter((h) => h?.includes(TOKEN));
      expect(tokenHrefs).toEqual([url]);
      for (const h of hrefs) expect(h).not.toMatch(/resend|click|track|r\.customerready/i);
    });
  }
});

describe("the request", () => {
  it("authenticates with the key in the Authorization header only, and posts JSON to /emails", async () => {
    const { fetch, calls } = recorder();
    await provider(fetch).send(magicLink());
    expect(calls[0]!.headers["Authorization"]).toBe(`Bearer ${FAKE_KEY}`);
    expect(calls[0]!.headers["Content-Type"]).toBe("application/json");
    expect(calls[0]!.raw).not.toContain(FAKE_KEY);
    expect(calls[0]!.body.to).toEqual(["owner@vandenberg.example"]);
  });

  it("sends the quarterly call's calendar file base64, with its content type", async () => {
    const ics = "BEGIN:VCALENDAR\r\nMETHOD:REQUEST\r\nEND:VCALENDAR\r\n";
    const { fetch, calls } = recorder();
    await provider(fetch).send({
      to: "owner@vandenberg.example",
      from: TRANSACTIONAL_FROM_ADDRESS,
      replyTo: CONTACT_INBOX,
      template: "quarterly_call",
      data: {
        businessName: "Vandenberg Roofing",
        tenantSlug: "vandenberg-roofing",
        startsAt: new Date("2026-11-20T15:00:00.000Z"),
        minutes: 30,
        subject: "Your quarterly call",
        text: "Booked.",
        ics: { filename: "customerready-call.ics", method: "REQUEST", content: ics },
      },
    });
    const body = calls[0]!.body;
    expect(body.from).toBe("CustomerReady <hello@customerready.app>");
    expect(body.reply_to).toBe(CONTACT_INBOX);
    expect(body.attachments).toEqual([
      { filename: "customerready-call.ics", content: Buffer.from(ics, "utf8").toString("base64"), content_type: "text/calendar; charset=utf-8; method=REQUEST" },
    ]);
  });
});

describe("errors and retries", () => {
  it("classifies statuses", () => {
    expect(classifyResendStatus(401)).toEqual({ kind: "unauthorized", retryable: false });
    expect(classifyResendStatus(403)).toEqual({ kind: "unauthorized", retryable: false });
    expect(classifyResendStatus(422)).toEqual({ kind: "invalid_request", retryable: false });
    expect(classifyResendStatus(409)).toEqual({ kind: "invalid_request", retryable: false });
    expect(classifyResendStatus(429)).toEqual({ kind: "rate_limited", retryable: true });
    expect(classifyResendStatus(503)).toEqual({ kind: "upstream", retryable: true });
  });

  it("retries a 429 and a 5xx with one idempotency key, then succeeds", async () => {
    const { fetch, calls } = recorder([429, 502, 200]);
    await provider(fetch).send(magicLink());
    expect(calls).toHaveLength(3);
    expect(new Set(calls.map((c) => c.headers["Idempotency-Key"]))).toEqual(new Set(["idem-1"]));
    expect(new Set(calls.map((c) => c.raw)).size).toBe(1);
  });

  it("does not retry a 401, and the error never carries the key", async () => {
    const { fetch, calls } = recorder([401]);
    const error = await provider(fetch).send(magicLink()).then(
      () => null,
      (e: unknown) => e,
    );
    expect(calls).toHaveLength(1);
    expect(isEmailError(error) && error.kind === "unauthorized" && error.status === 401).toBe(true);
    expect(String((error as Error).message)).not.toContain(FAKE_KEY);
  });

  it("surfaces a network fault as transport after the last attempt", async () => {
    let n = 0;
    const failing: ResendFetch = async () => {
      n += 1;
      throw new TypeError("fetch failed");
    };
    const error = await provider(failing, { maxAttempts: 2 }).send(magicLink()).then(
      () => null,
      (e: unknown) => e,
    );
    expect(n).toBe(2);
    expect(isEmailError(error) && error.kind === "transport" && error.attempts === 2).toBe(true);
  });
});
