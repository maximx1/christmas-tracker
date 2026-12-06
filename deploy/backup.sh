#!/bin/sh
# Copies the live database out of the running container, safely.
#   deploy/backup.sh [directory]      (default: ./backups)
# Run it from the folder that holds compose.yaml.
set -eu

dest="${1:-./backups}"
stamp="$(date +%Y%m%d-%H%M%S)"
inside="/data/backup-$stamp.db"

mkdir -p "$dest"
docker compose exec -T app node server/cli.ts backup "$inside"
docker compose cp "app:$inside" "$dest/christmas-$stamp.db"
docker compose exec -T app rm "$inside"
echo "Saved $dest/christmas-$stamp.db"
