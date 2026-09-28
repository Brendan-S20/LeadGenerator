import { describe, expect, it } from "vitest";
import { cssRules, jaccard, jsonShape, maskFacts, parseDocument, sentences, sharedText, shingles, words } from "./footprint";

const DOC = `<!doctype html><html><head><title>Roof Repair | Acme</title>
<meta name="description" content="Leak repair in Troy &amp; Clawson.">
<style>.a{color:red}
.b { margin: 0 }</style>
<script type="application/ld+json">{"@context":"https://schema.org","@type":"RoofingContractor","name":"Acme","areaServed":[{"@type":"Place","name":"Troy"}]}</script>
</head><body class="x"><!-- note -->
<header><a class="brand" href="/"><span class="bname">Acme Roofing</span></a></header>
<main><section class="band k-faq"><h2>Questions <em>we</em> hear</h2><p>We fix leaks. Call us today!</p><br><img src="/a.png" alt="x"></section></main>
</body></html>`;

describe("parseDocument", () => {
  const d = parseDocument(DOC);

  it("reads head strings with entities decoded", () => {
    expect(d.title).toBe("Roof Repair | Acme");
    expect(d.description).toBe("Leak repair in Troy & Clawson.");
  });

  it("splits body text at block tags and keeps inline runs together", () => {
    expect(d.blocks).toEqual(["Acme Roofing", "Questions we hear", "We fix leaks. Call us today!"]);
  });

  it("drops comments, styles and scripts from the text", () => {
    expect(d.blocks.join(" ")).not.toMatch(/note|color|schema/);
    expect(d.css).toContain(".a{color:red}");
  });

  it("builds a class-aware skeleton and closes paths on end tags, void tags never nest", () => {
    expect(d.skeleton.slice(0, 4)).toEqual(["body.x", "header", "a.brand", "span.bname"]);
    expect(d.paths).toContain("body.x>main>section.band.k-faq>h2>em");
    expect(d.paths).toContain("body.x>main>section.band.k-faq>img");
    expect(d.paths.some((p) => p.includes("br>"))).toBe(false);
    expect(d.classes.has("k-faq")).toBe(true);
  });

  it("parses JSON-LD payloads", () => {
    expect(d.jsonLd).toHaveLength(1);
  });
});

describe("maskFacts", () => {
  it("masks longest values first and at word edges", () => {
    const mask = { name: ["Acme Roofing", "Acme"], place: ["Troy"], phone: ["(248) 555-0100"] };
    expect(maskFacts("Call Acme Roofing at (248) 555-0100 in Troy, not Troyville.", mask)).toBe(
      "Call {name} at {phone} in {place}, not Troyville.",
    );
  });

  it("makes two tenants' templated sentence identical", () => {
    const a = maskFacts("Call Acme at (248) 555-0100.", { name: ["Acme"], phone: ["(248) 555-0100"] });
    const b = maskFacts("Call Dobry Electric at (586) 771-0388.", { name: ["Dobry Electric"], phone: ["(586) 771-0388"] });
    expect(a).toBe(b);
  });
});

describe("text measures", () => {
  it("counts words, splits sentences and shingles", () => {
    expect(words("Call {name} at 5 pm.")).toHaveLength(5);
    expect(sentences(["We fix leaks. Call us today!", "No stop"])).toEqual(["We fix leaks.", "Call us today!", "No stop"]);
    expect([...shingles(["a", "b", "c", "d"], 3)]).toEqual(["a b c", "b c d"]);
    expect([...shingles(["a"], 3)]).toEqual(["a"]);
  });

  it("jaccard is intersection over union, and two empties are identical", () => {
    expect(jaccard(new Set([1, 2, 3]), new Set([2, 3, 4]))).toBe(0.5);
    expect(jaccard(new Set(), new Set())).toBe(1);
  });

  it("sharedText weighs by words and ranks strings by words times occurrences", () => {
    const r = sharedText(["Call", "Call", "Service area", "Our own paragraph here"], new Set(["Call", "Service area"]));
    expect(r.totalWords).toBe(8);
    expect(r.sharedWords).toBe(4);
    expect(r.strings.map((s) => s.text)).toEqual(["Call", "Service area"]);
  });
});

describe("structure measures", () => {
  it("jsonShape keeps types and key paths, drops values", () => {
    const a = jsonShape({ "@type": "LocalBusiness", name: "A", areaServed: [{ name: "X" }, { name: "Y" }] });
    const b = jsonShape({ "@type": "LocalBusiness", name: "B", areaServed: [{ name: "Z" }] });
    expect(a).toEqual(b);
    expect(a).toContain("$.@type=LocalBusiness");
    expect(a).toContain("$.areaServed[].name:string");
  });

  it("cssRules compares by rule, not by bytes", () => {
    expect(cssRules(".a{color:red}\n.b { margin: 0 }")).toEqual(cssRules("/* x */ .b { margin: 0 } .a{color:red}"));
  });
});
