import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { referenceDoc, withReference } from "@/test/reference-docs";
import { tierById } from "@/lib/providers/billing";
import { DISCLOSURE_GBP, DOMAIN_IF_WE_REGISTER, EXPORT_PROFILE, EXPORT_SITE, EXPORT_SITE_NO_DOMAIN } from "@/lib/render/html";
import { disclosureFee } from "@/app/_lib/billing/copy";
import * as copy from "./copy";
import {
  canceledSiteLine,
  composeMagicLinkEmail,
  composeNotice,
  composeReceiptEmail,
  composeSubscriptionCanceledEmail,
  exportProfileSentence,
  exportSiteSentence,
  MAGIC_LINK_NOTICE,
  MAGIC_LINK_NOTICE_V2,
  MAGIC_LINK_NOTICE_WIRED,
  magicLinkTtlMinutes,
  magicLinkWorksOnceLine,
  noticeBlockText,
  noticeDate,
  NoticeCompositionError,
  PINNED_NOTICES,
  RECEIPT_NOTICE,
  RECEIPT_NOTICE_V1,
  SUBSCRIPTION_CANCELED_NOTICE,
  type PinnedNotice,
} from "./notices";

/**
 * INV-28 ruling 2026-09-27, "How the approved text is pinned": the copy
 * module's entries, rendered as `key = value` lines, are byte-equal to the
 * block after the ruling's marker, and hash to the pin in the ruling's table.
 * Both are read from docs/03 itself, so neither side can drift alone.
 */

const DOC = referenceDoc("docs/03-compliance.md");
const sha = (value: string) => createHash("sha256").update(value, "utf8").digest("hex");

function approvedBlock(template: string, version: number): string {
  const marker = `**Approved verbatim as transactional notice \`${template}\`, version ${version}**`;
  const at = DOC.indexOf(marker);
  expect(at, marker).toBeGreaterThan(0);
  expect(DOC.indexOf(marker, at + 1), `${marker} appears once`).toBe(-1);
  const rest = DOC.slice(at + marker.length);
  const start = rest.indexOf("```text\n") + "```text\n".length;
  return rest.slice(start, rest.indexOf("\n```", start));
}

function pinFromTable(template: string, version: number): string {
  const row = new RegExp("^\\| `" + template + "` \\| " + version + " \\| `([0-9a-f]{64})` \\|$", "m").exec(DOC);
  expect(row, `${template} v${version} in the pins table`).not.toBeNull();
  return row![1]!;
}

const NOW = new Date("2026-09-27T16:00:00.000Z");
const SITE = "https://vandenberg-roofing.customerready.app/?k=abc123";
const TIER = tierById("growth");

describe("the customer notices are the approved blocks, byte for byte", () => {
  for (const notice of PINNED_NOTICES) {
    it(`${notice.template} version ${notice.version}: entries equal the block, and the hash equals the pin`, () => {
      withReference((e) => e(noticeBlockText(notice)).toBe(approvedBlock(notice.template, notice.version)));
      expect(sha(noticeBlockText(notice))).toBe(notice.sha256);
      withReference((e) => e(pinFromTable(notice.template, notice.version)).toBe(notice.sha256));
    });
  }

  it("the pins are the ruling's, typed here too so a doc edit alone cannot move them", () => {
    expect(MAGIC_LINK_NOTICE.sha256).toBe("800901619e3f8b7b8acad89d4676c3337781d4cf4c3bcb7e6614f6588ae07bbd");
    expect(MAGIC_LINK_NOTICE_V2.sha256).toBe("6ba41739a6615e2d5ceef865130c48263eb5b8199a7dbec7a4ee252c066fbb44");
    expect(RECEIPT_NOTICE_V1.sha256).toBe("ac4692039291530812de58ece5461416e1c679d378f141135821b68cd8be6b2d");
    expect(RECEIPT_NOTICE.sha256).toBe("73887c383774202fa359491a479898a99170e73ed604f6571310bbc67ba49750");
    expect(SUBSCRIPTION_CANCELED_NOTICE.sha256).toBe("9dc2bd93fc4e7513440d1e46f0357708b147812c0053b298416be14381c93862");
  });

  it("magic_link version 1 carries no works-once claim", () => {
    expect(noticeBlockText(MAGIC_LINK_NOTICE)).not.toMatch(/works once/i);
  });

  it("magic_link version 2 is version 1 with the works-once words and nothing else, and it is the wired version", () => {
    expect(noticeBlockText(MAGIC_LINK_NOTICE_V2)).toBe(noticeBlockText(MAGIC_LINK_NOTICE).replace("It expires in", "It works once and expires in"));
    expect(MAGIC_LINK_NOTICE_WIRED).toBe(MAGIC_LINK_NOTICE_V2);
    expect(MAGIC_LINK_NOTICE_V2.version).toBe(2);
  });

  it("the receipt's domain_line.none is the shared conditional domain sentence the checkout and offer surfaces read", () => {
    expect(new Map(RECEIPT_NOTICE.entries).get("domain_line.none")).toBe(DOMAIN_IF_WE_REGISTER);
    expect(DOMAIN_IF_WE_REGISTER).toBe("We do not offer domain registration yet.");
  });
});

