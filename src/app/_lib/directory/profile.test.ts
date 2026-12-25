import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { DIRECTORY_DOMAIN } from "./brand";
import { ProfileView } from "@/app/control/pros/_components/view";
import { buildProfile, jsonLdScript, passesClaimsGate, gateFacts, profileJsonLd } from "./profile";
import { factsFor, seededStore } from "./testing";

async function candidateWith(over: Parameters<typeof factsFor>[1] = {}, name = "Oak Roofing") {
  const store = await seededStore({ "oak-roofing": factsFor(name, over) });
  return (await store.candidate("oak-roofing"))!;
}

describe("directory profile (issue #125)", () => {
  it("is built from confirmed facts, self-canonical, and links to the tenant's site", async () => {
    const profile = buildProfile(await candidateWith())!;
    expect(profile).toMatchObject({
      name: "Oak Roofing",
      trade: { id: "roofing", label: "Roofing" },
      place: "Ann Arbor, MI",
      path: "/pros/b/oak-roofing",
      canonical: `https://${DIRECTORY_DOMAIN}/b/oak-roofing`,
      siteUrl: "https://oak-roofing.customerready.app/",
      yearFounded: 2004,
    });
    expect(profile.hours.map((h) => h.day)).toEqual(["Monday", "Tuesday"]);
  });

  it("drops a service description the record does not back (claims gate)", async () => {
    const gate = gateFacts(factsFor("Oak Roofing"))!;
    expect(passesClaimsGate("Free estimates on every roof.", gate)).toBe(false);
    expect(passesClaimsGate("Tear off and replace asphalt shingle roofs.", gate)).toBe(true);
    const profile = buildProfile(
      await candidateWith({
        services: [
          { name: "Roof replacement", description: "Free estimates and financing on every roof." },
          { name: "Gutters", description: "Seamless aluminum gutters." },
        ],
      }),
    )!;
    expect(profile.services[0]).toEqual({ name: "Roof replacement", description: null });
    expect(profile.services[1]?.name).toBe("Gutters");
  });

  it("JSON-LD is a LocalBusiness subtype with the tenant site as url and no rating, review or legal name", async () => {
    const candidate = await candidateWith();
    const json = profileJsonLd(buildProfile(candidate)!, candidate)!;
    expect(json["@type"]).toBe("RoofingContractor");
    expect(json.url).toBe("https://oak-roofing.customerready.app/");
    expect(json.mainEntityOfPage).toBe(`https://${DIRECTORY_DOMAIN}/b/oak-roofing`);
    expect(json).not.toHaveProperty("aggregateRating");
    expect(json).not.toHaveProperty("review");
    expect(json).not.toHaveProperty("legalName");
  });

  it("escapes markup in facts, in the page and in the JSON-LD body", async () => {
    const name = `Oak </script><script>alert(1)</script> Roofing`;
    const candidate = await candidateWith({ city: `<img src=x onerror=alert(1)>` }, name);
    const profile = buildProfile(candidate)!;
    const html = renderToStaticMarkup(createElement(ProfileView, { profile, jsonLd: profileJsonLd(profile, candidate) }));
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).not.toContain("<img src=x");
    expect(html).toContain("&lt;img src=x onerror=alert(1)&gt;");
    expect(jsonLdScript({ name })).not.toMatch(/<\/?script/i);
    expect(JSON.parse(jsonLdScript({ name })).name).toBe(name);
  });
});
