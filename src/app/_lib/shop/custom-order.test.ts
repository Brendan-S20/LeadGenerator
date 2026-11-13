import { describe, expect, it } from "vitest";
import { LEAD_FORM_COPY } from "@/lib/render/lead-form";
import { CUSTOM_ORDER_PAGE_PATH, CUSTOM_ORDER_POST_PATH } from "@/lib/schemas/custom-order";
import { issueLeadToken } from "@/app/_lib/leads/token";
import {
  CUSTOM_ORDER_INERT_OPEN,
  CUSTOM_ORDER_INTAKE_APPROVED,
  customOrderPage,
  customOrdersOn,
  pdfLooksActive,
  sniffFileType,
  storedFilename,
  validDueDate,
  withCustomOrderNavLink,
} from "./custom-order";
import { customOrdersShown, serveCustomOrderPage, type CustomOrderServeDeps } from "./custom-order-serve";

const NOW = new Date("2026-11-11T15:00:00Z");

describe("custom orders stay dark", () => {
  it("the legal gate is false in the tree, so SHOP_ENABLED alone turns nothing on", () => {
    expect(CUSTOM_ORDER_INTAKE_APPROVED).toBe(false);
    expect(customOrdersOn({ SHOP_ENABLED: "true" })).toBe(false);
    expect(customOrdersOn({}, true)).toBe(false);
    expect(customOrdersOn({ SHOP_ENABLED: "1" }, true)).toBe(false);
    expect(customOrdersOn({ SHOP_ENABLED: "true" }, true)).toBe(true);
  });
});

describe("file checks", () => {
  it("sniffs PNG, JPEG and PDF from the bytes and nothing else", () => {
    expect(sniffFileType(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]))).toBe("image/png");
    expect(sniffFileType(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe("image/jpeg");
    expect(sniffFileType(new TextEncoder().encode("%PDF-1.4"))).toBe("application/pdf");
    expect(sniffFileType(new TextEncoder().encode("<svg/>"))).toBeNull();
    expect(sniffFileType(new TextEncoder().encode("GIF89a"))).toBeNull();
    expect(sniffFileType(new Uint8Array())).toBeNull();
  });

  it("refuses PDFs naming actions that run on open", () => {
    expect(pdfLooksActive(new TextEncoder().encode("%PDF-1.7 /Type /Catalog"))).toBe(false);
    for (const name of ["JavaScript", "JS", "Launch", "EmbeddedFile", "OpenAction", "SubmitForm"]) {
      expect(pdfLooksActive(new TextEncoder().encode(`%PDF-1.7 /${name} x`)), name).toBe(true);
    }
  });

  it("stores a clean base name, or a fallback", () => {
    expect(storedFilename("C:\\Users\\dana\\logo final.png", "image/png", 0)).toBe("logo final.png");
    expect(storedFilename("../../etc/passwd.png", "image/png", 0)).toBe("passwd.png");
    expect(storedFilename("a\u0000b\nc.pdf", "application/pdf", 1)).toBe("abc.pdf");
    expect(storedFilename("", "image/jpeg", 2)).toBe("artwork-3.jpg");
    const long = storedFilename(`${"x".repeat(300)}.png`, "image/png", 0);
    expect([...long].length).toBe(120);
    expect(long.endsWith(".png")).toBe(true);
  });

  it("a due date is a real day from yesterday to two years out", () => {
    expect(validDueDate("2026-11-11", NOW)).toBe(true);
    expect(validDueDate("2026-11-10", NOW)).toBe(true);
    expect(validDueDate("2026-11-09", NOW)).toBe(false);
    expect(validDueDate("2028-11-12", NOW)).toBe(false);
    expect(validDueDate("2027-02-29", NOW)).toBe(false);
    expect(validDueDate("12/05/2026", NOW)).toBe(false);
  });
});

describe("the page", () => {
  it("inert: no action, fieldset disabled, the quote form's own off line and the phone, and no form-action needed", () => {
    const page = customOrderPage({ business: "Harbor Threads", phone: "(616) 555-0190", token: null });
    expect(page.form).toBe(false);
    expect(page.path).toBe(CUSTOM_ORDER_PAGE_PATH);
    expect(page.main).toContain(CUSTOM_ORDER_INERT_OPEN);
    expect(page.main).not.toContain("action=");
    expect(page.main).toContain(LEAD_FORM_COPY.inert);
    expect(page.main).toContain('href="tel:6165550190"');
    expect(page.main).toContain('enctype="multipart/form-data"');
    expect(page.main).toContain('type="file"');
    expect(page.main).toContain("accept=\"image/png,image/jpeg,application/pdf,.png,.jpg,.jpeg,.pdf\"");
    expect(page.main).not.toContain("<script");
    // House style: no em dash in anything a buyer reads.
    expect(page.main).not.toContain("\u2014");
  });

  it("live: posts multipart to its own origin with this response's token", () => {
    const token = issueLeadToken("harbor-threads", "k".repeat(40), NOW);
    const page = customOrderPage({ business: "Harbor Threads", phone: null, token });
    expect(page.form).toBe(true);
    expect(page.main).toContain(`action="${CUSTOM_ORDER_POST_PATH}"`);
    expect(page.main).toContain(`value="${token}"`);
    expect(page.main).not.toContain("<fieldset disabled>");
    expect(page.main).not.toContain(LEAD_FORM_COPY.inert);
  });

  it("escapes the business name", () => {
    const page = customOrderPage({ business: '<img src=x onerror="1">', phone: null, token: null });
    expect(page.main).not.toContain("<img src=x");
  });

  it("adds one Custom orders menu link, after Shop", () => {
    const html = '<nav aria-label="Main"><a href="/">Home</a><a href="/shop" aria-current="page">Shop</a></nav>';
    const once = withCustomOrderNavLink(html, false);
    expect(once).toContain('<a href="/shop" aria-current="page">Shop</a><a href="/shop/custom-order">Custom orders</a>');
    expect(withCustomOrderNavLink(once, false)).toBe(once);
    expect(withCustomOrderNavLink(html, true)).toContain('<a href="/shop">Shop</a><a href="/shop/custom-order" aria-current="page">Custom orders</a>');
  });
});

