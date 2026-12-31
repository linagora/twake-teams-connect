#!/usr/bin/env bash
# Scans an image of the local Docker with Grype, and fails on every high or critical advisory that
# has a fix, unless tolerated-image-advisories, beside this script, lists it until a later day, and
# when the scanner gives no report. Grype reads Debian's packages, npm's, and Node's own version.
#
# With a file, it also writes there what it read in the image, as a list in CycloneDX JSON.
#
# Usage: .github/scan-image.sh <image> [<file>]
set -euo pipefail

image=$1
list=${2:-}
tolerated="$(dirname "$0")/tolerated-image-advisories"

# The checksum keeps a release that is replaced after this line was written from running in CI: the
# two change together, for a release that is a week old at least.
version=0.124.0
checksum=eac3d7bfde660dcf286c32da3e470e1dd957fe5fe31bf4b32967587b35fb28fe

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
curl -sSfL --retry 3 -o "$work/grype.tar.gz" \
  "https://github.com/anchore/grype/releases/download/v$version/grype_${version}_linux_amd64.tar.gz"
sha256sum --check --quiet <<< "$checksum  $work/grype.tar.gz"
tar -xz -C "$work" -f "$work/grype.tar.gz" grype

# The image alone, never a registry's of the same name. One read of it gives both files.
"$work/grype" --quiet --output "json=$work/report.json" \
  --output "cyclonedx-json=${list:-$work/list.json}" "docker:$image"
# All it found, whatever the severity and with a fix or not, by kind of package.
jq -r '"\(.matches | length) advisories known in \(.distro.name) \(.distro.version): \(
  .matches | group_by(.artifact.type) | map("\(length) \(.[0].artifact.type)") | join(", "))"
' "$work/report.json"

# An advisory's severity is the one its source gives (Debian for its packages, GitHub for npm's),
# or the highest of the related ones when that source gives none. A listed id may be any of an
# advisory's names. A report without matches, a severity Grype adds or a line without its day stops
# jq, and the assignment fails.
found=$(jq -r --rawfile tolerated "$tolerated" '
  def rank: {Unknown: 0, Negligible: 1, Low: 2, Medium: 3, High: 4, Critical: 5}[.]
    // error("unknown severity \(.)");
  if (.matches | type) != "array" then error("Grype gave no report") else . end
  | (now | strftime("%Y-%m-%d")) as $today
  | ($tolerated | split("\n") | map(sub("#.*"; "") | [scan("\\S+")]) | map(select(. != []))
     | map(if (length == 2) and (.[1] | test("^\\d{4}-\\d{2}-\\d{2}$")) then {id: .[0], until: .[1]}
           else error("\(join(" ")): give an advisory and the last day it is tolerated") end)
    ) as $listed
  | [.matches[]
     | select(.vulnerability.fix.state == "fixed")
     | {
         id: .vulnerability.id,
         names: [.vulnerability.id, .relatedVulnerabilities[].id],
         severity: (if .vulnerability.severity != "Unknown" then .vulnerability.severity
                    else ([.relatedVulnerabilities[].severity] + ["Unknown"] | max_by(rank)) end),
         package: "\(.artifact.name) \(.artifact.version)",
         fixed: (.vulnerability.fix.versions | join(", "))
       }
     | select((.severity | rank) >= ("High" | rank))]
  | unique
  | .[]
  | .names as $names
  | "\(if ($listed | any((.id | IN($names[])) and .until >= $today)) then "tolerated" else "refused" end) \(.id) \(.severity) \(.package), fixed in \(.fixed)"
' "$work/report.json")

if [ -n "$found" ]; then
  echo "$found"
fi
if grep -q '^refused ' <<< "$found"; then
  echo "$image has advisories with a fix that $tolerated does not list (docs/architecture.md, The image's scan)." >&2
  exit 1
fi
