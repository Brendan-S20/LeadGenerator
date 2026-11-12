/**
 * The two owner photo emails end to end through the transactional provider,
 * with nothing standing in for it: the app's own composers and its production
 * sender (`transactionalPhotoEmailSender`), the provider's outbox fake, and
 * the file it writes read back off disk. This is the evidence the INV-14
 * ruling's U2 (the reply-to is the watched inbox) and U7 (spec 9.7's
 * recommended link email is the one sent) ask for at the provider boundary.
 * The app's REAL_OWNER_LINK_CONDITIONS flip (issue #66) rests on this, on
 * `src/app/_lib/photos/proof.test.ts` (the live SMTP adapter's real Reply-To
 * header) and on the delivered proof email's headers posted on #66.
 */

import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { composeLinkEmail, composePhotosUpEmail, transactionalPhotoEmailSender, watchedReplyTo } from "@/app/_lib/photos/email";
import { linkEmail, photosUpEmail } from "@/app/_lib/photos/copy";
import type { OutboxRecord } from "./outbox";

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "northlight-photo-emails-"));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

function outbox(): OutboxRecord[] {
  return readdirSync(dir)
    .sort()
    .map((f) => JSON.parse(readFileSync(join(dir, f), "utf8")) as OutboxRecord);
}

const LINK = "https://app.northlight.example/u/tok_ABCDEFGHIJKLMNOP";
const SITE = "https://alpha-roofing.customerready.app/?k=share_token_1";

describe("owner photo emails through the provider (U2, U7)", () => {
  it("the link email goes out as spec 9.7's recommended variant, reply-to the watched inbox from NORTHLIGHT_REPLY_TO", async () => {
    const env = { NORTHLIGHT_OUTBOX_DIR: dir, NORTHLIGHT_REPLY_TO: " Photos@Northlight.Example " };
    const replyTo = watchedReplyTo(env);
    expect(replyTo).toBe("photos@northlight.example");
    const sender = transactionalPhotoEmailSender(env);
    expect(sender).not.toBeNull();

    await sender!.send(composeLinkEmail({ to: "owner@alpha.example", replyTo: replyTo!, businessName: "Alpha Roofing", linkUrl: LINK }));

    const [record, ...rest] = outbox();
    expect(rest).toEqual([]);
    expect(record).toMatchObject({ to: "owner@alpha.example", replyTo: "photos@northlight.example", template: "photo_link", marker: "TEST" });
    const copy = linkEmail("Alpha Roofing", LINK);
    expect(record!.data).toEqual({ businessName: "Alpha Roofing", linkUrl: LINK, subject: copy.subject, text: copy.paragraphs.join("\n\n") });
    const text = (record!.data as { text: string }).text;
    expect(text).toContain("nothing goes up until I've looked at it.");
    expect(text.split("\n\n")).toContain(LINK);
  });

  it("the photos-up email carries the same reply-to, the copy module's words and a link, and no photo", async () => {
    const env = { NORTHLIGHT_OUTBOX_DIR: dir, NORTHLIGHT_REPLY_TO: "photos@northlight.example" };
    const sender = transactionalPhotoEmailSender(env)!;
    await sender.send(
      composePhotosUpEmail({ to: "owner@alpha.example", replyTo: watchedReplyTo(env)!, businessName: "Alpha Roofing", siteUrl: SITE, added: 2, removed: 0 }),
    );
    const [record] = outbox();
    expect(record).toMatchObject({ replyTo: "photos@northlight.example", template: "photos_up" });
    const copy = photosUpEmail("Alpha Roofing", SITE, { added: 2, removed: 0 });
    expect(record!.data).toEqual({ businessName: "Alpha Roofing", siteUrl: SITE, added: 2, removed: 0, subject: copy.subject, text: copy.paragraphs.join("\n\n") });
    expect(Object.keys(record!.data as object).sort()).toEqual(["added", "businessName", "removed", "siteUrl", "subject", "text"]);
    expect(JSON.stringify(record)).not.toMatch(/owner-photos\/|\/_media\/|\.(avif|webp|jpe?g)\b/);
  });

  it("no sender exists under DATA_BACKEND=postgres, so nothing is recorded as sent to a real owner", () => {
    expect(transactionalPhotoEmailSender({ DATA_BACKEND: "postgres", NORTHLIGHT_OUTBOX_DIR: dir, NORTHLIGHT_REPLY_TO: "photos@northlight.example" })).toBeNull();
    expect(readdirSync(dir)).toEqual([]);
  });
});