describe("serveCustomOrderPage", () => {
  const HOME =
    '<!doctype html><html><head><title>Harbor</title><meta name="description" content="x"><link rel="canonical" href="https://harbor.example/"></head><body><nav aria-label="Main"><a href="/">Home</a></nav><main id="main">home</main></body></html>';
  const deps = (patch: Partial<CustomOrderServeDeps> = {}): CustomOrderServeDeps => ({
    shopOn: true,
    intakeOn: false,
    pack: async () => "apparel_print",
    business: async () => ({ name: "Harbor Threads", phone: "(616) 555-0190" }),
    state: async () => ({ live: false, reason: "preview" }),
    files: () => null,
    now: () => NOW,
    ...patch,
  });

  it("is not served with the shop off, on another pack, or on another path", async () => {
    expect(await serveCustomOrderPage("harbor", CUSTOM_ORDER_PAGE_PATH, HOME, "preview", deps({ shopOn: false }))).toBeNull();
    expect(await serveCustomOrderPage("harbor", CUSTOM_ORDER_PAGE_PATH, HOME, "preview", deps({ pack: async () => "trades_emergency" }))).toBeNull();
    expect(await serveCustomOrderPage("harbor", "/shop", HOME, "preview", deps())).toBeNull();
    expect(await customOrdersShown("harbor", deps({ shopOn: false }))).toBe(false);
  });

  it("serves inert in the site's chrome with the shop on, and never reads eligibility while intake is off", async () => {
    let reads = 0;
    const out = await serveCustomOrderPage("harbor", CUSTOM_ORDER_PAGE_PATH, HOME, "public", deps({ state: async () => (reads++, { live: false, reason: "preview" }) }));
    expect(out?.kind).toBe("page");
    if (out?.kind !== "page") return;
    expect(out.live).toBe(false);
    expect(out.html).toContain("<title>Custom orders | Harbor Threads</title>");
    expect(out.html).toContain('<link rel="canonical" href="https://harbor.example/shop/custom-order">');
    expect(out.html).toContain('href="/shop/custom-order" aria-current="page"');
    expect(reads).toBe(0);
  });
});

describe("compliance #192 review: F2, F4 and F6", () => {
  it("F4: the garment label names no product, and the intro promises no conduct on its own", async () => {
    const { CUSTOM_ORDER_FIELD_SPECS } = await import("@/lib/schemas/custom-order");
    const { CUSTOM_ORDER_COPY } = await import("./custom-order");
    expect(CUSTOM_ORDER_FIELD_SPECS.garment.formLabel).toBe("What do you want made?");
    expect(CUSTOM_ORDER_COPY.intro).toBe("Tell {business} what you want made and attach your artwork or logo, so they can contact you about price and timing.");
  });

  it("F2: the upload notice sits under the file field, verbatim, and is part of form_version", async () => {
    const { CUSTOM_ORDER_COPY, customOrderFormVersion } = await import("./custom-order");
    expect(CUSTOM_ORDER_COPY.filesKept).toBe("Files are kept as you send them, including details such as where a photo was taken.");
    const page = customOrderPage({ business: "Harbor Threads", phone: null, token: null });
    expect(page.main).toMatch(/id="co-artwork-help">[^<]*Files are kept as you send them, including details such as where a photo was taken\.<\/p>/);
    const v = customOrderFormVersion("Harbor Threads", "n".repeat(64));
    expect(v).toMatch(/^[0-9a-f]{64}$/);
  });

  it("F6: lead_received carries no file name, no file bytes and no attachment", async () => {
    const { buildLeadReceivedEmail, leadReceivedCopy } = await import("@/lib/providers/email/lead-received");
    const facts = {
      tenantSlug: "harbor-threads",
      businessName: "Harbor Threads",
      receivedAt: new Date("2026-11-11T15:00:00Z"),
      name: "Dana",
      phone: "(616) 555-0177",
      email: null,
      message: null,
      extra: { garment: "Hoodies", quantity: "24", artwork_files: "2" },
      accountUrl: "https://customerready.app/account",
    };
    const msg = buildLeadReceivedEmail({ ...facts, ownerAccountEmail: "owner@example.com" });
    // #83 (main): Reply-To is always set, the support inbox when the requester gave no email. Never a file.
    expect(Object.keys(msg).sort()).toEqual(["data", "replyTo", "template", "to"]);
    expect("replyTo" in msg ? msg.replyTo : "").not.toMatch(/\.(png|jpe?g|pdf)$/i);
    expect(Object.keys(msg.data).sort()).toEqual(["accountUrl", "businessName", "email", "extra", "message", "name", "phone", "receivedAt", "subject", "tenantSlug", "text"]);
    expect(msg.template === "lead_received" ? msg.data.text : "").toContain("Artwork files: 2");
    // No key can carry a file name or bytes into the email: anything outside the closed list is refused.
    for (const key of ["filename", "artwork", "files", "attachment"]) {
      expect(() => leadReceivedCopy({ ...facts, extra: { ...facts.extra, [key]: "logo.png" } }), key).toThrow();
    }
    expect(() => leadReceivedCopy({ ...facts, extra: { ...facts.extra, artwork_files: "logo.png" } })).toThrow();
  });
});
