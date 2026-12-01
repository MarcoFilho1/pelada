#!/bin/zsh
# Agenda a revisão: LaunchAgent com.pelada.revisao, a cada 30 minutos (o script só trabalha das 8h às 22h).
# Uso: scripts/revisao/instalar.sh            (instala ou atualiza)
#      scripts/revisao/instalar.sh remover
set -e
ROTULO=com.pelada.revisao
PLIST="$HOME/Library/LaunchAgents/$ROTULO.plist"
launchctl bootout "gui/$(id -u)/$ROTULO" 2>/dev/null || true
if [[ "${1:-}" == remover ]]; then rm -f "$PLIST"; echo "revisão desagendada"; exit 0; fi
em() { echo "    <dict><key>Minute</key><integer>$1</integer></dict>"; }
cat > "$PLIST" <<PL
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>$ROTULO</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/zsh</string>
    <string>$HOME/pelada/scripts/revisao/rodar.sh</string>
    <string>--meia-hora</string>
  </array>
  <key>StartCalendarInterval</key>
  <array>
$(em 0)
$(em 30)
  </array>
  <key>StandardOutPath</key>
  <string>$HOME/Library/Logs/PeladaRobo/revisao.log</string>
  <key>StandardErrorPath</key>
  <string>$HOME/Library/Logs/PeladaRobo/revisao.log</string>
  <key>ProcessType</key>
  <string>Background</string>
</dict>
</plist>
PL
plutil -lint "$PLIST" >/dev/null
launchctl bootstrap "gui/$(id -u)" "$PLIST"
echo "revisão agendada: a cada 30 min, das 8h às 22h ($PLIST)"
