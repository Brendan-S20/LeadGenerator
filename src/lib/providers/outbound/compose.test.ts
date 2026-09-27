import { createHmac } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { composeOutbound, isComposed, readPostalAddress, type ComposeDeps } from "./compose";
import { isOutboundError, type OutboundErrorKind } from "./errors";
import { AD_DISCLOSURE, OUTBOUND_TEMPLATE_NAMES, OUTBOUND_TEMPLATES, type OutboundTemplateInput } from "./templates";
import type { OutboundMessage } from "./types";
import { readUnsubscribeParams } from "./unsubscribe";

const ADDRESS = "The North, PO Box 4417, Grand Rapids, MI 49501";
const hmac = (email: string) => createHmac("sha256", "test-only-outbound-unsubscribe-secret").update(email).digest("base64url");

function deps(overrides: Partial<ComposeDeps> = {}): ComposeDeps {
  return {
    unsubscribeToken: hmac,
    unsubscribeOrigin: "https://app.customerready.test",
    env: { OUTBOUND_POSTAL_ADDRESS: ADDRESS },
    ...overrides,
  };
}

const sender = { fromName: "Brendan at CustomerReady", fromAddress: "brendan@try-customerready.test", replyTo: "brendan@try-customerready.test" };

function invite(to = "owner@woodwardplumbing.test"): OutboundTemplateInput {
  return { template: "preview_invite", to, data: { previewUrl: "https://woodward.customerready.app/?t=abc123", sender } };
}

/** One valid input per template in the closed union. A new template without a fixture fails here. */
const FIXTURES: { readonly [N in OutboundTemplateInput["template"]]: OutboundTemplateInput } = {
  preview_invite: invite(),
};

function rejectsWith(kind: OutboundErrorKind) {
  return (err: unknown) => isOutboundError(err) && err.kind === kind;
}

describe("composeOutbound: the postal address is structural", () => {
  it.each([
    ["unset", {}],
    ["empty", { OUTBOUND_POSTAL_ADDRESS: "" }],
    ["whitespace", { OUTBOUND_POSTAL_ADDRESS: "   \n " }],
    ["a TODO", { OUTBOUND_POSTAL_ADDRESS: "TODO: Brendan to supply, MI 49501" }],
    ["a bracketed placeholder", { OUTBOUND_POSTAL_ADDRESS: "[postal address], MI 49501" }],
    ["123 Main", { OUTBOUND_POSTAL_ADDRESS: "123 Main St, Anytown, MI 49501" }],
    ["missing a ZIP", { OUTBOUND_POSTAL_ADDRESS: "The North, PO Box 4417, Grand Rapids, MI" }],
  ])("refuses to construct when OUTBOUND_POSTAL_ADDRESS is %s", async (_label, env) => {
    const token = vi.fn(hmac);
    await expect(composeOutbound(invite(), deps({ env, unsubscribeToken: token }))).rejects.toSatisfy(
      rejectsWith("not_configured"),
    );
    expect(token).not.toHaveBeenCalled();
  });

  it("reads process.env when no env is injected", () => {
    const before = process.env.OUTBOUND_POSTAL_ADDRESS;
    delete process.env.OUTBOUND_POSTAL_ADDRESS;
    try {
      expect(() => readPostalAddress()).toThrow(/OUTBOUND_POSTAL_ADDRESS is unset/);
    } finally {
      if (before !== undefined) process.env.OUTBOUND_POSTAL_ADDRESS = before;
    }
  });
});

