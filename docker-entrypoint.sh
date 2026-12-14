#!/bin/sh
# Docker creates a new data volume owned by root, but the server runs as `node`. Without this step the server
# cannot write attachments, design drafts or screenshots (EACCES). Hand the folder over once, then drop root.
# Worst case is "the server runs as root with a warning", never "the server does not start".
set -e

if [ "$(id -u)" = "0" ]; then
  DIR="${DATA_DIR:-/app/data}"
  mkdir -p "$DIR"
  find "$DIR" -xdev ! -user node -exec chown node:node {} + \
    || echo "Warnung: Besitzer von $DIR konnte nicht auf node gesetzt werden" >&2

  # setpriv keeps the environment of root; the Claude child process of server runs writes ~/.claude below $HOME
  NODE_HOME="$(getent passwd node 2>/dev/null | cut -d: -f6 || true)"
  NODE_HOME="${NODE_HOME:-/home/node}"

  if command -v setpriv >/dev/null 2>&1 && setpriv --reuid=node --regid=node --init-groups true >/dev/null 2>&1; then
    export HOME="$NODE_HOME" USER=node LOGNAME=node
    exec setpriv --reuid=node --regid=node --init-groups "$@"
  fi
  echo "Warnung: setpriv nicht nutzbar, der Server läuft als root" >&2
fi

exec "$@"
