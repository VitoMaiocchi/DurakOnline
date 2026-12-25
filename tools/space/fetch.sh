#!/bin/bash
# Downloads the NASA originals listed in tools/space/sources.txt into tools/space/raw/ (git-ignored; ~700 MB).
# docs/space/ROADMAP.md, step A4. Resumes a broken download; checks each file's SHA-256 against sources.txt.
# A file whose sum is still "-" gets its sum written into sources.txt after the download: commit that change.
# Run again any time: complete, matching files are not downloaded again.
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
LIST=$HERE/sources.txt
RAW=$HERE/raw
mkdir -p "$RAW"
fail=0
while read -r name sum url; do
  [[ -z "$name" || "$name" == \#* ]] && continue
  out=$RAW/$name
  if [[ -f "$out" && "$sum" != "-" ]] && echo "$sum  $out" | sha256sum --check --status; then
    echo "ok       $name"; continue
  fi
  echo "fetch    $name"
  # -C - resumes; --fail stops on 404 instead of saving an error page
  if ! curl --fail --location --retry 3 -C - --progress-bar -o "$out" "$url"; then
    echo "FAILED   $name: could not download $url (has NASA moved it?)" >&2; fail=1; continue
  fi
  got=$(sha256sum "$out" | cut -d' ' -f1)
  if [[ "$sum" == "-" ]]; then
    sed -i "s|^$name - |$name $got |" "$LIST"
    echo "new sum  $name $got (written to sources.txt: commit it)"
  elif [[ "$got" != "$sum" ]]; then
    echo "FAILED   $name: SHA-256 is $got, sources.txt says $sum. Delete the file and run again;" \
         "if it fails again, NASA changed the file." >&2
    fail=1
  else
    echo "ok       $name"
  fi
done < "$LIST"
exit $fail
