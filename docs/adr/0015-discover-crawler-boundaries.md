# ADR-0015: DISCOVER extracts by construction, and the fetcher owns politeness

- Status: proposed by the pipeline-engineer, sprint 2026-09-23-j, task 31. Wants compliance-officer
  review before the queen's pilot crawl, because it is the enforcement INV-23 said did not exist.
- Date: 2026-09-23
- Related: INV-9, INV-21, INV-22 (2026-09-23 pointer ruling and amendment c), INV-23, INV-24,
  ADR-0003, ADR-0011, `src/lib/pipeline/discover/`, `src/lib/schemas/discover.ts`

## Context

INV-23's enforcement paragraph blocked any DISCOVER crawler until two things were structural: the
field-versus-phrase boundary ("an extraction function that returns a typed fact record and never a
string longer than an enumerable phrase") and `robots.txt` plus rate limiting "in the fetcher itself
rather than in caller discipline." This ADR records the choices made building both, each of which a
future agent could plausibly reverse while "improving" extraction coverage.

## Decision

1. **No model call in DISCOVER, ever.** Extraction is parsers and anchored patterns. A fact the parser
   cannot find with confidence is absent. A model reading a page and returning "the services" is the
   exact path by which a sentence becomes a field, and it would sit upstream of every QA check.
   Enforced by a test that fails if the module imports a provider or prompt.
2. **`FactCandidate` is a closed discriminated union, strict at every level.** Twelve fields, a
   per-field value validator, no free-text member anywhere (hours are `{days, opens, closes}`), no
   extra keys. Adding a field means adding a validator, in `src/lib/schemas/discover.ts`, with a test.
   `description`, `slogan`, `award`, `certifications` and any years-in-business figure are not fields.
3. **Short-string refusal is layered and each layer stands alone:** length and word caps; a
   character class; a sentence-shape check (no `! ? ; :`, no period except after a short
   abbreviation); a rhetoric check (personal pronouns and auxiliary or copular verbs, which a noun
   phrase does not need and a rhetorical clause cannot avoid); and a superlative check that imports
   the QA gate's banned list (`UNIVERSAL_BANNED_COPY` plus every pack's `bannedCopy`) and adds
   INV-23's named ranking and claim terms. False refusals are accepted by design: "We Fix It
   Plumbing" is refused as a name, and the customer types it at CONFIRM. The asymmetry is INV-9's.
4. **`foundedYear` comes from a structured `foundingDate` or an explicit "Established / Est. /
   Founded" label only.** "Since 1998" in a hero and "over 30 years" are never extracted.
5. **Licence numbers are found only next to an explicit licence label.** No industry pack defines a
   Michigan licence format, so no shape-only match exists; a 10-digit builder licence also looks like a
   phone number, which is why phone text matching requires separators.
6. **Refusals are logged by field, method, path and reason code, never by value.** A refused value is
   somebody's phrasing; writing it to a log lands it on disk by the back door.
7. **The pointer is reduced to scheme and host on entry.** Path, query and fragment from the caller
   are discarded before the first request; the crawl log carries the registered domain and page paths
   only; no error message quotes the argument. Candidate `sourceUrl` carries full page URLs because
   INV-23 requires the source URL per field. **Open for the compliance officer:** that `sourceUrl`
   host is the business's own publication rather than the lead row's value, but it is byte-identical
   to the `domain` column the 2026-09-23b amendment says is never written into a Northlight table.
   The file lands in gitignored `data/prospects/`, not a table. A ruling is wanted before the
   `fact_candidates.source_url` column is populated from it.
8. **The fetcher owns every politeness rule.** robots.txt per origin before any other request (the
   in-flight promise is cached so concurrent callers share one fetch), RFC 9309 status handling (4xx
   allows, 5xx or failure disallows), a Northlight-named user agent, one request in flight per
   registered domain across the whole process, a 2 s minimum end-to-start interval lengthened to any
   longer `crawl-delay`, a 12-page cap, 2 MiB per page, 8 MiB per crawl, 15 s per request covering
   the body, 120 s per crawl, HTML only by content type, manual redirects scoped to the registered
   domain. There is no option to skip robots.