describe("composeMagicLinkEmail", () => {
  it("fills the approved block with the business name, the link and the TTL in minutes", () => {
    const link = "http://localhost:3000/account/verify?token=abc";
    const email = composeMagicLinkEmail({ businessName: "Vandenberg Roofing", linkUrl: link });
    expect(email.subject).toBe("Your CustomerReady sign-in link");
    expect(email.text).toBe(
      [
        "Hi,",
        "Tap this link to sign in to Vandenberg Roofing's CustomerReady account:",
        link,
        "It works once and expires in 15 minutes. If you didn't ask for this, ignore it. Nothing happens.",
        "CustomerReady, a product of The North.",
      ].join("\n\n"),
    );
  });

  it("throws rather than rounding a TTL that is not whole minutes, and on a missing fact or a non-web link", () => {
    expect(() => composeMagicLinkEmail({ businessName: "A", linkUrl: "https://a.example/x", ttlSeconds: 90 })).toThrow(NoticeCompositionError);
    expect(() => composeMagicLinkEmail({ businessName: "", linkUrl: "https://a.example/x" })).toThrow(NoticeCompositionError);
    expect(() => composeMagicLinkEmail({ businessName: "A", linkUrl: "javascript:alert(1)" })).toThrow(NoticeCompositionError);
  });

  it("the TTL helper and the claim page's works-once sentence use the same minutes, and throw on a part minute", () => {
    expect(magicLinkTtlMinutes()).toBe("15");
    expect(magicLinkWorksOnceLine()).toBe("It works once and expires in 15 minutes.");
    expect(magicLinkWorksOnceLine(1800)).toBe("It works once and expires in 30 minutes.");
    expect(() => magicLinkTtlMinutes(90)).toThrow(NoticeCompositionError);
    expect(() => magicLinkWorksOnceLine(90)).toThrow(NoticeCompositionError);
    const email = composeMagicLinkEmail({ businessName: "A", linkUrl: "https://a.example/x" });
    expect(email.text).toContain(magicLinkWorksOnceLine());
  });
});

describe("composeReceiptEmail", () => {
  const base = {
    tier: TIER,
    payment: { mode: "test" as const, paidAt: new Date("2026-09-27T15:00:00.000Z") },
    nextChargeAt: new Date("2026-10-27T15:00:00.000Z"),
    accountUrl: "http://localhost:3000/account",
    siteUrl: SITE,
    domain: { kind: "none" as const },
    now: NOW,
  };

  it("a test receipt: fee line, test paid line, next charge, disclosure, links, the no-domain line", () => {
    const email = composeReceiptEmail(base);
    expect(email.subject).toBe("Your CustomerReady receipt");
    expect(email.text.split("\n\n")).toEqual([
      "Hi,",
      "Thanks. Here's your receipt.",
      disclosureFee(TIER),
      "Billed Sunday, September 27 in test mode. No real card was charged.",
      "Next charge: Tuesday, October 27.",
      DISCLOSURE_GBP,
      "Cancel any time from your account page. No fee, no notice period.",
      "http://localhost:3000/account",
      "We do not offer domain registration yet.",
      "Your site:",
      SITE,
      "CustomerReady, a product of The North.",
    ]);
  });

  it("drops the next charge paragraph when none is scheduled, and says the live amount paid", () => {
    const email = composeReceiptEmail({
      ...base,
      nextChargeAt: null,
      payment: { mode: "live", paidAt: new Date("2026-09-27T15:00:00.000Z"), amountPaidUsd: 149.5 },
    });
    expect(email.text).not.toContain("Next charge");
    expect(email.text).toContain("Paid $149.50 on Sunday, September 27.");
    expect(email.text).not.toContain("\n\n\n");
  });

  it("the domain line follows the domain record", () => {
    expect(composeReceiptEmail({ ...base, domain: { kind: "brought" } }).text).toContain("The domain you brought stays where it is. We never hold it.");
    expect(composeReceiptEmail({ ...base, domain: { kind: "registered" } }).text).toContain(
      "The domain is in your name. It stays that way whether you stay or not.",
    );
    expect(composeReceiptEmail(base).text).not.toContain("in your name. It stays");
  });

  it("refuses a site link that is not only the site link", () => {
    expect(() => composeReceiptEmail({ ...base, siteUrl: "https://a.customerready.app/u/token" })).toThrow(NoticeCompositionError);
    expect(() => composeReceiptEmail({ ...base, siteUrl: "http://localhost:3000/account/verify?token=x" })).toThrow(NoticeCompositionError);
  });
});

