#!/bin/zsh
# Junta o PR da auto-revisão depois do "pode mergear" do dono e reinicia o robô.
# O robô solta este script desligado dele (sobrevive ao reinício). Sempre termina escrevendo
# ~/Library/Logs/PeladaRobo/revisao/merge.json (ok ou falhou); o robô novo lê e avisa o dono.
# Uso: scripts/revisao/mergear.sh <número do PR>
set -u
PR="${1:?número do PR}"
CAIXA="$HOME/Library/Logs/PeladaRobo/revisao"
CLONE="$HOME/pelada-revisao"
SERVICO="$HOME/pelada"
# MERGEAR_PATH: só nos testes (gh, git e pnpm de mentira na frente).
export PATH="${MERGEAR_PATH:+$MERGEAR_PATH:}/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
mkdir -p "$CAIXA"
# Com o robô num celular (arquivo "robo-no-celular"): o fim do merge vai também para o banco, que é
# onde o robô lê, e o robô do Mac não é reiniciado (a correção chega ao celular pela atualização).
NO_CELULAR=0
[[ -f "$HOME/Library/Application Support/PeladaRobo/robo-no-celular" ]] && NO_CELULAR=1
PONTE="$(cd "$(dirname "$0")/../.." && pwd)/scripts/revisao/ponte.mjs"

fim() { # fim <ok|falhou> [motivo]
  local motivo="${2:-}"
  printf '{"quando":"%s","status":"%s","pr":%s%s}\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$1" "$PR" \
    "${motivo:+,\"motivo\":\"$motivo\"}" > "$CAIXA/merge.json.tmp" && mv "$CAIXA/merge.json.tmp" "$CAIXA/merge.json"
  if (( NO_CELULAR )); then
    (cd "$(dirname "$PONTE")/../.." && node "$PONTE" por merge < "$CAIXA/merge.json") || echo "$(date '+%F %R') não consegui deixar o fim do merge no banco"
  fi
  echo "$(date '+%F %R') merge do PR #$PR: $1 ${motivo}"
}

# Os testes (suíte inteira, tipos, lint) são os do GitHub, sobre exatamente o commit dado: aqui, com o Mac ocupado, eles
# estouravam o tempo sem ter nada errado (30/11). Escreve verde, vermelho ou outra coisa (esperou <vezes> × 20 s).
# Com <para_se_velho> = 1, para logo se o PR já aponta para outro commit ("velho").
esperar_testes() { # esperar_testes <PR ou URL> <commit> <vezes> [para_se_velho]
  local s="" i
  for (( i = 1; i <= $3; i++ )); do
    s="$(gh pr view "$1" --json headRefOid,statusCheckRollup --jq 'if .headRefOid != "'"$2"'" then "velho" elif (.statusCheckRollup | length) == 0 then "esperando" elif any(.statusCheckRollup[]; .status != "COMPLETED") then "esperando" elif all(.statusCheckRollup[]; .conclusion == "SUCCESS" or .conclusion == "SKIPPED" or .conclusion == "NEUTRAL") then "verde" else "vermelho" end' 2>/dev/null)"
    [[ "$s" == verde || "$s" == vermelho ]] && break
    [[ "$s" == velho && "${4:-0}" == 1 ]] && break
    sleep 20
  done
  print -r -- "$s"
}

