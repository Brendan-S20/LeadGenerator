import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { START_FORM_LIVE, startFormServes, WAITLIST_HREF, waitlistHref } from "./flag";

/** The /start gate (ADR-0032). Gate tests: not skipped. */

const base = { live: false, backend: "postgres" as const, privacyLive: true };

describe("startFormServes", () => {
  it("serves in files mode whatever the flag says (local dev and screenshots)", () => {
    expect(startFormServes({ ...base, backend: "files" })).toBe(true);
    expect(startFormServes({ ...base, backend: "files", live: true })).toBe(true);
  });

  it("does not serve in postgres mode while the flag is off", () => {
    expect(startFormServes(base)).toBe(false);
  });

  it("serves in postgres mode with the flag on", () => {
    expect(startFormServes({ ...base, live: true })).toBe(true);
  });

  it("never serves without a live privacy page, in either mode", () => {
    expect(startFormServes({ ...base, backend: "files", privacyLive: false })).toBe(false);
    expect(startFormServes({ ...base, live: true, privacyLive: false })).toBe(false);
  });
});

describe("START_FORM_LIVE", () => {
  it("is on in this commit (Brendan, 2026-11-10: the support inbox receives mail, ADR-0036)", () => {
    expect(START_FORM_LIVE).toBe(true);
    expect(WAITLIST_HREF).toBe("/start");
  });

  it("is the only thing that moves the landing's hero and Choose buttons off #get-started", () => {
    const landing = readFileSync(join(process.cwd(), "src/app/control/_components/landing.tsx"), "utf8");
    expect(landing).toContain('className="np-btn np-btn-primary hero-cta" href={WAITLIST_HREF}');
    expect(landing).toContain("anchorTo={WAITLIST_HREF}");
    expect(landing).not.toMatch(/"\/start"/);
    expect(landing).not.toContain('href="#get-started"');
    // Issue #39: the flag's one other use on the landing retires the waitlist form in band 18.
    expect(landing.match(/START_FORM_LIVE/g)).toHaveLength(3);
    // Issue #131: the form and its sent state also read live billing, for their words only, never their href.
    expect(landing).toContain(
      "{START_FORM_LIVE ? <StartLink /> : state.sent ? <InterestSent billingLive={billingLive} /> : <InterestForm privacyLink={state.privacyPage} billingLive={billingLive} />}",
    );
  });
});

describe("waitlistHref", () => {
  it("is /start with the flag on and the interest form with it off", () => {
    expect(waitlistHref(true)).toBe("/start");
    expect(waitlistHref(false)).toBe("#get-started");
  });

  it("follows START_FORM_LIVE", () => {
    expect(WAITLIST_HREF).toBe(waitlistHref(START_FORM_LIVE));
  });
});
