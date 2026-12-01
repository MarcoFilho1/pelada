#!/bin/zsh
# Revisão noturna do robô (seg/ter/qua 22:00, pelo launchd com.pelada.revisao): o Claude Code lê as
# conversas e o log do dia, corrige com testes num clone só dele e abre no máximo um PR. Sempre termina
# com ~/Library/Logs/PeladaRobo/revisao/resultado.json, que o robô lê e manda ao dono.
# Uso: scripts/revisao/rodar.sh
set -u
export PATH="$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
LOGS="$HOME/Library/Logs/PeladaRobo"
export REVISAO_DIR="$LOGS/revisao"
export HOJE="$(TZ=America/Recife date +%F)"
export CONVERSAS="$LOGS/conversas/$HOJE.jsonl"
export ROBO_LOG="$LOGS/robo.log"
export GATE_DB="$HOME/zapgate-teste/dados/sessions/pelada/gate.db"
CLONE="$HOME/pelada-revisao"
PROMPT="$(dirname "$0")/PROMPT.md"
# Com o robô num celular (existe o arquivo "robo-no-celular"), o que ele viveu e os recados passam
# pelo banco: quem fala com o banco é só o ponte.mjs, daqui; o Claude Code continua sem acesso.
DADOS="$HOME/Library/Application Support/PeladaRobo"
PONTE="$(cd "$(dirname "$0")/../.." && pwd)/scripts/revisao/ponte.mjs"
NO_CELULAR=0
[[ -f "$DADOS/robo-no-celular" ]] && NO_CELULAR=1
ponte() { (cd "$(dirname "$PONTE")/../.." && node "$PONTE" "$@"); }
LIMITE_S=2700 # 45 min
mkdir -p "$REVISAO_DIR"

# O robô só vê resultado.json quando ele já está inteiro (mv é atômico na mesma pasta).
entregar() {
  mv -f "$1" "$REVISAO_DIR/resultado.json"
  if (( NO_CELULAR )); then
    ponte por resultado < "$REVISAO_DIR/resultado.json" || echo "$(date '+%F %R') não consegui deixar o resultado no banco para o robô"
  fi
}
falhou() {
  printf '{"quando":"%s","status":"falhou","motivo":"%s"}\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$1" > "$REVISAO_DIR/falhou.tmp"
  entregar "$REVISAO_DIR/falhou.tmp"
  echo "$(date '+%F %R') revisão falhou: $1"
  rmdir "$REVISAO_DIR/rodando" 2>/dev/null
  exit 1
}

# Trava: uma revisão por vez. Uma trava com mais de 2 h é sobra de uma rodada que morreu (reboot, kill).
[[ -n "$(find "$REVISAO_DIR/rodando" -maxdepth 0 -mmin +120 2>/dev/null)" ]] && rmdir "$REVISAO_DIR/rodando"
mkdir "$REVISAO_DIR/rodando" 2>/dev/null || { echo "$(date '+%F %R') já tem uma revisão rodando"; exit 0; }
echo "$(date '+%F %R') revisão de $HOJE começou"
PROMPT_TEXTO="Valores de hoje: HOJE=$HOJE; CONVERSAS=$CONVERSAS; ROBO_LOG=$ROBO_LOG; GATE_DB=$GATE_DB; REVISAO_DIR=$REVISAO_DIR

