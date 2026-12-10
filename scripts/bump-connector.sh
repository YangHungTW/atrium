#!/bin/sh
# Move a built-in service's connector (connectors/<id>/) to another exact version: its
# package.json and package-lock.json are made again (no package's scripts run, nothing is
# installed), and what changed is printed for a person to review before it is committed. The hub
# installs it again (npm ci --ignore-scripts) the next time the connection starts, because the
# lockfile changed (src/hub/connectors.ts).
#
#   scripts/bump-connector.sh notion 2.6.2
#   scripts/bump-connector.sh gmail 1.0.1
set -eu
[ $# -eq 2 ] || { echo "usage: $0 <id> <exact version>"; exit 2; }
id="$1" version="$2"
dir="$(cd "$(dirname "$0")/.." && pwd)/connectors/$id"
[ -f "$dir/package-lock.json" ] || { echo "no connector \"$id\" (connectors/$id/package-lock.json)"; exit 1; }
echo "$version" | grep -Eq '^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?$' || { echo "an exact version only (1.2.3), never ^, ~ or latest"; exit 2; }

cd "$dir"
pkg="$(node -p 'Object.keys(require("./package.json").dependencies)[0]')"
old="$(mktemp)"
trap 'rm -f "$old"' EXIT
cp package-lock.json "$old"

npm pkg set "dependencies.$pkg=$version"
npm install --package-lock-only --ignore-scripts --save-exact --no-audit --no-fund >/dev/null

echo "== $pkg@$version: its own scripts and entry (connectors.ts names the entry: change it there if bin moved)"
npm view "$pkg@$version" scripts bin
echo
echo "== what changed in the tree"
node -e '
const [before, after] = process.argv.slice(1).map((f) => require(f).packages);
const name = (p) => p.replace(/^.*node_modules\//, "");
for (const p of Object.keys(after).filter(Boolean)) {
  if (!before[p]) console.log(`+ ${name(p)} ${after[p].version}`);
  else if (before[p].version !== after[p].version) console.log(`~ ${name(p)} ${before[p].version} -> ${after[p].version}`);
}
for (const p of Object.keys(before).filter(Boolean)) if (!after[p]) console.log(`- ${name(p)} ${before[p].version}`);
const scripts = Object.keys(after).filter((p) => p && after[p].hasInstallScript);
console.log(scripts.length ? `\nInstall scripts (never run by the hub; check it works without them): ${scripts.map(name).join(", ")}` : "\nNo package has an install script.");
const loose = Object.keys(after).filter((p) => p && !after[p].integrity);
if (loose.length) { console.log(`Without integrity: ${loose.map(name).join(", ")}`); process.exitCode = 1; }
' "$old" "$dir/package-lock.json"
echo
echo "Review the above, then: node --test test/connectors.test.ts, and commit connectors/$id/."
