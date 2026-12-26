import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { INTAKE_HONEYPOT, parseIntakeForm } from "@/app/_lib/intake/schema";
import { DISCLOSURE_GBP } from "@/lib/render/html";
import { START_BESIDE_BUTTON, START_CONSENT, START_HELP, START_SENT_STEPS } from "./copy";
import { StartFormView } from "./start-form-view";

/**
 * /start: the 404 gate by backend, the form as served, the confirmation, and
 * field errors drawn back onto the page (ADR-0032).
 */

vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
  redirect: () => {
    throw new Error("NEXT_REDIRECT");
  },
}));

const PARENT = Promise.resolve({ openGraph: { images: [{ url: "https://customerready.app/opengraph-image?x" }] } }) as unknown as import("next").ResolvingMetadata;

const ORIGINAL_BACKEND = process.env.DATA_BACKEND;

/** The one input tag carrying `attr`, so a check does not depend on React's attribute order. */
function inputWith(html: string, attr: string): string {
  const found = html.match(new RegExp(`<input[^>]*${attr.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}[^>]*>`));
  if (!found) throw new Error(`no input with ${attr}`);
  return found[0];
}

afterEach(() => {
  if (ORIGINAL_BACKEND === undefined) delete process.env.DATA_BACKEND;
  else process.env.DATA_BACKEND = ORIGINAL_BACKEND;
  vi.resetModules();
});

/** Loads the page with `DATA_BACKEND` set first, because every store reads it once at module load. */
async function loadPage(backend: "files" | "postgres") {
  process.env.DATA_BACKEND = backend;
  vi.resetModules();
  return (await import("./page")).default;
}

async function renderPage(backend: "files" | "postgres", query: { sent?: string; site?: string } = {}): Promise<string> {
  const StartPage = await loadPage(backend);
  // Issue #274: `/start` reads no query. `?sent=1` is the middleware's rewrite to the start-sent variant,
  // and `?site=` is read by the browser (`StartForm`), so the server markup never carries the note.
  if (query.sent === "1") {
    process.env.DATA_BACKEND = backend;
    const { default: StartSentPage } = await import("../%5Fv/start-sent/page");
    return renderToStaticMarkup(StartSentPage());
  }
  return renderToStaticMarkup(StartPage());
}

describe("/start from a prospect site's Claim it link (issue #41, #274)", () => {
  it("the static page never reads ?site=: the server markup carries no note and no query value", async () => {
    const html = await renderPage("files", { site: "alpha-roofing" });
    expect(html).not.toContain("About the site CustomerReady made at");
    expect(html).not.toContain("alpha-roofing");
  });

  it("the note the browser prefills comes from a plain slug only", async () => {
    const { claimRequestNote } = await import("./claim-request");
    expect(claimRequestNote("alpha-roofing")).toBe("About the site CustomerReady made at https://alpha-roofing.customerready.app");
    expect(claimRequestNote("../etc")).toBeNull();
    expect(claimRequestNote(undefined)).toBeNull();
  });
});

