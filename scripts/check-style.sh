#!/usr/bin/env bash
# House style gate. Runs after every Edit or Write.
# Exit 2 blocks and returns the message to Claude so it can fix the file.
#
# Rule 6 in CLAUDE.md: no em dashes anywhere. Rule 7: no AI tells in
# customer-facing writing. Both are Brendan's standing preferences across
# every project, not preferences specific to this one.

set -uo pipefail

payload=$(cat)
file=$(printf '%s' "$payload" | sed -n 's/.*"file_path"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' | head -1)

[ -z "$file" ] && exit 0
[ -f "$file" ] || exit 0

case "$file" in
  *.md|*.ts|*.tsx|*.js|*.jsx|*.json|*.sql|*.txt) ;;
  *) exit 0 ;;
esac

# Skip files that legitimately carry quoted external text.
case "$file" in
  */docs/research/*) exit 0 ;;
esac

problems=""

EMDASH="—"
if grep -qF -- "$EMDASH" "$file" 2>/dev/null; then
  lines=$(grep -nF -- "$EMDASH" "$file" | head -5 | cut -d: -f1 | tr '\n' ' ')
  problems="${problems}Em dash found on line(s): ${lines}. House rule 6: no em dashes. Replace with a comma, a colon, or two sentences.\n"
fi

# Files that quote the banned phrases in order to ban them get the em dash
# check above but not the tell scan: CLAUDE.md (house rules), the prompt file
# whose HOUSE_STYLE block carries the ban list the model reads, the QA
# gate whose AI_TELLS array is that same ban list compiled to regex, and the
# north-voice skill whose rule 2 is the ban list written for humans.
tell_exempt=0
case "$file" in
  */CLAUDE.md|*/src/lib/prompts/site.ts|*/src/lib/pipeline/qa.ts) tell_exempt=1 ;;
  */.claude/skills/north-voice/SKILL.md) tell_exempt=1 ;;
esac

tells='delve|in today.s fast-paced|unlock the power|game-chang|leverage synergies|it.s not just .*, it.s|revolutioniz|seamlessly integrat|cutting-edge solution'
if [ "$tell_exempt" -eq 0 ] && grep -qiE "$tells" "$file" 2>/dev/null; then
  found=$(grep -niE "$tells" "$file" | head -3)
  problems="${problems}AI tell detected (house rule 7):\n${found}\n"
fi

if [ -n "$problems" ]; then
  printf "Style gate failed for %s\n\n" "$file" >&2
  printf "$problems" >&2
  exit 2
fi

exit 0
