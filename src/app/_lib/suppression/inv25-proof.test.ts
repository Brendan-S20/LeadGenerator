import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import {
  composeOutbound,
  fakeOutboundEmailProvider,
  type OutboundEmailProvider,
  type OutboundOutboxRecord,
} from "@/lib/providers/outbound";
import { loadProspect } from "@/app/_lib/sites/store";
import { facts, makeOpsFixture, writeProspect, type OpsFixture } from "@/app/_lib/ops/testing";
import { GET, POST } from "@/app/api/unsubscribe/route";
import { unsubscribeComposeDeps } from "@/app/api/unsubscribe/token";
import { isSuppressed, suppressionGate, type SuppressionStoreRoot } from "./store";

/**
 * The proving tests INV-25 enforcement item 3 names, end to end, with nothing
 * faked but the transport: the real composer builds the message and its
 * footer link with the real mint function, the real unsubscribe endpoint
 * takes the click, the real file store records it, and the real outbound
 * send path (the fake is only the transport behind `createOutboundEmailProvider`)
 * asks the real store before delivering.
 *
 * The click is simulated the way a person makes it: GET the footer URL out of
 * the delivered outbox record, read the confirm page's hidden fields, POST
 * them back. Nothing in between is shortcut.
 */

const ORIGIN = "https://app.northlight.io";
const SECRET = "inv25-proof-unsubscribe-secret-0123456789";
const COMPOSE_ENV = { OUTBOUND_POSTAL_ADDRESS: "PO Box 4100, Ferndale, MI 48220" };

let dir: string;
let root: SuppressionStoreRoot;
let outboxDir: string;
let provider: OutboundEmailProvider;
let ops: OpsFixture;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "northlight-inv25-"));
  root = { suppressionRoot: join(dir, "suppression") };
  outboxDir = join(dir, "outbound-outbox");
  process.env.NORTHLIGHT_SUPPRESSION_DIR = root.suppressionRoot;
  process.env.OUTBOUND_UNSUBSCRIBE_SECRET = SECRET;
  provider = fakeOutboundEmailProvider({ gate: suppressionGate(root), outbox: { dir: outboxDir }, logger: () => {} });
  ops = makeOpsFixture();
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  ops.cleanup();
  delete process.env.NORTHLIGHT_SUPPRESSION_DIR;
  delete process.env.OUTBOUND_UNSUBSCRIBE_SECRET;
});

/** One campaign's message to one recipient, composed fresh as a re-send would be. */
function compose(to: string) {
  return composeOutbound(
    {
      template: "preview_invite",
      to,
      data: {
        previewUrl: "https://testbed-roofing.northlight.site/?k=preview-token",
        sender: { fromName: "Brendan at Northlight", fromAddress: "brendan@go.northlight.io", replyTo: "brendan@northlight.io" },
      },
    },
    { ...unsubscribeComposeDeps(ORIGIN), env: COMPOSE_ENV },
  );
}

async function sendTo(to: string) {
  return provider.send({ message: await compose(to), recipientSource: "owner_provided" });
}

function outbox(): OutboundOutboxRecord[] {
  if (!existsSync(outboxDir)) return [];
  return readdirSync(outboxDir)
    .sort()
    .map((name) => JSON.parse(readFileSync(join(outboxDir, name), "utf8")) as OutboundOutboxRecord);
}

/** GET the link, as a scanner or a person does. Returns the confirm page's hidden fields. */
async function openLink(url: string): Promise<Record<string, string>> {
  const res = await GET(new NextRequest(new URL(url), { method: "GET" }));
  expect(res.status).toBe(200);
  const html = await res.text();
  const fields: Record<string, string> = {};
  for (const m of html.matchAll(/<input type="hidden" name="([a-z]+)" value="([^"]*)">/g)) fields[m[1]!] = m[2]!;
  return fields;
}

/** Press the button: POST the hidden fields to the form's action, no cookie, no session. */
async function pressUnsubscribe(fields: Record<string, string>): Promise<Response> {
  return POST(
    new NextRequest(new URL("/api/unsubscribe", ORIGIN), {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(fields).toString(),
    }),
  );
}