9. **Origins that are not the business's own publication are refused before any request:** Google
   surfaces (INV-21, INV-22), social and directory platforms whose terms are unread (amendment
   2026-09-23c), BBB (terms read and fail), state registries (INV-24), and private or internal hosts.
10. **The registered domain is approximated without the Public Suffix List**, erring toward merging
    lanes, which makes the rate limit stricter, never looser. Refusal matches on the full host suffix
    so the approximation cannot let a registry through.
11. **Candidates expire 90 days after crawl** by default, matching INV-10's unclaimed-preview window,
    so `expiresAt` maps directly onto `fact_candidates.expires_at`.

## Consequences

- Coverage is deliberately conservative. Sites that state facts only in prose yield little, and that
  prospect is thin or out of the batch, per the recipe's step 8.
- The lane is per process. A multi-instance deployment needs the lane in Postgres (ADR-0006) before
  crawls run on more than one instance; the same boundary ADR-0012 states for the file stores.
- DNS rebinding to a private address is not caught; the default transport would need resolution-time
  checks for that. Named here so it is not assumed. Closed 2026-09-28, see the addendum below.
- The user agent carries no contact URL until the product domain exists; `NORTHLIGHT_CRAWLER_CONTACT`
  appends one.

## Addendum 2026-09-28 (sprint ii wave B): resolved addresses are vetted and the socket is pinned

Security review L5, built by the pipeline-engineer in `discover/domain.ts`, `fetcher.ts` and
`discover.ts`. Decision 9's name check stays in front; this adds what a name check cannot see.

1. **Every hostname is resolved and every address judged,** at `discover()` entry and again
   immediately before every request, robots.txt fetch and redirect hop. The name is refused if any
   address, not only the first, is private, loopback, link-local (169.254.169.254 included), CGNAT
   (100.64.0.0/10), unique-local (fd00:ec2::254 included), multicast, reserved, benchmarking,
   documentation, or unparseable. IPv6 is allow-listed to global unicast 2000::/3, less 2001::/23 and
   2001:db8::/32. IPv4-mapped, NAT64 (64:ff9b::/96) and 6to4 (2002::/16) addresses are judged by the
   IPv4 address inside them. Entry refuses as `private_host`; a request as page outcome
   `private_address`; a failed or empty lookup as `network_error`.
2. **The default transport is Node's `http` and `https` with `pinnedLookup`,** which answers the
   socket's lookup only with the addresses step 1 passed, so a name cannot answer public to the check
   and private to the connect. TLS still verifies against the URL's hostname. **Never switch the
   default back to global `fetch`,** or to any client that resolves the name again itself: that
   reopens rebinding to the metadata endpoint on whatever host runs the crawl. The export keeps the
   name `fetchTransport` for history; the name is not a hint. A replacement must take the vetted
   addresses and connect only to them.
3. **The resolver is injectable and tests never reach real DNS.** `resolverFor` takes an injected
   resolver, else the injected transport's own, else the system resolver, and that only for the
   default transport. A bare injected transport throws. Do not soften that into a fallback.

Pinned by `discover/resolve.test.ts` (every address vetted, entry refusal, the bare-transport throw,
re-resolution per hop, a rebinding name caught between robots and page, the default transport
reaching a name that exists nowhere through its pinned address); 13 L5 mutations went red.

- **Cost and minutes:** one local lookup per request, $0 per tenant at any scale; no operator step.
- **Reversible,** but a revert fails silently: nothing breaks, the SSRF path just reopens.
- **Open:** no live DISCOVER run has gone through the new transport yet; the first one is the proof.
  `.test` names stay open to the name check for fixtures and resolve nowhere publicly.
