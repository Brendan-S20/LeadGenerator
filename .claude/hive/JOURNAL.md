# Hive journal

Newest entries at the bottom. Three to six lines each. What changed, what was verified, what the
next agent needs to know.

---

**2026-09-20, queen, project inception**
Scaffolded the repository, the docs set, and the hive. Research completed on competitive pricing,
Google Business Profile API and policy constraints, FTC review rules, and infrastructure cost;
sources in `docs/research/sources.md`.
Three findings changed the product before any code: full automation of profile actions requires
recorded express consent plus 48-hour client notification, review gating is illegal under both
Google policy and 16 CFR 465, and third-party business data cannot be persisted before the customer
confirms it. All three are now invariants.
Next: Brendan submits the Google Business Profile API access application. Then Phase 1, which is the
preview generator and nothing else.

**2026-09-20, queen, scaffold**
Wrote the repository skeleton: Next.js App Router with host-based routing in `middleware.ts`,
the full Supabase schema in `supabase/migrations/0001_init.sql` with RLS and the two structural
invariants (`action_log.consent_grant_id` NOT NULL, 30-day cache constraint on Google-derived
rows), the zod contracts in `src/lib/schemas/site.ts`, the QA gate, the consent wrapper, and the
provider interfaces.
Verified: `npm run typecheck` clean, `npm run build` clean (6 routes), `npm test` 9 passing,
`scripts/style-scan.sh` clean. The QA gate tests include the two cases that matter: a claim citing
an empty field and a claim citing a field that does not exist.
Next agent: the pipeline has PLAN and WRITE wired but no model provider implementation. Build the
fake provider that replays fixtures before building the real one, so the suite keeps passing with
no API keys. See `.claude/skills/pipeline-fixture`.

**2026-09-20, queen, Phase 1 pipeline**
Wired PLAN through QA end to end. Added the fixture-replaying model provider, the live Anthropic
provider with per-stage model selection and prompt caching, the DRESS stage (schema.org, theme
tokens, image slots), the renderer, and `npm run preview` / `npm run shots`.
Two fixtures: `vandenberg-roofing` (ordinary) and `bare-listing` (hostile, four facts). Both are
composites, not recordings; see `src/lib/pipeline/__fixtures__/README.md`. A recorded fixture from
a real prospect must replace them before the reply-rate test.
Three real defects the fixtures caught, all fixed: `SitePlan` required a three page minimum, which
is an instruction to invent two pages for a thin business; the QA phone matcher flagged the site's
own `tel:` buttons as mismatches because of the country code; the fake provider returned pages in
filename order, which silently reordered the navigation.
Verified: typecheck clean, build clean, 14 tests passing, style scan clean, QA gate PASS on both
fixtures, WCAG AA on the generated palette, screenshots captured at 390 and 1280.
Next agent: no model provider has been run live. Cost and latency are instrumented and reported but
every number so far is a fixture replay at $0.00. The first live run is the real Phase 1 milestone.

**2026-09-20, queen and designer, the design system**
Brendan's verdict on the first render: horrible. He was right, and the cause was architectural
rather than cosmetic. The model was returning hex values and the renderer had one layout, so every
site would have looked identical apart from the hue.
Replaced it with `src/lib/design/`: one scale, four hand built themes (ironwood, harbor, foundry,
heritage) that differ in header treatment, hero composition, list style, density, and type, not
only in color. `SitePlan.palette` is gone; the model now picks a theme id from an enum and makes no
other design decision. ADR-0007 and `docs/05-design-system.md`.
Also added `Section.items` so services, proof points, and FAQ entries are titled objects rather
than sentences crammed into bullets, which is what made the first render look like a list of notes.
Defects found by looking at screenshots: the inverted hero rendered its visual accent on accent, so
heritage showed a near invisible block; foundry's panel hero pushed content far down the page.
Verified: typecheck clean, 19 tests passing, style scan clean, QA gate PASS on all four themes,
`checkTheme` asserts AA on every rendered pair, screenshots captured at 390 and 1280 for each.
Next agent: the largest remaining visual gap is real photography. After that, a logo slot.
