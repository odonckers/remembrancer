#!/usr/bin/env bash
# Re-copy the vendored design skills from upstream main. Read the diff before you commit.
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

pull() { # repo, path in repo, skill name
  git clone -q --depth 1 "https://github.com/$1" "$tmp/$3"
  rm -rf "$root/.claude/skills/$3"
  cp -r "$tmp/$3/$2" "$root/.claude/skills/$3"
  cp "$tmp/$3/LICENSE" "$root/.claude/skills/$3/LICENSE"
  echo "$3: $(git -C "$tmp/$3" rev-parse --short HEAD). Update the commit in .claude/skills/README.md."
}

pull Nutlope/hallmark skills/hallmark hallmark
pull Leonxlnx/taste-skill skills/taste-skill taste-skill
pull nextlevelbuilder/ui-ux-pro-max-skill .claude/skills/ui-ux-pro-max ui-ux-pro-max
