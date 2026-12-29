#!/usr/bin/env bash
# Runs PSScriptAnalyzer on the PowerShell scripts, and fails on every warning and error it reports.
# Now and then it fails on itself ("Object reference not set to an instance of an object") and never
# ends. Such a run gives no report: it is ended after a minute, four times what a run takes, and the
# analyzer gets three tries.
#
# Usage: .github/lint-scripts.sh, from the repository's root
set -euo pipefail

for try in 1 2 3; do
  if found=$(timeout --kill-after=5 60 pwsh -NoProfile -Command '
    $ErrorActionPreference = "Stop"
    Invoke-ScriptAnalyzer -Path scripts -Recurse -Severity Warning, Error |
      Format-List RuleName, ScriptName, Line, Message
  '); then
    if [ -n "$found" ]; then
      echo "$found"
      exit 1
    fi
    exit 0
  fi
  echo "PSScriptAnalyzer gave no report (try $try of 3)." >&2
done
exit 1