describe("composeOutbound: every message carries all three required elements", () => {
  it.each(OUTBOUND_TEMPLATE_NAMES.map((n) => [n]))("%s has the ad disclosure, the postal address, and the unsubscribe URL", async (name) => {
    const message = await composeOutbound(FIXTURES[name], deps());

    expect(message.footer.adDisclosure).toBe(AD_DISCLOSURE);
    expect(message.footer.adDisclosure.toLowerCase()).toContain("advertisement");
    expect(message.footer.postalAddress).toBe(ADDRESS);
    expect(message.footer.unsubscribeUrl).toMatch(/^https:\/\/app\.customerready\.test\/api\/unsubscribe\?a=[A-Za-z0-9_-]+&t=[A-Za-z0-9_-]+$/);

    for (const element of [message.footer.adDisclosure, message.footer.postalAddress, message.footer.unsubscribeUrl]) {
      expect(message.text).toContain(element);
    }
    expect(message.html).toContain(AD_DISCLOSURE);
    expect(message.html).toContain(ADDRESS);
    expect(message.html).toContain(`href="${message.footer.unsubscribeUrl.replace(/&/g, "&amp;")}"`);
    expect(message.headers["List-Unsubscribe"]).toBe(`<${message.footer.unsubscribeUrl}>`);
    expect(message.headers["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click");
    expect(isComposed(message)).toBe(true);
    expect(Object.isFrozen(message)).toBe(true);
    expect(Object.isFrozen(message.footer)).toBe(true);
  });

  it("builds the unsubscribe URL from the normalized recipient, with the injected HMAC", async () => {
    const token = vi.fn(hmac);
    const message = await composeOutbound(invite("  Owner@WoodwardPlumbing.TEST "), deps({ unsubscribeToken: token }));

    expect(message.to).toBe("owner@woodwardplumbing.test");
    expect(token).toHaveBeenCalledWith("owner@woodwardplumbing.test");
    const params = readUnsubscribeParams(new URL(message.footer.unsubscribeUrl).searchParams);
    expect(params).toEqual({ email: "owner@woodwardplumbing.test", token: hmac("owner@woodwardplumbing.test") });
    // The address never appears in the URL in plain text.
    expect(message.footer.unsubscribeUrl).not.toContain("woodwardplumbing");
  });

  it("refuses to construct without a usable unsubscribe token", async () => {
    await expect(composeOutbound(invite(), { ...deps(), unsubscribeToken: undefined as never })).rejects.toSatisfy(
      rejectsWith("not_configured"),
    );
    await expect(composeOutbound(invite(), deps({ unsubscribeToken: () => "" }))).rejects.toSatisfy(rejectsWith("not_configured"));
    await expect(composeOutbound(invite(), deps({ unsubscribeToken: (e) => e }))).rejects.toSatisfy(rejectsWith("not_configured"));
    await expect(
      composeOutbound(invite(), deps({ unsubscribeToken: () => Promise.reject(new Error("no secret")) })),
    ).rejects.toSatisfy(rejectsWith("not_configured"));
    await expect(composeOutbound(invite(), deps({ unsubscribeOrigin: "http://app.customerready.test" }))).rejects.toSatisfy(
      rejectsWith("not_configured"),
    );
  });
});

describe("composeOutbound: inputs", () => {
  it("rejects a recipient with no address shape", async () => {
    await expect(composeOutbound(invite("not-an-address"), deps())).rejects.toSatisfy(rejectsWith("invalid_request"));
  });

  it("rejects a sender that does not name The North or CustomerReady, and header injection", async () => {
    const bad = (s: typeof sender): OutboundTemplateInput => ({ ...invite(), data: { ...invite().data, sender: s } });
    await expect(composeOutbound(bad({ ...sender, fromName: "Sarah from Google" }), deps())).rejects.toSatisfy(
      rejectsWith("invalid_request"),
    );
    await expect(composeOutbound(bad({ ...sender, fromName: "CustomerReady\r\nBcc: x@y.test" }), deps())).rejects.toSatisfy(
      rejectsWith("invalid_request"),
    );
    await expect(composeOutbound(bad({ ...sender, replyTo: "" }), deps())).rejects.toSatisfy(rejectsWith("invalid_request"));
  });

  it("accepts a from name that names CustomerReady or The North, and refuses one naming neither", async () => {
    const withName = (fromName: string): OutboundTemplateInput => ({
      ...invite(),
      data: { ...invite().data, sender: { ...sender, fromName } },
    });
    for (const fromName of ["CustomerReady", "Brendan at CustomerReady", "Brendan at The North"]) {
      const message = await composeOutbound(withName(fromName), deps());
      expect(message.sender.fromName).toBe(fromName);
    }
    for (const fromName of ["Brendan", "Northlight", "Brendan at Northlight", "Customer Ready", "Sarah from Google"]) {
      await expect(composeOutbound(withName(fromName), deps())).rejects.toSatisfy(rejectsWith("invalid_request"));
    }
  });

  it("rejects a preview URL that is not absolute https", async () => {
    const bad: OutboundTemplateInput = { ...invite(), data: { ...invite().data, previewUrl: "javascript:alert(1)" } };
    await expect(composeOutbound(bad, deps())).rejects.toSatisfy(rejectsWith("invalid_request"));
  });

  it("rejects a template outside the closed union at runtime", async () => {
    const bad = { ...invite(), template: "magic_link" } as unknown as OutboundTemplateInput;
    await expect(composeOutbound(bad, deps())).rejects.toSatisfy(rejectsWith("unknown_template"));
  });

  it("is closed at the type level", () => {
    // @ts-expect-error "receipt" is a transactional template and is not a member of the outbound union. INV-8.
    const bad: OutboundTemplateInput = { template: "receipt", to: "a@b.test", data: invite().data };
    expect(bad).toBeDefined();
    // @ts-expect-error an OutboundMessage cannot be spelled as a literal; only composeOutbound builds one.
    const literal: OutboundMessage = { template: "preview_invite", to: "a@b.test" };
    expect(literal).toBeDefined();
  });

  it("escapes everything it renders into HTML", async () => {
    const message = await composeOutbound(
      { ...invite(), data: { ...invite().data, previewUrl: 'https://x.customerready.app/?t="><script>' } },
      deps(),
    );
    expect(message.html).not.toContain("<script>");
  });
});

describe("template copy", () => {
  it("is marked placeholder pending growth review until growth approves it", () => {
    for (const name of OUTBOUND_TEMPLATE_NAMES) {
      expect(OUTBOUND_TEMPLATES[name].copyStatus).toBe("placeholder_pending_growth_review");
    }
  });

  it("has no em dash, no implied prior contact, and none of the named AI tells", async () => {
    for (const name of OUTBOUND_TEMPLATE_NAMES) {
      const m = await composeOutbound(FIXTURES[name], deps());
      const words = `${m.subject}\n${m.text}`;
      expect(words).not.toContain(String.fromCharCode(0x2014));
      expect(m.subject).not.toMatch(/^\s*(re|fw|fwd)\s*:/i);
      expect(words.toLowerCase()).not.toMatch(/\b(unlock|fast-paced|it's not just)\b/);
    }
  });
});
