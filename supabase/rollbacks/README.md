# Rollbacks (down-scripts)

Hand-run only. Nothing applies this folder: the CI, the build and the scratch
harness read `supabase/migrations/` and nothing else, and
`src/lib/migrations/rollbacks.pg.test.ts` pins that no rollback file is in it.

Run one the way a migration is run: `BEGIN; \i file.down.sql; ROLLBACK;` first,
read the result, then `BEGIN; \i file.down.sql; COMMIT;` only with Brendan's
approval. Each script does its lock, row count and drop in one DO block, so the
tables are locked (ACCESS EXCLUSIVE) from before the count until the drop: no
row can slip in between, with or without the surrounding BEGIN. The scripts have
no BEGIN or COMMIT of their own, so a dry run can never commit.

Each script refuses to run if the table holds rows (so a rollback never
silently deletes data) or if a later migration depends on the objects. Name
matches the migration: `NNNN_name.down.sql`.