describe("/start gate", () => {
  it("serves in postgres mode now that START_FORM_LIVE is on", async () => {
    const html = await renderPage("postgres");
    expect(html).toContain('<form class="st-form"');
  });

  it("answers 404 in postgres mode with START_FORM_LIVE off", async () => {
    vi.doMock("@/app/_lib/intake/flag", async (importOriginal) => ({ ...(await importOriginal<object>()), START_FORM_LIVE: false }));
    try {
      await expect(renderPage("postgres")).rejects.toThrow("NEXT_NOT_FOUND");
    } finally {
      vi.doUnmock("@/app/_lib/intake/flag");
    }
  });

  it("issue #267: own description, canonical and og tags, share image kept", async () => {
    const { generateMetadata } = await import("./page");
    const { START_DESCRIPTION, HOME_DESCRIPTION } = await import("@/app/_lib/page-meta");
    const m = await generateMetadata(undefined, PARENT);
    expect(m.description).toBe(START_DESCRIPTION);
    expect(m.description).not.toBe(HOME_DESCRIPTION);
    expect(m.alternates?.canonical).toBe("https://customerready.app/start");
    expect(m.openGraph).toMatchObject({ title: `${(await import("./copy")).START_HEADING} | CustomerReady`, description: START_DESCRIPTION, url: "https://customerready.app/start" });
    expect(m.openGraph?.images).toBeDefined();
    // Issue #376: the X card says /start, not the home page.
    expect(m.twitter).toMatchObject({ card: "summary_large_image", title: `${(await import("./copy")).START_HEADING} | CustomerReady`, description: START_DESCRIPTION });
  });

  it("states the price under the H1 and the Google disclosure after the form, on the form view only", async () => {
    const price = "Plans start at $149/mo. Month to month. Cancel anytime.";
    const form = await renderPage("files");
    expect(form).toContain(`</h1><p class="st-price">${price}</p>`);
    expect(form.split(DISCLOSURE_GBP.replace(/'/g, "&#x27;"))).toHaveLength(2);
    expect(form.indexOf('class="np-disclosure st-disclosure"')).toBeGreaterThan(form.indexOf("</form>"));
    const sent = await renderPage("files", { sent: "1" });
    expect(sent).not.toContain(price);
    expect(sent).not.toContain('class="np-disclosure st-disclosure"');
  });

  it("serves in files mode", async () => {
    const html = await renderPage("files");
    expect(html).toContain('<form class="st-form"');
  });

  it("issue #153: the title never says waitlist, in either START_FORM_LIVE state, because the 404 still carries it", async () => {
    for (const live of [false, true]) {
      vi.resetModules();
      vi.doMock("@/app/_lib/intake/flag", async (importOriginal) => ({ ...(await importOriginal<object>()), START_FORM_LIVE: live }));
      const { generateMetadata } = await import("./page");
      const metadata = await generateMetadata(undefined, PARENT);
      const { START_HEADING } = await import("./copy");
      expect(metadata.title, String(live)).toBe(`${START_HEADING} | CustomerReady`);
      expect(String(metadata.title), String(live)).not.toMatch(/waitlist/i);
      vi.doUnmock("@/app/_lib/intake/flag");
    }
  });
});

describe("/start as served in files mode", () => {
  it("draws every field with a label above it, in the shared header and footer", async () => {
    const html = await renderPage("files");
    expect(html).toContain('class="np-header"');
    expect(html).toContain('class="np-footer');
    for (const name of ["businessName", "trade", "website", "ownerName", "email", "phone", "acceptsTexts", "city", "state", "towns", "services", "hours", "license", "notes", "consent"]) {
      expect(html, name).toContain(`name="${name}"`);
      expect(html, name).toContain(`for="st-${name}"`);
    }
    expect(html).toContain('name="emergency" value="yes"');
    expect(html).toContain('name="emergency" value="no"');
  });

  it("offers the trades we build for, then Other business (issue #240)", async () => {
    const html = await renderPage("files");
    const trade = html.match(/<select[^>]*name="trade"[\s\S]*?<\/select>/)?.[0] ?? "";
    const options = [...trade.matchAll(/<option value="([a-z_]*)"/g)].map((m) => m[1]);
    expect(options).toEqual(["", "plumbing", "drains", "hvac", "locksmith", "roofing", "siding", "windows", "remodeling", "auto_repair", "marine", "other"]);
    expect(html).not.toMatch(/dental|medical|legal|insurance|law firm/i);
  });

  it("asks for the state as a required select of the fifty states plus DC, after the main city", async () => {
    const html = await renderPage("files");
    const select = html.match(/<select[^>]*name="state"[^>]*>[\s\S]*?<\/select>/)?.[0] ?? "";
    expect(select).toMatch(/<select[^>]*required=""/);
    const values = [...select.matchAll(/<option value="([A-Z]*)"/g)].map((m) => m[1]);
    expect(values[0]).toBe("");
    expect(values.slice(1)).toHaveLength(51);
    expect(select).toContain('<option value="" disabled="" selected="">Pick one</option>');
    expect(select).toContain('<option value="OK">Oklahoma</option>');
    expect(html).toContain('<label for="st-state">State</label>');
    expect(html.indexOf('name="city"')).toBeLessThan(html.indexOf('name="state"'));
    expect(html.indexOf('name="state"')).toBeLessThan(html.indexOf('name="towns"'));
  });

  it("carries the honeypot off screen and out of the tab order", async () => {
    const html = await renderPage("files");
    expect(html).toContain(`name="${INTAKE_HONEYPOT}"`);
    expect(html).toMatch(/<div class="st-hp" aria-hidden="true">/);
    const hp = inputWith(html, `name="${INTAKE_HONEYPOT}"`);
    expect(hp).toContain('tabindex="-1"');
    expect(hp).toContain('autoComplete="off"');
  });

  it("asks consent to email with links to /terms and /privacy, and says beside the button what is sent", async () => {
    const html = await renderPage("files");
    expect(html).toContain(START_CONSENT);
    expect(html).toContain('href="/terms"');
    expect(html).toContain('href="/privacy"');
    const consent = inputWith(html, 'name="consent"');
    expect(consent).toContain('type="checkbox"');
    expect(consent).toContain('required=""');
    expect(html).toContain(START_BESIDE_BUTTON);
    // Issue #476: the lead, button and note, word for word.
    const read = html.replace(/<!-- -->/g, "");
    expect(read).toContain("We build your site from these answers. A person reads them and replies by email within 2 business days. Sending this is free.");
    expect(read).toMatch(/<button type="submit"[^>]*>Get your site started<\/button>/);
    expect(read).toContain("We email you only about the site you asked for here. Nothing else.");
  });

  it("may be indexed with the flag on, and is kept out of search with it off", async () => {
    vi.resetModules();
    expect((await (await import("./page")).generateMetadata(undefined, PARENT)).robots).toBeUndefined();
    vi.resetModules();
    vi.doMock("@/app/_lib/intake/flag", async (importOriginal) => ({ ...(await importOriginal<object>()), START_FORM_LIVE: false }));
    try {
      expect((await (await import("./page")).generateMetadata(undefined, PARENT)).robots).toEqual({ index: false, follow: false });
    } finally {
      vi.doUnmock("@/app/_lib/intake/flag");
      vi.resetModules();
    }
  });

  it("shows the confirmation on ?sent=1, word for word, with no other promise about speed", async () => {
    const html = await renderPage("files", { sent: "1" });
    expect(html).not.toContain("<form");
    expect(START_SENT_STEPS).toEqual(["A person on our team reads what you sent.", "They reply to you by email within 2 business days."]);
    expect(html).toContain(
      `<ol class="st-steps">${START_SENT_STEPS.map((s) => `<li>${s}</li>`).join("")}</ol><p class="st-lead">Business days are Monday to Friday, not counting US federal holidays.</p><p class="st-lead">Sending this request is free.</p>`,
    );
    expect(html.replace(/within 2 business days|Business days are/g, "")).not.toMatch(/\b(minutes?|hours?|days?|today|tomorrow|fast|quick|instantly)\b/i);
  });

  it("promises only what happens today: a person reads it and replies by email", async () => {
    const html = await renderPage("files", { sent: "1" });
    expect(html).toContain("reply to you by email");
    // The page promises the person's reply, never the automatic email, which limits can hold back.
    expect(html).not.toMatch(/\bonce\b|preview is ready|we will send|automatic/i);
    expect(START_BESIDE_BUTTON).not.toMatch(/\bonce\b|preview/i);
  });
});

describe("/start phone help line", () => {
  it("says no card, no sales call, and that the number goes on the site", () => {
    expect(START_HELP.phone).toBe("The number customers call. No card. We will not call you to sell you something. This number goes on your site.");
  });
});

describe("StartFormView: field errors", () => {
  function invalidState(values: Record<string, string>) {
    const fd = new FormData();
    for (const [k, v] of Object.entries(values)) fd.set(k, v);
    const parsed = parseIntakeForm(fd);
    if (parsed.kind !== "invalid") throw new Error("expected invalid");
    return { status: "invalid" as const, errors: parsed.errors, values: parsed.values };
  }

  const render = (state: Parameters<typeof StartFormView>[0]["state"]) =>
    renderToStaticMarkup(createElement(StartFormView, { state, action: "/start", links: { terms: true, privacy: true } }));

  it("marks each bad field, ties its message to it, and lists them at the top", () => {
    const html = render(invalidState({ businessName: "Ruiz <b>Plumbing</b>", trade: "roofing", state: "MI", phone: "123" }));
    expect(html).toContain('role="alert"');
    expect(html).toMatch(/Please fix \d+ things below\./);
    expect(html).toContain('id="st-phone-error"');
    const phone = inputWith(html, 'id="st-phone"');
    expect(phone).toContain('aria-invalid="true"');
    expect(phone).toContain('aria-describedby="st-phone-help st-phone-error"');
    expect(inputWith(html, 'id="st-businessName"')).not.toContain("aria-invalid");
    expect(html).toContain('href="#st-license"');
    expect(html).toContain("Enter your license number. Michigan requires it on your site.");
    expect(html).not.toContain('id="st-businessName-error"');
    expect(html).toMatch(/<option value="MI" selected="">Michigan<\/option>/);
  });

  it("does not ask a roofer outside Michigan for a license, and says to pick a state when none is picked", () => {
    const elsewhere = render(invalidState({ trade: "roofing", state: "OK", phone: "123" }));
    expect(elsewhere).not.toContain('href="#st-license"');
    const none = render(invalidState({ trade: "roofing", phone: "123" }));
    expect(none).toContain('href="#st-state"');
    expect(none).toContain("Pick your state.");
    expect(none).not.toContain('href="#st-license"');
  });

  it("draws the typed values back, escaped", () => {
    const html = render(invalidState({ businessName: "Ruiz <b>Plumbing</b>", trade: "roofing", acceptsTexts: "on", emergency: "no" }));
    expect(html).toContain('value="Ruiz &lt;b&gt;Plumbing&lt;/b&gt;"');
    expect(html).toMatch(/<option value="roofing" selected="">/);
    expect(inputWith(html, 'name="acceptsTexts"')).toContain('checked=""');
    expect(inputWith(html, 'value="no"')).toContain('checked=""');
    expect(inputWith(html, 'value="yes"')).not.toContain("checked");
  });

  it("says when the throttle refused, with the form still filled in", () => {
    const html = render({ status: "limited", values: { businessName: "Ruiz Plumbing" } });
    expect(html).toContain("Too many requests");
    expect(html).toContain('value="Ruiz Plumbing"');
  });

  it("drops a link to a legal page that is not live", () => {
    const html = renderToStaticMarkup(createElement(StartFormView, { state: { status: "idle" }, action: "/start", links: { terms: false, privacy: true } }));
    expect(html).not.toContain('href="/terms"');
    expect(html).toContain('href="/privacy"');
  });
});
