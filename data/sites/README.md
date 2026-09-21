# Site store

One directory per slug, `data/sites/<slug>/`. Generation output, written once
by `src/app/_lib/sites/generate.ts` and immutable after that: if a slug's
directory holds a finished site, it is served exactly as stored, never
regenerated. Regeneration is an operator action: delete the directory.

## Shape

```
data/sites/<slug>/
  pages.json        Present only on a finished site.
                     { "<path>": "<full rendered HTML document>", ... }
                     One entry per page generateSite produced, keyed by the
                     same path renderSite uses ("/", "/about", ...). Written
                     first.
  generation.json    Present only on a finished site, and written last: its
                     presence is what "finished" means, checked by
                     readStoredSite before either file is trusted.
                     { channel, costUsd, ms, startedAt, finishedAt, qa }
  failure.json       Present only when generation did not produce a site,
                     whether it QA-failed or threw.
                     { error, at, qa? }
                     qa.findings is present when the cause was the QA gate
                     rather than an exception. A failure is served to
                     visitors as a neutral retry page with no internals; the
                     operator reads the real error from this file.
```

`pages.json` and `generation.json` exist together or not at all.
`failure.json` existing means the slug will not regenerate on its own: a
later request is served the failure again, not retried, until the operator
deletes it. That is deliberate, not a bug: automatic retries on a live model
channel would spend money on a slug that is already known to be broken.

Deleting a slug's whole directory (a finished site, or a failure) is the only
supported way to make it eligible for generation again.
