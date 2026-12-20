# Rollbacks (down-scripts)

Hand-run only. Nothing applies this folder: the CI, the build and the scratch
harness read `supabase/migrations/` and nothing else, and
`src/lib/migrations/rollbacks.pg.test.ts` pins that no rollback file is in it.

Run one the same way a migration is run: inside `BEGIN; ... ROLLBACK;` first,
read the result, then run it for real only with Brendan's approval.

Each script refuses to run if the table holds rows (so a rollback never
silently deletes data) or if a later migration depends on the objects. Name
matches the migration: `NNNN_name.down.sql`.
