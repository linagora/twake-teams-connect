#!/usr/bin/env bash
# Writes the list of what the image holds, which main signs with the image (docs/architecture.md,
# Delivery): the packages that the scanner read in it, and the libraries that the console's pages
# are built from. The pages hold these compiled, where no scanner finds a package: the console's
# lock file names them, and npm reads it without installing anything.
#
# Usage: .github/list-components.sh <the scanner's list, in CycloneDX JSON> <the file to write>
set -euo pipefail

scanned=$1
components=$2

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
(cd "$(dirname "$0")/../console" &&
  npm sbom --package-lock-only --omit=dev --sbom-format=cyclonedx > "$work/console.json")

# The scanner adds the advisories that it knows that day. They change while the image does not, and
# the weekly scan tells them.
mkdir -p "$(dirname "$components")"
jq --compact-output --slurpfile console "$work/console.json" '
  def named: if (.components // [] | length) > 0 then .components
    else error("the list names no component") end;
  named as $image
  | ($console[0] | named) as $pages
  | del(.vulnerabilities)
  | .components = $image + $pages
' "$scanned" > "$components"
jq -r --slurpfile console "$work/console.json" '
  ($console[0].components | length) as $pages
  | "\(.components | length) components listed, \($pages) of them in the pages of the console"
' "$components"

# The bound of GitHub's action, actions/attest v4.2.2 (its README, read 2026-12-31): a pull request
# that crosses it stops here, and not on main once the image is published.
size=$(wc -c < "$components")
if [ "$size" -gt $((16 * 1024 * 1024)) ]; then
  echo "The list of components holds $size bytes: GitHub signs 16 MiB at most." >&2
  exit 1
fi
