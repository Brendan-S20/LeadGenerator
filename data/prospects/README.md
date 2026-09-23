# Prospect store

One directory per slug, `data/prospects/<slug>/`. This is operator input: the
`/site` request path only ever reads it, it never writes here. The operator
(or, later, the CONFIRM flow) is what creates a record.

A slug with no directory, or a directory with no `facts.json`, is not a
record. The site route serves the same 404-with-explanation a share token
failure gets. It has to be that way: an open endpoint that generated a site
for any slug someone typed would spend model tokens on arbitrary names.

## Shape

```
data/prospects/<slug>/
  facts.json   required.  BusinessFacts (src/lib/schemas/site.ts). Same shape
               a pipeline fixture's facts.json already uses.
  proof.json   optional.  ProofFeed, loaded through the pipeline's own
               loadFixtureProof (src/lib/pipeline/fixture-proof.ts), so a feed
               carrying live Business Profile content refuses to sit on disk
               here the same way it refuses to sit in a committed fixture.
               INV-21, INV-22.
  meta.json    optional.  { "seed": "some-identity" }. Overrides the
               ADR-0010 presentation seed, which otherwise defaults to the
               slug itself.
```

`facts.json` and `proof.json` can be copied directly from a pipeline fixture
under `src/lib/pipeline/__fixtures__/` for a demo or a test record; that is
what this sprint's own walkthrough does.

## What generates from this

The first token-valid request for a slug with a record but no stored site
(see `data/sites/README.md`) runs the pipeline once, single-flight, and
stores the result. This directory is never touched again after that: a
record here does not change what was already generated. Regenerating a slug
means deleting its directory under `data/sites/`, not editing this one.

## candidates.json

Written by the DISCOVER crawler (src/lib/pipeline/discover/store.ts): own_site fact
candidates with per-field source URL and crawl date, schema-validated and Maps-scanned
at write time. Gitignored like everything else here; it holds a real business's data.
