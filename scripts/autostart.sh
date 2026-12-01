#!/bin/bash
# Instala o quita StreamPad como servicio que arranca solo al iniciar sesión en macOS.
#   bash scripts/autostart.sh install
#   bash scripts/autostart.sh uninstall
#   bash scripts/autostart.sh status
set -e
LABEL="com.streampad.server"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
DIR="$(cd "$(dirname "$0")/.." && pwd)"
NODE="$(command -v node || true)"
DOMAIN="gui/$(id -u)"

case "${1:-install}" in
  install)
    if [ -z "$NODE" ]; then echo "No encontré node en el PATH."; exit 1; fi
    mkdir -p "$HOME/Library/LaunchAgents" "$DIR/logs"
    cat > "$PLIST" <<PL
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key>
  <array><string>$NODE</string><string>$DIR/server.js</string></array>
  <key>WorkingDirectory</key><string>$DIR</string>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>EnvironmentVariables</key>
  <dict><key>PATH</key><string>/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin</string></dict>
  <key>StandardOutPath</key><string>$DIR/logs/streampad.log</string>
  <key>StandardErrorPath</key><string>$DIR/logs/streampad.log</string>
</dict>
</plist>
PL
    launchctl bootout "$DOMAIN" "$PLIST" 2>/dev/null || true
    launchctl bootstrap "$DOMAIN" "$PLIST"
    echo "✔ StreamPad arrancará solo al iniciar sesión."
    echo "  Registro: $DIR/logs/streampad.log"
    echo "  Nota: para atajos de teclado, da permiso de Accesibilidad a: $NODE"
    ;;
  uninstall)
    launchctl bootout "$DOMAIN" "$PLIST" 2>/dev/null || true
    rm -f "$PLIST"
    echo "✔ Autoarranque desactivado."
    ;;
  status)
    launchctl print "$DOMAIN/$LABEL" 2>/dev/null | grep -E "state|pid" || echo "No está instalado."
    ;;
  *)
    echo "Uso: $0 install|uninstall|status"; exit 1;;
esac
