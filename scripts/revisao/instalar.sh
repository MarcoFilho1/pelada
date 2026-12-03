#!/bin/zsh
# Agenda a revisão: LaunchAgent com.pelada.revisao, uma vez por dia às 8h (desde 03/12; antes era a cada 30 minutos).
# A rodada das 8h revê tudo desde a anterior: o dia de ontem inteiro, com o fim da noite.
# Uso: scripts/revisao/instalar.sh            (instala ou atualiza)
#      scripts/revisao/instalar.sh remover
set -e
ROTULO=com.pelada.revisao
PLIST="$HOME/Library/LaunchAgents/$ROTULO.plist"
launchctl bootout "gui/$(id -u)/$ROTULO" 2>/dev/null || true
if [[ "${1:-}" == remover ]]; then rm -f "$PLIST"; echo "revisão desagendada"; exit 0; fi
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
  <dict><key>Hour</key><integer>8</integer><key>Minute</key><integer>0</integer></dict>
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
echo "revisão agendada: uma vez por dia, às 8h ($PLIST)"
