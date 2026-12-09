#!/bin/zsh
# Revisão do robô (a cada 30 min, pelo launchd com.pelada.revisao): o Claude Code lê as
# conversas e o log do dia, corrige com testes num clone só dele e abre no máximo um PR. Sempre termina
# com ~/Library/Logs/PeladaRobo/revisao/resultado.json, que o robô lê e manda ao dono.
# Uso: scripts/revisao/rodar.sh               (revê tudo, na hora)
#      scripts/revisao/rodar.sh --meia-hora   (só das 8h às 22h, com conversa nova e sem PR dela esperando;
#                                              sem nada a corrigir, não avisa ninguém)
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
MEIA_HORA=0
[[ "${1:-}" == --meia-hora ]] && MEIA_HORA=1
export BRANCH="revisao/$HOJE-$(TZ=America/Recife date +%H%M)"
mkdir -p "$REVISAO_DIR"
# O login do Claude Code para tarefas sem ninguém olhando (`claude setup-token`): o token fica num arquivo só do dono.
TOKEN="$HOME/Library/Application Support/PeladaRobo/claude-token"
[[ -s "$TOKEN" ]] && export CLAUDE_CODE_OAUTH_TOKEN="$(tr -d '[:space:]' < "$TOKEN")"

# O robô só vê resultado.json quando ele já está inteiro (mv é atômico na mesma pasta).
entregar() {
  mv -f "$1" "$REVISAO_DIR/resultado.json"
  # De meia em meia hora só vale contar o que precisa do dono: um PR, ou a primeira falha do dia.
  if (( MEIA_HORA )); then
    grep -q '"status" *: *"nada"' "$REVISAO_DIR/resultado.json" && { rm -f "$REVISAO_DIR/resultado.json"; return; }
    if grep -q '"status" *: *"falhou"' "$REVISAO_DIR/resultado.json"; then
      [[ "$(cat "$REVISAO_DIR/falha-avisada.txt" 2>/dev/null)" == "$HOJE" ]] && { rm -f "$REVISAO_DIR/resultado.json"; return; }
      echo "$HOJE" > "$REVISAO_DIR/falha-avisada.txt"
    fi
  fi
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

if (( MEIA_HORA )); then
  HORA=$(TZ=America/Recife date +%-H)
  (( HORA >= 8 && HORA < 22 )) || exit 0
  # O resumo do dia, uma vez, na rodada das 21h (mesmo sem conversa nova ou com PR esperando).
  if (( HORA == 21 )) && [[ "$(cat "$REVISAO_DIR/resumo-mandado.txt" 2>/dev/null)" != "$HOJE" ]]; then
    VEZES=$(grep -c "^$HOJE" "$REVISAO_DIR/rodadas.txt" 2>/dev/null); ACHOU=$(grep "^$HOJE" "$REVISAO_DIR/rodadas.txt" 2>/dev/null | awk '{s+=$2} END {print s+0}')
    NO_AR="$(cd "$(dirname "$0")" && gh pr list --state merged --limit 30 --json number,headRefName --jq '[.[] | select(.headRefName | startswith("revisao/'$HOJE'")) | .number] | join(" ")' 2>/dev/null)"
    JUNTOS=0; for n in ${=NO_AR}; do JUNTOS=$(( JUNTOS + $(grep "^$HOJE [0-9]* $n\$" "$REVISAO_DIR/rodadas.txt" 2>/dev/null | awk '{s+=$2} END {print s+0}') )); done
    printf '{"quando":"%s","status":"resumo","vezes":%d,"achou":%d,"noAr":%d}\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "${VEZES:-0}" "${ACHOU:-0}" "$JUNTOS" > "$REVISAO_DIR/resumo.tmp"
    entregar "$REVISAO_DIR/resumo.tmp" && echo "$HOJE" > "$REVISAO_DIR/resumo-mandado.txt"
  fi
  # Um PR dela esperando o "pode mergear": outra rodada o trocaria por baixo de quem vai aprovar.
  ABERTOS="$(cd "$(dirname "$0")" && gh pr list --state open --json number,headRefName --jq '[.[] | select(.headRefName | startswith("revisao/")) | "#\(.number)"] | join(" ")')" || { echo "$(date '+%F %R') sem acesso ao GitHub, a revisão fica para a próxima"; exit 0; }
  # Parada sem linha no registro parecia revisão quebrada (02/12): diz por que não rodou.
  if [[ -n "$ABERTOS" ]]; then
    echo "$(date '+%F %R') revisão parada: o PR $ABERTOS espera o \"pode mergear\""
    # Parada só no registro do Mac, ninguém via: ficou 5 dias sem revisão esperando o #183 (04–09/12).
    # Uma vez por dia, lembra o dono pelo robô, a partir do dia seguinte ao aviso do PR.
    if [[ "$(cat "$REVISAO_DIR/esperando-avisado.txt" 2>/dev/null)" != "$HOJE" ]]; then
      ESPERA="$(cd "$(dirname "$0")" && gh pr list --state open --json number,url,createdAt,headRefName --jq '[.[] | select(.headRefName | startswith("revisao/"))] | sort_by(.createdAt) | .[0] | "\(.number) \(.url) \(.createdAt)"' 2>/dev/null)"
      read -r NUM_ESPERA URL_ESPERA DESDE_ESPERA <<< "$ESPERA"
      DESDE_S="$(date -j -u -f '%Y-%m-%dT%H:%M:%SZ' "$DESDE_ESPERA" +%s 2>/dev/null || echo 0)"
      if [[ "$NUM_ESPERA" == <-> ]] && (( DESDE_S > 0 && $(date +%s) - DESDE_S > 20 * 3600 )); then
        printf '{"quando":"%s","status":"esperando","pr":%d,"url":"%s","desde":"%s"}\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$NUM_ESPERA" "$URL_ESPERA" "$DESDE_ESPERA" > "$REVISAO_DIR/esperando.tmp"
        entregar "$REVISAO_DIR/esperando.tmp" && echo "$HOJE" > "$REVISAO_DIR/esperando-avisado.txt"
      fi
    fi
    exit 0
  fi
fi

# Trava: uma revisão por vez. Uma trava com mais de 2 h é sobra de uma rodada que morreu (reboot, kill).
[[ -n "$(find "$REVISAO_DIR/rodando" -maxdepth 0 -mmin +120 2>/dev/null)" ]] && rmdir "$REVISAO_DIR/rodando"
mkdir "$REVISAO_DIR/rodando" 2>/dev/null || { echo "$(date '+%F %R') já tem uma revisão rodando"; exit 0; }
echo "$(date '+%F %R') revisão de $HOJE começou"
PROMPT_TEXTO="Valores de hoje: HOJE=$HOJE; BRANCH=$BRANCH; CONVERSAS=$CONVERSAS; ROBO_LOG=$ROBO_LOG; GATE_DB=$GATE_DB; REVISAO_DIR=$REVISAO_DIR

$(cat "$PROMPT")" || falhou "não achei as instruções da revisão"
rm -f "$REVISAO_DIR/saida.json"
if (( NO_CELULAR )); then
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
  PROMPT_TEXTO="Valores de hoje: HOJE=$HOJE; BRANCH=$BRANCH; DESDE=$ULTIMA (horário de Recife; o que veio antes já foi revisto); CONVERSAS=$CONVERSAS; ROBO_LOG=$ROBO_LOG; GATE_DB=$GATE_DB; REVISAO_DIR=$REVISAO_DIR

$(cat "$PROMPT")"
fi

# As ideias que os organizadores aprovaram no WhatsApp ("feedback"), esperando a revisão.
SUGESTOES="$REVISAO_DIR/sugestoes.json"
echo '[]' > "$SUGESTOES"
(( NO_CELULAR )) && { ponte listar 'sugestao:' > "$SUGESTOES.novo" 2>/dev/null && mv -f "$SUGESTOES.novo" "$SUGESTOES"; }
PROMPT_TEXTO="SUGESTOES=$SUGESTOES; $PROMPT_TEXTO"
# Sem conversa nova nem falha nova no registro desde a última rodada que terminou, não há o que rever.
CONTAGEM="$(cat ${=CONVERSAS} 2>/dev/null | grep -oE '"quando":"[^"]+"' | sort | tail -1) $(grep -E 'não saiu|^.{16} erro|não lido|recusado' "$ROBO_LOG" 2>/dev/null | tail -1 | shasum | cut -c1-12) $(shasum < "$SUGESTOES" | cut -c1-12)"
if (( MEIA_HORA )) && { [[ "$(cat "$REVISAO_DIR/vistas.txt" 2>/dev/null)" == "$CONTAGEM" ]] || [[ -z "$(cat ${=CONVERSAS} 2>/dev/null)" && "$(cat "$SUGESTOES")" == "[]" ]]; }; then
  rmdir "$REVISAO_DIR/rodando" 2>/dev/null
  exit 0
fi
# Revisão nova substitui a pendente: um "pode mergear" depois dela nunca junta o PR de outra rodada.
rm -f "$REVISAO_DIR/pendente.json"
(( NO_CELULAR )) && ponte apagar pendente

# Clone só da revisão (fora do Desktop: o launchd não entra lá), sempre igual à develop.
if [[ ! -d "$CLONE/.git" ]]; then
  git clone -q "$(git -C "$HOME/pelada" remote get-url origin)" "$CLONE" || falhou "não consegui clonar o repositório"
fi
cd "$CLONE" || falhou "o clone da revisão não abriu"
# Uma rodada interrompida (45 min) deixa mudança sem commit: ela já está no PR dela ou se perde de propósito.
git fetch -q origin && git reset -q --hard && git clean -qfd && git checkout -q -f develop && git reset -q --hard origin/develop && git clean -qfd || falhou "não consegui atualizar o clone"
# Sem .env de propósito: a revisão não tem como chegar no banco de produção.
pnpm install --frozen-lockfile --silent || falhou "a instalação das dependências falhou"
# Tipos que o Next gera (PageProps…): sem eles o tsc falha em páginas que a revisão nem tocou.
pnpm -s next typegen >/dev/null || falhou "não consegui gerar os tipos do Next"
# A branch da rodada já sai daqui (03/12, 09:30: o git checkout -b do Claude Code pediu aprovação e a correção ficou sem commit).
git checkout -q -B "$BRANCH" || falhou "não consegui criar a branch $BRANCH"

# A suíte de testes leva minutos: roda em primeiro plano, com prazo folgado. Sem isto o Claude Code a deixava em
# segundo plano, terminava a vez esperando e saía sem escrever o resultado (25/11). Quem limita o total é a trava de 45 min.
export BASH_DEFAULT_TIMEOUT_MS=1200000 BASH_MAX_TIMEOUT_MS=1200000 CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS=0
claude -p "$PROMPT_TEXTO" \
  --permission-mode acceptEdits \
  --allowedTools "Read" "Edit" "Write" "Grep" "Glob" \
    "Bash(pnpm vitest:*)" "Bash(pnpm tsc:*)" "Bash(pnpm eslint:*)" \
    "Bash(git status:*)" "Bash(git diff:*)" "Bash(git log:*)" "Bash(git show:*)" "Bash(git add:*)" "Bash(git commit:*)" \
    "Bash(git checkout -b revisao/*)" "Bash(git switch -c revisao/*)" \
    "Bash(gh pr view:*)" "Bash(gh pr list:*)" "Bash(gh pr diff:*)" "Bash(sqlite3 -readonly:*)" "Bash(grep:*)" "Bash(tail:*)" "Bash(head:*)" "Bash(ls:*)" \
  --disallowedTools "Bash(gh pr merge:*)" "Bash(gh pr create:*)" "Bash(gh api:*)" "Bash(git push:*)" \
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
# Correção pronta: quem manda a branch e abre o PR é o script (02/12: o Claude Code não tinha permissão de push e o
# PR nunca saiu). Só a branch desta rodada, e só se ela tem commits além da develop.
if grep -q '"status" *: *"pronto"' "$REVISAO_DIR/saida.json"; then
  NA_BRANCH="$(git rev-parse --abbrev-ref HEAD)"
  NOVOS="$(git rev-list --count origin/develop..HEAD 2>/dev/null || echo 0)"
  [[ "$NA_BRANCH" == "$BRANCH" ]] || falhou "a correção não ficou na branch $BRANCH"
  (( NOVOS > 0 )) || falhou "a correção não tem commit"
  git status --porcelain | grep -q . && falhou "sobrou mudança sem commit na correção"
  python3 -c 'import json,sys; r=json.load(open(sys.argv[1])); print((r.get("titulo") or "Auto-revisão do robô")[:120]); open(sys.argv[2],"w").write(r.get("corpo") or "\n".join("- "+p.get("vi","")+": "+p.get("corrigi","") for p in r.get("problemas") or []))' "$REVISAO_DIR/saida.json" "$REVISAO_DIR/pr-corpo.md" > "$REVISAO_DIR/pr-titulo.txt" || falhou "o resultado da correção veio ilegível"
  # Um commit só, com o título do PR: as mensagens dos commits do meio (e fixups) não vão para o histórico público
  # (03/12: a rodada das 08:30 parou porque duas mensagens tinham uma frase real do grupo de organização).
  git reset -q --soft origin/develop && git commit -q -m "$(cat "$REVISAO_DIR/pr-titulo.txt")" -m "$(cat "$REVISAO_DIR/pr-corpo.md")" || falhou "não consegui juntar os commits da correção"
  git push -q -u origin "$BRANCH" || falhou "não consegui mandar a branch $BRANCH para o GitHub"
  URL="$(gh pr create --base develop --head "$BRANCH" --title "$(cat "$REVISAO_DIR/pr-titulo.txt")" --body-file "$REVISAO_DIR/pr-corpo.md")" || falhou "a branch $BRANCH foi, mas o PR não abriu"
  NUM="${URL##*/}"
  python3 -c 'import json,sys; p=sys.argv[1]; r=json.load(open(p)); r.update(status="pr", pr=int(sys.argv[2]), url=sys.argv[3]); [r.pop(k, None) for k in ("titulo","corpo")]; json.dump(r, open(p,"w"), ensure_ascii=False)' "$REVISAO_DIR/saida.json" "$NUM" "$URL" || falhou "o PR $URL abriu, mas não consegui registrar"
  # As sugestões que entraram neste PR saem da fila.
  for NOME in $(python3 -c 'import json,sys; print(" ".join(json.load(open(sys.argv[1])).get("sugestoes_feitas") or []))' "$REVISAO_DIR/saida.json"); do
    [[ "$NOME" == sugestao:* ]] && (( NO_CELULAR )) && ponte apagar "$NOME"
  done
fi
RESULTADO="$(cat "$REVISAO_DIR/saida.json")"
entregar "$REVISAO_DIR/saida.json"
if ! grep -q '"status" *: *"falhou"' <<< "$RESULTADO"; then
  [[ -n "${AGORA:-}" ]] && echo "$AGORA" > "$REVISAO_DIR/ultima.txt"
  echo "$CONTAGEM" > "$REVISAO_DIR/vistas.txt"
  # Para o resumo do dia: quantas coisas achou e em que PR.
  python3 -c 'import json,sys; r=json.loads(sys.argv[1]); print(sys.argv[2], len(r.get("problemas") or []), r.get("pr") or 0)' "$RESULTADO" "$HOJE" >> "$REVISAO_DIR/rodadas.txt" 2>/dev/null
fi
echo "$(date '+%F %R') revisão terminou: $RESULTADO"
rmdir "$REVISAO_DIR/rodando" 2>/dev/null