echo "$(date '+%F %R') juntando o PR #$PR"
cd "$CLONE" || { fim falhou "o clone da revisão não existe"; exit 1; }
git fetch -q origin || { fim falhou "sem acesso ao GitHub"; exit 1; }
# Um "pode mergear" de novo depois de falhar na main: o PR já está na develop, falta só levar para a main.
if [[ "$(gh pr view "$PR" --json state --jq .state 2>/dev/null)" != MERGED ]]; then
  gh pr checkout "$PR" -f >/dev/null 2>&1 || { fim falhou "não consegui abrir o PR"; exit 1; }
  # A develop pode ter andado desde que a revisão abriu o PR: junta antes, para testar o que vai entrar de verdade.
  git merge -q --no-edit origin/develop >/dev/null 2>&1 || { git merge --abort 2>/dev/null; fim falhou "essa correção bateu com mudanças que entraram depois, precisa ser refeita"; exit 1; }
  git push -q origin HEAD >/dev/null 2>&1 || { fim falhou "não consegui mandar a correção atualizada para o GitHub"; exit 1; }
  ALVO="$(git rev-parse HEAD)"
  # Até 25 minutos; sem resposta verde, não junta.
  SITUACAO="$(esperar_testes "$PR" "$ALVO" 75)"
  [[ "$SITUACAO" == vermelho ]] && { fim falhou "os testes falharam"; exit 1; }
  [[ "$SITUACAO" == verde ]] || { fim falhou "os testes demoraram demais para responder"; exit 1; }
  gh pr merge "$PR" --merge --delete-branch --match-head-commit "$ALVO" || { fim falhou "o GitHub recusou o merge na develop"; exit 1; }
fi
git fetch -q origin
URL=$(gh pr list --base main --head develop --state open --json url --jq '.[0].url // empty' 2>/dev/null)
[[ -n "$URL" ]] || URL=$(gh pr create --base main --head develop --title "release: auto-revisão (#$PR)" --body "Leva o #$PR para a main." 2>/dev/null)
[[ -n "$URL" ]] || { fim falhou "não consegui abrir o PR para a main (a develop já tem o #$PR)"; exit 1; }
# O PR para a main roda os testes do GitHub de novo: juntar antes de terminarem, o GitHub recusa (02/12).
# Até 15 minutos (cada rodada leva uns 8), para o todo caber nos 45 minutos que o robô espera.
# A develop pode andar no meio (outro PR juntado): o PR para a main passa a apontar para a cabeça nova,
# e esperar o commit velho estourava o tempo sem nada errado (10/12, PR #200). Aí espera a cabeça nova.
LIMITE=$(( $(date +%s) + 900 ))
SITUACAO="velho"
while [[ "$SITUACAO" == velho ]] && (( $(date +%s) < LIMITE )); do
  git fetch -q origin
  DEVELOP="$(git rev-parse origin/develop)"
  SITUACAO="$(esperar_testes "$URL" "$DEVELOP" $(( (LIMITE - $(date +%s)) / 20 + 1 )) 1)"
  [[ "$SITUACAO" == velho ]] && sleep 20
done
[[ "$SITUACAO" == vermelho ]] && { fim falhou "os testes do PR para a main falharam (a develop já tem o #$PR)"; exit 1; }
[[ "$SITUACAO" == verde ]] || { fim falhou "os testes do PR para a main demoraram demais (a develop já tem o #$PR)"; exit 1; }
gh pr merge "$URL" --merge --match-head-commit "$DEVELOP" || { fim falhou "o GitHub recusou o merge na main (a develop já tem o #$PR)"; exit 1; }
git fetch -q origin
git diff --quiet origin/develop origin/main || { fim falhou "a main ficou diferente da develop"; exit 1; }

cd "$SERVICO" || { fim falhou "a pasta do robô não existe"; exit 1; }
git pull -q --ff-only || { fim falhou "não consegui atualizar a pasta do robô (o PR já está na main)"; exit 1; }
pnpm install --frozen-lockfile --silent || { fim falhou "a instalação das dependências falhou (o PR já está na main; o robô segue na versão anterior)"; exit 1; }
if (( NO_CELULAR )); then
  # O robô não roda neste Mac: nada a reiniciar. A main mudou; o serviço que publica cuida do resto.
  fim ok
  exit 0
fi
# O reinício compila antes de parar o robô velho: compilação quebrada não derruba nada.
scripts/robo-reiniciar.sh || { fim falhou "o reinício falhou (o PR já está na main); confira o robô"; exit 1; }
# Só depois do reinício: quem lê e avisa é o robô novo.
fim ok
