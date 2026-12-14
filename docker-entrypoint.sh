#!/bin/sh
# Docker creates a new data volume owned by root, but the server runs as `node`. Without this step the server
# cannot write attachments, design drafts or screenshots (EACCES). Hand the folder over once, then drop root.
set -e

if [ "$(id -u)" = "0" ]; then
  DIR="${DATA_DIR:-/app/data}"
  mkdir -p "$DIR"
  find "$DIR" -xdev ! -user node -exec chown node:node {} + \
    || echo "Warnung: Besitzer von $DIR konnte nicht auf node gesetzt werden" >&2
  if command -v setpriv >/dev/null 2>&1; then
    exec setpriv --reuid=node --regid=node --init-groups "$@"
  fi
  # never leave the server down over this: it still runs, but as root, and says so
  echo "Warnung: setpriv fehlt, der Server läuft als root" >&2
fi

exec "$@"