$(cat "$PROMPT")" || falhou "não achei as instruções da revisão"
rm -f "$REVISAO_DIR/saida.json"
# Revisão nova substitui a pendente: um "pode mergear" depois dela nunca junta o PR de outra noite.
rm -f "$REVISAO_DIR/pendente.json"
if (( NO_CELULAR )); then
  ponte apagar pendente
  # O registro do robô do celular vai para um arquivo à parte; o ZapGate dele não está neste Mac.
  export ROBO_LOG="$LOGS/robo-celular.log"
  export GATE_DB="(não disponível: o ZapGate roda no celular)"
  # Começa às 22h: o que veio depois da revisão anterior (o fim da noite e os dias sem revisão) entra nesta.
  # O banco guarda 7 dias; sem revisão anterior, desde ontem.
  DIAS=()
  ULTIMA="$(cat "$REVISAO_DIR/ultima.txt" 2>/dev/null)"
  PRIMEIRO="${ULTIMA%% *}"
  [[ "$PRIMEIRO" == <2000-2999>-<1-12>-<1-31> ]] || { PRIMEIRO="$(TZ=America/Recife date -v-1d +%F)"; ULTIMA="$PRIMEIRO 22:00"; }
  for i in 6 5 4 3 2 1 0; do
    D="$(TZ=America/Recife date -v-${i}d +%F)"
    [[ "$D" < "$PRIMEIRO" ]] || DIAS+=("$D")
  done
  (( ${#DIAS} )) || DIAS=("$HOJE")
  : > "$ROBO_LOG.novo"; CONVERSAS=""
  for D in "${DIAS[@]}"; do
    ponte baixar "$D" "$LOGS/conversas/$D.jsonl" "$ROBO_LOG.dia" || falhou "não consegui trazer do banco as conversas do robô"
    cat "$ROBO_LOG.dia" >> "$ROBO_LOG.novo"; CONVERSAS="$CONVERSAS $LOGS/conversas/$D.jsonl"
  done
  mv -f "$ROBO_LOG.novo" "$ROBO_LOG"; rm -f "$ROBO_LOG.dia"
  AGORA="$(TZ=America/Recife date '+%F %R')"
  PROMPT_TEXTO="Valores de hoje: HOJE=$HOJE; DESDE=$ULTIMA (horário de Recife; o que veio antes já foi revisto); CONVERSAS=$CONVERSAS; ROBO_LOG=$ROBO_LOG; GATE_DB=$GATE_DB; REVISAO_DIR=$REVISAO_DIR

$(cat "$PROMPT")"
fi

# Clone só da revisão (fora do Desktop: o launchd não entra lá), sempre igual à develop.
if [[ ! -d "$CLONE/.git" ]]; then
  git clone -q "$(git -C "$HOME/pelada" remote get-url origin)" "$CLONE" || falhou "não consegui clonar o repositório"
fi
cd "$CLONE" || falhou "o clone da revisão não abriu"
git fetch -q origin && git checkout -q develop && git reset -q --hard origin/develop && git clean -qfd || falhou "não consegui atualizar o clone"
# Sem .env de propósito: a revisão não tem como chegar no banco de produção.
pnpm install --frozen-lockfile --silent || falhou "a instalação das dependências falhou"
# Tipos que o Next gera (PageProps…): sem eles o tsc falha em páginas que a revisão nem tocou.
pnpm -s next typegen >/dev/null || falhou "não consegui gerar os tipos do Next"

# A suíte de testes leva minutos: roda em primeiro plano, com prazo folgado. Sem isto o Claude Code a deixava em
# segundo plano, terminava a vez esperando e saía sem escrever o resultado (25/11). Quem limita o total é a trava de 45 min.
export BASH_DEFAULT_TIMEOUT_MS=1200000 BASH_MAX_TIMEOUT_MS=1200000 CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS=0
claude -p "$PROMPT_TEXTO" \
  --permission-mode acceptEdits \
  --allowedTools "Read" "Edit" "Write" "Grep" "Glob" \
    "Bash(pnpm vitest:*)" "Bash(pnpm tsc:*)" "Bash(pnpm eslint:*)" \
    "Bash(git status:*)" "Bash(git diff:*)" "Bash(git log:*)" "Bash(git show:*)" "Bash(git add:*)" "Bash(git commit:*)" \
    "Bash(git checkout -b revisao/*)" "Bash(git switch -c revisao/*)" "Bash(git push -u origin revisao/*)" \
    "Bash(gh pr create:*)" "Bash(gh pr view:*)" "Bash(sqlite3 -readonly:*)" "Bash(grep:*)" "Bash(tail:*)" "Bash(head:*)" "Bash(ls:*)" \
  --disallowedTools "Bash(gh pr merge:*)" "Bash(gh api:*)" "Bash(git push origin develop:*)" "Bash(git push origin main:*)" \
    "Read(**/.env*)" "Read(~/.ssh/**)" "Read(~/zapgate-teste/.chave)" "Read(~/Desktop/**)" "Read(~/pelada/**)" &
PID=$!
( sleep $LIMITE_S && kill $PID 2>/dev/null && echo "$(date '+%F %R') passou de 45 min; revisão parada" ) &
VIGIA=$!
wait $PID
CODIGO=$?
kill $VIGIA 2>/dev/null

if [[ ! -s "$REVISAO_DIR/saida.json" ]]; then
  if (( CODIGO == 143 )); then falhou "passou de 45 minutos"; fi
  falhou "o Claude Code terminou sem escrever o resultado (código $CODIGO)"
fi
entregar "$REVISAO_DIR/saida.json"
[[ -n "${AGORA:-}" ]] && grep -qv '"status":"falhou"' "$REVISAO_DIR/resultado.json" && echo "$AGORA" > "$REVISAO_DIR/ultima.txt"
echo "$(date '+%F %R') revisão terminou: $(cat "$REVISAO_DIR/resultado.json")"
rmdir "$REVISAO_DIR/rodando" 2>/dev/null
