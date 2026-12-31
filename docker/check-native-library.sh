#!/usr/bin/env bash
# Checks the native files that a package downloaded when npm installed it against the sha256 that the
# repository keeps, and fails on a file whose digest differs, on a file that has none for its
# architecture, and on a folder with no native file: an install that downloaded nothing must not
# pass for one that was checked.
#
# Usage: docker/check-native-library.sh <the package's folder> <file of digests>
# The file has a line "<sha256>  <name of the .node file>" for each architecture. A line that is not
# so, a comment included, lists nothing.
set -euo pipefail

folder=${1:?"Usage: check-native-library.sh <the package's folder> <file of digests>"}
digests=${2:?"Usage: check-native-library.sh <the package's folder> <file of digests>"}

checked=0
for file in "$folder"/*.node; do
  if [ ! -e "$file" ]; then break; fi
  name=$(basename "$file")
  expected=
  while read -r digest listed _ || [ -n "$digest" ]; do
    if [[ $digest =~ ^[0-9a-f]{64}$ ]] && [ "$listed" = "$name" ]; then expected=$digest; fi
  done <"$digests"
  if [ -z "$expected" ]; then
    echo "$name: $digests lists no digest for it, so that its architecture is not one the image is built for." >&2
    exit 1
  fi
  # The digests are compared as text: the sha256sum of a developer's Mac has no --check, and the
  # test of this script runs there too.
  actual=$(sha256sum "$file")
  if [ "${actual%% *}" != "$expected" ]; then
    echo "$name differs from the digest that $digests lists." >&2
    exit 1
  fi
  checked=$((checked + 1))
done
if [ "$checked" -eq 0 ]; then
  echo "No native file in $folder: the install downloaded none." >&2
  exit 1
fi
echo "$checked native file(s) match the digests of $digests"
