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
  type OutboundProspect,
} from "@/lib/providers/outbound";
import { listProspectSlugs, loadProspect, saveProspect, type StoreRoots } from "@/app/_lib/sites/store";
import { facts } from "@/app/_lib/ops/testing";
import { GET, POST } from "@/app/api/unsubscribe/route";
import { unsubscribeComposeDeps } from "@/app/api/unsubscribe/token";
import { isSuppressed, suppressionGate, type SuppressionStoreRoot } from "./store";

/**
 * The proving tests INV-25 enforcement item 3 names, end to end, with nothing
 * faked but the transport: the real composer builds the message and its
 * footer link with the real mint function, the real unsubscribe endpoint
 * takes the click, the real store records it, and the real outbound send path
 * (the fake is only the transport behind `createOutboundEmailProvider`) asks
 * the real store before delivering.
 *
 * The click is simulated the way a person makes it: GET the footer URL out of
 * the delivered outbox record, read the confirm page's hidden fields, POST
 * them back. Nothing in between is shortcut.
 *
 * Not a test file: a suite definition, run by `inv25-proof.test.ts` (files,
 * or the in-memory fake under DATA_BACKEND=postgres) and by
 * `inv25-proof.pg.test.ts` (a scratch Postgres with 0001 to 0010 applied), so
 * the same proof holds against every backing the store can have (ADR-0017).
 */

export interface Inv25Backing {
  /** Installs the backing for one test (a Db, or nothing for files). */
  install(): Promise<void> | void;
  uninstall(): Promise<void> | void;
  /**
   * Deletes the prospect record for a slug the way an operator would: its
   * directory (files) or its tenants row (postgres). Null when the backing
   * offers no delete (the in-memory fake: the db interface has none on
   * purpose), in which case that one case is skipped here and proven by the
   * scratch-Postgres run.
   */
  deleteProspect: ((slug: string, roots: StoreRoots) => Promise<void>) | null;
}

const ORIGIN = "https://customerready.app";
const SECRET = "inv25-proof-unsubscribe-secret-0123456789";
const COMPOSE_ENV = { OUTBOUND_POSTAL_ADDRESS: "PO Box 4100, Ferndale, MI 48220" };

/**
 * The prospect every send here names: a real business, flag present and
 * false. O-SG1 made the flag a required boolean, so the empty record this
 * suite used to pass no longer compiles. A test harness, so a literal; a
 * non-test send reads it from the store (`send-sites.test.ts`).
 */
const REAL_PROSPECT: OutboundProspect = { sample: false };

export function defineInv25ProofSuite(label: string, backing: Inv25Backing): void {
  let dir: string;
  let root: SuppressionStoreRoot;
  let roots: StoreRoots;
  let outboxDir: string;
  let provider: OutboundEmailProvider;

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), "northlight-inv25-"));
    root = { suppressionRoot: join(dir, "suppression") };
    roots = { prospectsRoot: join(dir, "prospects"), sitesRoot: join(dir, "sites") };
    outboxDir = join(dir, "outbound-outbox");
    process.env.NORTHLIGHT_SUPPRESSION_DIR = root.suppressionRoot;
    process.env.OUTBOUND_UNSUBSCRIBE_SECRET = SECRET;
    await backing.install();
    provider = fakeOutboundEmailProvider({ gate: suppressionGate(root), outbox: { dir: outboxDir }, logger: () => {} });
  });

  afterEach(async () => {
    await backing.uninstall();
    rmSync(dir, { recursive: true, force: true });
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
          previewUrl: "https://testbed-roofing.customerready.app/?k=preview-token",
          sender: { fromName: "Brendan at CustomerReady", fromAddress: "brendan@go.customerready.test", replyTo: "brendan@customerready.test" },
        },
      },
      { ...unsubscribeComposeDeps(ORIGIN), env: COMPOSE_ENV },
    );
  }

  async function sendTo(to: string) {
    return provider.send({ message: await compose(to), recipientSource: "owner_provided", prospect: REAL_PROSPECT });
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

  describe(`INV-25 proof (${label}): the send path refuses an address that opted out`, () => {
    it("opt out, then attempt the send: typed refusal and an empty outbox", async () => {
      const message = await compose("owner@example.com");
      await optOutVia(message.footer.unsubscribeUrl);

      const result = await provider.send({ message, recipientSource: "owner_provided", prospect: REAL_PROSPECT });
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
      expect(await isSuppressed("owner@example.com", root)).toBe(false);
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
      expect(await isSuppressed("mixed.case@example.org", root)).toBe(true);
      expect(await sendTo("mixed.case@example.org")).toEqual({ sent: false, reason: "suppressed" });

      expect(outbox()).toEqual([]);
    });

    it.runIf(backing.deleteProspect !== null)("survives deleting and re-creating the prospect record", async () => {
      const remove = backing.deleteProspect!;
      await saveProspect({ slug: "testbed-roofing", facts: facts({ email: "owner@example.com" }) }, roots);
      expect((await loadProspect("testbed-roofing", roots))?.facts.email).toBe("owner@example.com");

      await optOutVia((await compose("owner@example.com")).footer.unsubscribeUrl);

      await remove("testbed-roofing", roots);
      expect(await loadProspect("testbed-roofing", roots)).toBeNull();
      expect(await sendTo("owner@example.com")).toEqual({ sent: false, reason: "suppressed" });

      await saveProspect({ slug: "testbed-roofing", facts: facts({ email: "owner@example.com" }) }, roots);
      expect(await loadProspect("testbed-roofing", roots)).not.toBeNull();
      expect(await sendTo("owner@example.com")).toEqual({ sent: false, reason: "suppressed" });
      expect(outbox()).toEqual([]);
    });

    it("accepts an opt-out from an address that matches no prospect record (a forwarded message)", async () => {
      expect(await listProspectSlugs(roots)).toEqual([]);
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
}
