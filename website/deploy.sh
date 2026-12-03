#!/usr/bin/env bash
# Build the static site and copy it to the Pi. Installers are not uploaded.
# Usage: website/deploy.sh user@raspberrypi.local:/var/www/it-microevo
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DEST="${1:-}"

if [[ -z "$DEST" ]]; then
  echo "Usage: website/deploy.sh user@host:/var/www/it-microevo" >&2
  exit 1
fi

node "$ROOT/website/build.mjs"
rsync -a --delete "$ROOT/website/dist/" "$DEST/"
echo "Site synced to $DEST"
echo "Download buttons still point at the release host, not the Pi."
