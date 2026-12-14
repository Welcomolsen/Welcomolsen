#!/bin/sh
# Sauvegarde quotidienne de la base de synchro (à mettre dans la crontab du VPS).
set -eu
DEST=${1:-/root/fordiv-backups}
mkdir -p "$DEST"
docker compose -f "$(dirname "$0")/docker-compose.yml" exec -T sync \
  node -e "const {DatabaseSync}=require('node:sqlite');new DatabaseSync('/data/fordiv.db').exec(\"VACUUM INTO '/data/backup.db'\")"
docker compose -f "$(dirname "$0")/docker-compose.yml" cp sync:/data/backup.db "$DEST/fordiv-$(date +%F).db"
find "$DEST" -name 'fordiv-*.db' -mtime +30 -delete
