#!/usr/bin/env bash
# Repository-wide style scan. The hook in .claude/settings.json catches files as
# they are written; this catches anything that arrived another way.
set -uo pipefail
cd "$(dirname "$0")/.."
EMDASH="—"
hits=$(grep -rnF --include='*.ts' --include='*.tsx' --include='*.md' --include='*.sql' \
  --exclude-dir=node_modules --exclude-dir=.next --exclude-dir=research \
  -- "$EMDASH" . || true)
if [ -n "$hits" ]; then
  echo "Em dashes found (house rule 6):"
  echo "$hits"
  exit 1
fi
echo "Style scan clean."
