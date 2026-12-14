#!/bin/zsh
# Publica a atualização do robô do celular quando a `main` muda. Roda de 5 em 5 minutos por um
# serviço do Mac (scripts/android/instalar-publicador.sh), numa cópia do repositório só para isso.
#
# A cada volta: busca a `main`; se ela mudou desde a última publicação E a mudança mexe no robô,
# instala as dependências, empacota, assina com a chave que só existe neste Mac e publica.
# Mudança que não mexe no robô (só o site, só documentação) é só anotada, sem publicar.
# Se algo falhar, a mesma versão é tentada de novo na volta seguinte (o aviso de falha sai uma vez só).
set -u
export PATH="/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:$PATH"
cd "$(dirname "$0")/../.."

MARCA="$HOME/Library/Application Support/PeladaRobo/android-publicado.txt"
hora() { date "+%Y-%m-%d %H:%M"; }
avisar() { osascript -e "display notification \"$2\" with title \"$1\"" >/dev/null 2>&1 || true; }
# A falha volta a cada 5 minutos enquanto durar (site fora do ar, por exemplo): avisa uma vez por versão.
FALHA_AVISADA="$HOME/Library/Application Support/PeladaRobo/android-falha-avisada.txt"
avisarFalha() {
  [ "$(cat "$FALHA_AVISADA" 2>/dev/null)" = "$NOVA" ] && return 0
  echo "$NOVA" > "$FALHA_AVISADA"
  avisar "Robô da Pelada" "$1"
}

# Com o robô num celular, o "pode mergear" do dono chega pelo banco: se há um pedido, junta o PR
# (testes antes, sempre) antes de olhar a main. O merge muda a main, e a publicação sai logo abaixo.
# Só das 8h às 22h, e só na volta que cai nos primeiros 5 minutos de cada quarto de hora (este script
# roda de 5 em 5): o Neon desliga o banco depois de 5 minutos sem consulta, e a consulta de 5 em 5
# minutos o deixava ligado dia e noite (80% do mês gasto em 14/12). O robô consulta nos mesmos quartos de hora.
HORA_AGORA=$((10#$(date +%H)))
MINUTO_AGORA=$((10#$(date +%M)))
if [ -f "$HOME/Library/Application Support/PeladaRobo/robo-no-celular" ] && [ "$HORA_AGORA" -ge 8 ] && [ "$HORA_AGORA" -lt 22 ] && [ $((MINUTO_AGORA % 15)) -lt 5 ]; then
  PEDIDO=$(node scripts/revisao/ponte.mjs tirar pedido 2>/dev/null || true)
  PR=$(printf '%s' "$PEDIDO" | sed -n 's/.*"pr":\([0-9][0-9]*\).*/\1/p')
  if [ -n "$PR" ]; then
    echo "$(hora) pedido de juntar o PR #$PR (\"pode mergear\" do dono)"
    zsh scripts/revisao/mergear.sh "$PR" >> "$HOME/Library/Logs/PeladaRobo/revisao.log" 2>&1 || echo "$(hora) o merge do PR #$PR falhou (veja revisao.log)"
  fi
fi

git fetch -q origin main || { echo "$(hora) não consegui buscar a main (sem internet?)"; exit 0; }
NOVA=$(git rev-parse origin/main)
ANTIGA=$(cat "$MARCA" 2>/dev/null || echo "")
[ "$NOVA" = "$ANTIGA" ] && exit 0

# O que mexe no robô: o código, as dependências e o próprio empacotamento.
if [ -n "$ANTIGA" ] && git cat-file -e "$ANTIGA" 2>/dev/null; then
  if git diff --quiet "$ANTIGA" "$NOVA" -- src package.json pnpm-lock.yaml scripts/compilar-robo-android.mjs scripts/android; then
    echo "$(hora) main em ${NOVA:0:7}: nada que mexa no robô; não publica"
    echo "$NOVA" > "$MARCA"
    exit 0
  fi
fi

echo "$(hora) main em ${NOVA:0:7}: publicando"
git checkout -q --detach "$NOVA" || { echo "$(hora) não consegui ir para ${NOVA:0:7}"; exit 1; }
pnpm install --frozen-lockfile --prefer-offline >/dev/null 2>&1 || { echo "$(hora) pnpm install falhou"; avisarFalha "A atualização ${NOVA:0:7} não foi publicada: as dependências não instalaram. Tento de novo a cada 5 minutos."; exit 1; }
if SAIDA=$(node scripts/android/publicar-robo.mjs --subir 2>&1); then
  echo "$NOVA" > "$MARCA"
  VERSAO=$(echo "$SAIDA" | sed -n 's/.*pronto em .*: robô \([^,]*\).*/\1/p' | tail -1)
  echo "$(hora) publicado: robô ${VERSAO:-${NOVA:0:7}}"
  avisar "Robô da Pelada" "Atualização ${VERSAO:-${NOVA:0:7}} publicada. O celular pega em até 6 horas."
else
  echo "$(hora) a publicação falhou:"
  echo "$SAIDA" | tail -5
  avisarFalha "A atualização ${NOVA:0:7} não foi publicada. Tento de novo a cada 5 minutos. Veja ~/Library/Logs/PeladaRobo/publicar.log"
  exit 1
fi
