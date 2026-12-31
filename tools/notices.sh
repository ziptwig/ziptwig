#!/bin/sh
# Run after the production-only install in the native build stage.
set -eu
out=dist/licenses
mkdir -p "$out"
cp LICENSE contract/CLI-LICENSE "$out/"
cp src/adapters/cli/completion/LICENSE "$out/Symfony-Console.txt"
awk '$0 == "/*" { copying = 1; next } $0 == "*/" { exit } copying' \
    src/domain/visits/crawler-patterns.ts > "$out/Crawler-Detect.txt"
grep -q 'Copyright' "$out/Crawler-Detect.txt"

# Keep each installed dependency's attribution with its license, including nested versions.
find node_modules -type f \( \
    -iname 'license' -o -iname 'licence' -o -iname 'license.md' -o -iname 'license.txt' \
    -o -iname 'license-*' -o -iname 'notice' -o -iname 'notice.txt' -o -iname 'notice.md' \
    -o -iname 'copying' \) > dist/notice-paths
LC_ALL=C sort dist/notice-paths | while IFS= read -r path; do
    printf '\n--- %s ---\n\n' "$path"
    cat "$path"
    printf '\n'
done > "$out/dependencies.txt"
test -s "$out/dependencies.txt"
rm dist/notice-paths