describe("composeSubscriptionCanceledEmail", () => {
  const base = {
    businessName: "Vandenberg Roofing",
    tierName: "Growth",
    canceledAt: new Date("2026-09-27T15:00:00.000Z"),
    ends: { timing: "immediately" as const },
    site: { kind: "up" as const },
    profileManagerAccess: false,
    domain: { kind: "none" as const },
    test: true,
    now: NOW,
  };

  it("today's tenant: immediate, site up, no profile sentence, the no-domain site sentence, the test line", () => {
    const email = composeSubscriptionCanceledEmail(base);
    expect(email.subject).toBe("Your CustomerReady plan is canceled");
    expect(email.text.split("\n\n")).toEqual([
      "Hi,",
      "You canceled Vandenberg Roofing's Growth plan on Sunday, September 27. No fee, no notice period.",
      "Your plan has ended. You won't be charged again.",
      "Your site is still up. If that changes, we'll email you first.",
      EXPORT_SITE_NO_DOMAIN,
      "To get your export, reply to this email.",
      "This is a test. No real card was ever charged.",
      "CustomerReady, a product of The North.",
    ]);
    expect(email.text).not.toMatch(/\bdomain\b/);
    expect(email.text).not.toContain(EXPORT_PROFILE);
  });

  it("with manager access and a registered domain: profile first, then the domain sentence, never merged", () => {
    const paragraphs = composeSubscriptionCanceledEmail({ ...base, profileManagerAccess: true, domain: { kind: "registered" }, test: false }).text.split("\n\n");
    const profileAt = paragraphs.indexOf(EXPORT_PROFILE);
    expect(profileAt).toBeGreaterThan(0);
    expect(paragraphs[profileAt + 1]).toBe(EXPORT_SITE);
    expect(paragraphs).not.toContain("This is a test. No real card was ever charged.");
  });

  it("a brought domain still gets the no-domain sentence (we have not verified its registrant)", () => {
    expect(composeSubscriptionCanceledEmail({ ...base, domain: { kind: "brought" } }).text).toContain(EXPORT_SITE_NO_DOMAIN);
  });

  it("the other approved branches compose from their dates", () => {
    const text = composeSubscriptionCanceledEmail({
      ...base,
      ends: { timing: "at_period_end", endsAt: new Date("2026-10-27T15:00:00.000Z") },
      site: { kind: "takedown_scheduled", offOn: new Date("2027-01-04T15:00:00.000Z") },
    }).text;
    expect(text).toContain("Your plan ends on Tuesday, October 27. You won't be charged after that.");
    expect(text).toContain("Your site stays up until Monday, January 4, 2027.");
  });
});

describe("composeNotice's own rules", () => {
  const notice: PinnedNotice = {
    template: "receipt",
    version: 0,
    sha256: "",
    entries: [
      ["subject", "S"],
      ["body.1", "Hi {name},"],
      ["body.2", "{choice}"],
      ["body.3", "{maybe}"],
      ["choice.a", "A line."],
    ],
    optional: ["maybe"],
  };

  it("throws on a missing fact, a missing required branch, an unknown branch, and a multi-line fact", () => {
    expect(() => composeNotice(notice, { facts: {}, branches: { choice: "a" } })).toThrow(NoticeCompositionError);
    expect(() => composeNotice(notice, { facts: { name: "N" } })).toThrow(NoticeCompositionError);
    expect(() => composeNotice(notice, { facts: { name: "N" }, branches: { choice: "b" } })).toThrow(NoticeCompositionError);
    expect(() => composeNotice(notice, { facts: { name: "N\nBcc: x" }, branches: { choice: "a" } })).toThrow(NoticeCompositionError);
  });

  it("drops an optional slot with its blank line", () => {
    expect(composeNotice(notice, { facts: { name: "N" }, branches: { choice: "a" } }).text).toBe("Hi N,\n\nA line.");
    expect(composeNotice(notice, { facts: { name: "N", maybe: "More." }, branches: { choice: "a" } }).text).toBe("Hi N,\n\nA line.\n\nMore.");
  });
});

