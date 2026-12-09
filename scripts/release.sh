#!/usr/bin/env bash
# Usage: ./scripts/release.sh [patch|minor|major]   (default: patch)
# Bumps the version, packages the .vsix, commits, tags, pushes and creates a GitHub Release with the .vsix attached.
set -euo pipefail
cd "$(dirname "$0")/.."
BUMP="${1:-patch}"
command -v gh >/dev/null || { echo "Install the GitHub CLI (gh) and run: gh auth login"; exit 1; }

if [ -n "$(git status --porcelain)" ]; then
  echo "Working tree has uncommitted changes. They will be included in the release commit."
fi

npm version "$BUMP" --no-git-tag-version >/dev/null
VERSION="$(node -p "require('./package.json').version")"
rm -f ./*.vsix
npx --yes @vscode/vsce package --skip-license
VSIX="claude-accounts-${VERSION}.vsix"

git add -A
git commit -m "Release v${VERSION}"
git tag "v${VERSION}"
git push origin HEAD --tags
gh release create "v${VERSION}" "$VSIX" --title "v${VERSION}" --generate-notes
echo "Released v${VERSION}. VS Code will offer the update on next start or via 'Claude Accounts: Check for Updates'."
