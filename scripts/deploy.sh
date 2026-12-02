#!/usr/bin/env bash
# Build the app and publish dist/ to the gh-pages branch (GitHub Pages).
set -euo pipefail
cd "$(dirname "$0")/.."
npx vite build
tmp="$(mktemp -d)"
cp -r dist/. "$tmp/"
touch "$tmp/.nojekyll"
remote="$(git remote get-url origin)"
(
  cd "$tmp"
  git init -q -b gh-pages
  git add -A
  git -c user.name="$(git -C "$OLDPWD" config user.name || echo DiceMaster)" -c user.email="$(git -C "$OLDPWD" config user.email || echo dicemaster@users.noreply.github.com)" commit -q -m "Deploy DiceMaster"
  git push -f "$remote" gh-pages
)
rm -rf "$tmp"
echo "Deployed. Site: https://zerodickthirty.github.io/DiceMaster/"