describe("noticeDate", () => {
  it("reads America/Detroit, weekday and month, the year only when not the current one", () => {
    expect(noticeDate(new Date("2026-09-27T15:00:00.000Z"), NOW)).toBe("Sunday, September 27");
    // 02:00 UTC on the 28th is still the 27th in Detroit.
    expect(noticeDate(new Date("2026-09-28T02:00:00.000Z"), NOW)).toBe("Sunday, September 27");
    expect(noticeDate(new Date("2027-01-04T15:00:00.000Z"), NOW)).toBe("Monday, January 4, 2027");
    expect(() => noticeDate(new Date("nope"), NOW)).toThrow();
  });
});

describe("INV-26 ruling 2026-09-27: the export sentence on a tenant's own surfaces", () => {
  it("EXPORT_SITE_NO_DOMAIN is the ruling's text, and EXPORT_SITE with the domain clause removed and nothing else", () => {
    expect(EXPORT_SITE_NO_DOMAIN).toBe("The site and the writing are yours. Ask and we export them to you.");
    expect(EXPORT_SITE.replace("The site, the writing and the domain are", "The site and the writing are")).toBe(EXPORT_SITE_NO_DOMAIN);
    withReference((e) => e(DOC).toContain(`\`EXPORT_SITE_NO_DOMAIN\`: "${EXPORT_SITE_NO_DOMAIN}"`));
  });

  it("the tenant surface chooses from the domain record: the domain word only for a registered domain", () => {
    expect(exportSiteSentence({ kind: "none" })).toBe(EXPORT_SITE_NO_DOMAIN);
    expect(exportSiteSentence({ kind: "brought" })).toBe(EXPORT_SITE_NO_DOMAIN);
    expect(exportSiteSentence({ kind: "registered" })).toBe(EXPORT_SITE);
  });

  it("EXPORT_PROFILE renders on a tenant surface only with manager access", () => {
    expect(exportProfileSentence(false)).toBeNull();
    expect(exportProfileSentence(true)).toBe(EXPORT_PROFILE);
  });

  it("the canceled site line is the notices' approved `up` branch", () => {
    expect(canceledSiteLine({ kind: "up" })).toBe("Your site is still up. If that changes, we'll email you first.");
  });
});

describe("the account page lines (INV-28 ruling 2026-09-27)", () => {
  it("canceled and paused are the ruling's words", () => {
    expect(copy.ACCOUNT_STATE_COPY.canceled).toBe("Your plan is canceled and will not renew. If you have an unpaid bill, we still charge your card for it.");
    // Issue #251: the paused line says the public site is offline, not that it stays up.
    expect(copy.ACCOUNT_STATE_COPY.paused).toBe(
      "Your plan is paused. You won't be charged for the time it's paused. Your public site is offline until your plan turns back on. If your site changed while it was paused, it can go back up after you review it. Your private link still works.",
    );
    expect(copy.ACCOUNT_STATE_COPY.paused).not.toMatch(/stays up/);
  });

  it("the retired exports are gone from the copy module", () => {
    const exported = Object.keys(copy);
    for (const retired of ["CANCELED_KEEPS", "magicLinkBody", "receiptBody", "MAGIC_LINK_SUBJECT", "RECEIPT_SUBJECT"]) {
      expect(exported, retired).not.toContain(retired);
    }
  });

  it("the retired lines appear nowhere in the app's source", () => {
    const retired = [
      "We've stopped writing, posting, and watching your profile.",
      "You keep the domain, the Google Business Profile, and everything on the site as it stands today.",
      "This link works once",
      "Renews on the",
      "[ View Your Site ]",
      "CANCELED_KEEPS",
      "magicLinkBody",
      "receiptBody",
    ];
    const self = join(process.cwd(), "src/app/_lib/accounts/notices.test.ts");
    for (const file of sourceFiles(join(process.cwd(), "src"))) {
      if (file === self) continue;
      const text = readFileSync(file, "utf8");
      for (const line of retired) expect(text.includes(line), `${line} in ${file}`).toBe(false);
    }
  });
});

function sourceFiles(root: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(root)) {
    const path = join(root, name);
    if (statSync(path).isDirectory()) out.push(...sourceFiles(path));
    else if (/\.(ts|tsx)$/.test(name)) out.push(path);
  }
  return out;
}
