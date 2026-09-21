import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ConfirmScreen } from "./confirm-screen";
import type { IdentitySuggestion } from "@/app/_lib/confirm/places-port";

const realSuggestion: IdentitySuggestion = {
  placeId: "p1",
  label: "Iron Creek Plumbing, 411 S Main St, Ferndale, MI 48220",
  fields: {
    displayName: "Iron Creek Plumbing",
    phone: "(248) 555-0142",
  },
  addressLine: "411 S Main St, Ferndale, MI 48220",
  attribution: { requiredMark: "Google Maps", sampleDataNotice: null },
};

const sampleSuggestion: IdentitySuggestion = {
  ...realSuggestion,
  attribution: { requiredMark: null, sampleDataNotice: "Sample data. Not from Google Maps." },
};

function render(props: Parameters<typeof ConfirmScreen>[0]): string {
  return renderToStaticMarkup(createElement(ConfirmScreen, props));
}

describe("ConfirmScreen initial render", () => {
  it("never pre-fills a form input with the suggested value", () => {
    const html = render({ placeId: "p1", suggestion: realSuggestion });
    // None of the suggested values may appear as an input's `value`
    // attribute. They may legitimately appear as visible text in the Google
    // panel, which a later assertion checks separately.
    for (const value of Object.values(realSuggestion.fields)) {
      expect(html).not.toMatch(new RegExp(`value="${escapeRegExp(value)}"`));
    }
    expect(html).not.toMatch(new RegExp(`value="${escapeRegExp(realSuggestion.addressLine!)}"`));
  });

  it("every field's text input starts empty, adoptable or not", () => {
    const html = render({ placeId: "p1", suggestion: realSuggestion });
    expect(html).toMatch(/id="field-displayName"[^>]*value=""/);
    expect(html).toMatch(/id="field-phone"[^>]*value=""/);
    expect(html).toMatch(/id="field-street"[^>]*value=""/);
    expect(html).toMatch(/id="field-city"[^>]*value=""/);
  });

  it("still displays the suggestion's values, in the Google panel, as text", () => {
    const html = render({ placeId: "p1", suggestion: realSuggestion });
    expect(html).toContain("Iron Creek Plumbing");
    expect(html).toContain("(248) 555-0142");
    expect(html).toContain("411 S Main St, Ferndale, MI 48220");
  });

  it("renders two visually distinct regions", () => {
    const html = render({ placeId: "p1", suggestion: realSuggestion });
    expect(html).toContain('class="google-panel"');
    expect(html).toContain('class="confirm-form"');
  });

  it("renders no suggestion panel at all when there is none", () => {
    const html = render({ placeId: null, suggestion: null });
    expect(html).not.toContain("google-panel");
    expect(html).toContain('class="confirm-form"');
  });

  it("never renders a map", () => {
    const html = render({ placeId: "p1", suggestion: realSuggestion });
    expect(html.toLowerCase()).not.toContain("<iframe");
    expect(html.toLowerCase()).not.toContain("maps.google");
    expect(html.toLowerCase()).not.toContain("mapbox");
  });

  it("shows only displayName and phone as adoptable, never street, city, region or postalCode", () => {
    const html = render({ placeId: "p1", suggestion: realSuggestion });
    // Two "Use this" adopt buttons only: one for the name, one for the phone.
    const adoptButtons = html.match(/Use this/g) ?? [];
    expect(adoptButtons).toHaveLength(2);
  });
});

describe("Google Maps attribution, real data", () => {
  it("uses the exact required text, not a substitute", () => {
    const html = render({ placeId: "p1", suggestion: realSuggestion });
    expect(html).toContain(">Google Maps<");
    expect(html).not.toContain("Powered by Google");
  });

  it('carries translate="no" and stays within the required styling', () => {
    const html = render({ placeId: "p1", suggestion: realSuggestion });
    const match = html.match(/<span class="google-attribution"[^>]*>Google Maps<\/span>/);
    expect(match).not.toBeNull();
    const tag = match![0];
    expect(tag).toContain('translate="no"');
    expect(tag).toMatch(/font-family:Roboto/);
    expect(tag).toMatch(/color:#5E5E5E/);
    expect(tag).toMatch(/white-space:nowrap/);
    const sizeMatch = tag.match(/font-size:(\d+)px/);
    expect(sizeMatch).not.toBeNull();
    const size = Number(sizeMatch![1]);
    expect(size).toBeGreaterThanOrEqual(12);
    expect(size).toBeLessThanOrEqual(16);
  });

  it("is absent entirely when there is no suggestion to attribute", () => {
    const html = render({ placeId: null, suggestion: null });
    expect(html).not.toContain("google-attribution");
  });
});

describe("Google Maps attribution, sample (fake) data", () => {
  it("never shows the Google Maps mark over sample data", () => {
    const html = render({ placeId: "p1", suggestion: sampleSuggestion });
    expect(html).not.toContain("google-attribution");
    expect(html).not.toContain(">Google Maps<");
  });

  it("shows the sample-data notice instead", () => {
    const html = render({ placeId: "p1", suggestion: sampleSuggestion });
    expect(html).toContain("Sample data. Not from Google Maps.");
  });
});

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
