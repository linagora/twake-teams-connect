#!/usr/bin/env bash
# Runs npm audit with the arguments that follow the level, and fails on every advisory at or above
# that level that tolerated-advisories, beside this script, does not list, and when npm gives no
# report. npm audit cannot leave one advisory out: its --audit-level only moves the bar.
#
# Usage: .github/audit.sh <low|moderate|high|critical> [npm audit arguments]
set -euo pipefail

level=$1
shift
tolerated="$(dirname "$0")/tolerated-advisories"

# npm audit exits non-zero as soon as it reports an advisory; its report says which.
report=$(npm audit --json "$@" || true)

# A report without vulnerabilities, or an unknown level, stops jq, and the assignment fails.
found=$(jq -r --arg level "$level" --rawfile tolerated "$tolerated" '
  def rank: {info: 0, low: 1, moderate: 2, high: 3, critical: 4}[.] // error("unknown level \(.)");
  if (.vulnerabilities | type) != "object" then error("npm audit gave no report") else . end
  | ($tolerated | split("\n") | map(sub("#.*"; "") | gsub("\\s"; "")) | map(select(. != ""))) as $listed
  | [.vulnerabilities[].via[] | objects | select((.severity | rank) >= ($level | rank))
     | {id: (.url | ltrimstr("https://github.com/advisories/")), severity, name, title}]
  | unique_by(.id)
  | .[]
  | .id as $id
  | "\(if ($listed | any(. == $id)) then "tolerated" else "refused" end) \($id) \(.severity) \(.name): \(.title)"
' <<< "$report")

if [ -n "$found" ]; then
  echo "$found"
fi
if grep -q '^refused ' <<< "$found"; then
  echo "npm audit reports advisories that $tolerated does not list." >&2
  exit 1
fi
