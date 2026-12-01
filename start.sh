#!/bin/bash
# Arranca StreamPad. Uso: ./start.sh   (o doble clic en "StreamPad.command")
cd "$(dirname "$0")" || exit 1
if ! command -v node >/dev/null 2>&1; then
  echo "No encontré Node.js. Instálalo con:  brew install node   o desde https://nodejs.org"
  exit 1
fi
exec node server.js