async function optOutVia(url: string): Promise<void> {
  const res = await pressUnsubscribe(await openLink(url));
  expect(res.status).toBe(200);
}

describe("INV-25 proof: the send path refuses an address that opted out", () => {
  it("opt out, then attempt the send: typed refusal and an empty outbox", async () => {
    const message = await compose("owner@example.com");
    await optOutVia(message.footer.unsubscribeUrl);

    const result = await provider.send({ message, recipientSource: "owner_provided" });
    expect(result).toEqual({ sent: false, reason: "suppressed" });
    expect(outbox()).toEqual([]);
  });

  it("the named re-send case: send 1 delivers, the recipient clicks the link in it, the re-send is refused", async () => {
    const first = await sendTo("owner@example.com");
    expect(first.sent).toBe(true);
    const delivered = outbox();
    expect(delivered).toHaveLength(1);

    // The link comes out of the delivered message, not from a helper.
    const link = delivered[0]!.footer.unsubscribeUrl;
    expect(delivered[0]!.text).toContain(link);

    // A mail scanner prefetches the link. GET must not suppress.
    const fields = await openLink(link);
    expect(isSuppressed("owner@example.com", root)).toBe(false);
    const stillSends = await sendTo("owner@example.com");
    expect(stillSends.sent).toBe(true);
    expect(outbox()).toHaveLength(2);

    // The person presses the button. POST suppresses.
    const res = await pressUnsubscribe(fields);
    expect(res.status).toBe(200);

    const resend = await sendTo("owner@example.com");
    expect(resend).toEqual({ sent: false, reason: "suppressed" });
    expect(outbox()).toHaveLength(2);
  });

  it("refuses the address under different casing and surrounding whitespace, in both directions", async () => {
    await optOutVia((await compose("owner@example.com")).footer.unsubscribeUrl);
    for (const variant of ["OWNER@EXAMPLE.COM", "  Owner@Example.com\t", "\nowner@example.com "]) {
      expect(await sendTo(variant)).toEqual({ sent: false, reason: "suppressed" });
    }

    // Opting out from a message composed to a messy address suppresses the clean one.
    await optOutVia((await compose("  Mixed.Case@Example.ORG ")).footer.unsubscribeUrl);
    expect(isSuppressed("mixed.case@example.org", root)).toBe(true);
    expect(await sendTo("mixed.case@example.org")).toEqual({ sent: false, reason: "suppressed" });

    expect(outbox()).toEqual([]);
  });

  it("survives deleting and re-creating the prospect record", async () => {
    writeProspect(ops.roots, "testbed-roofing", { facts: facts({ email: "owner@example.com" }) });
    expect(loadProspect("testbed-roofing", ops.roots)?.facts.email).toBe("owner@example.com");

    await optOutVia((await compose("owner@example.com")).footer.unsubscribeUrl);

    rmSync(join(ops.roots.prospectsRoot, "testbed-roofing"), { recursive: true, force: true });
    expect(loadProspect("testbed-roofing", ops.roots)).toBeNull();
    expect(await sendTo("owner@example.com")).toEqual({ sent: false, reason: "suppressed" });

    writeProspect(ops.roots, "testbed-roofing", { facts: facts({ email: "owner@example.com" }) });
    expect(loadProspect("testbed-roofing", ops.roots)).not.toBeNull();
    expect(await sendTo("owner@example.com")).toEqual({ sent: false, reason: "suppressed" });
    expect(outbox()).toEqual([]);
  });

  it("accepts an opt-out from an address that matches no prospect record (a forwarded message)", async () => {
    expect(existsSync(ops.roots.prospectsRoot)).toBe(false);
    await optOutVia((await compose("forwarded-to@elsewhere.example")).footer.unsubscribeUrl);
    expect(await sendTo("forwarded-to@elsewhere.example")).toEqual({ sent: false, reason: "suppressed" });
  });

  it("does not suppress anyone else", async () => {
    await optOutVia((await compose("owner@example.com")).footer.unsubscribeUrl);
    const other = await sendTo("someone-else@example.com");
    expect(other.sent).toBe(true);
    expect(outbox().map((r) => r.to)).toEqual(["someone-else@example.com"]);
  });
});
