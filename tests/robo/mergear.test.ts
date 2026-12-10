// O script que junta o PR da revisão (scripts/revisao/mergear.sh), rodado com gh, git e pnpm de mentira.
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const SCRIPT = resolve(__dirname, '../../scripts/revisao/mergear.sh');
const temZsh = spawnSync('zsh', ['-c', 'true']).status === 0;
const RELEASE = 'https://github.com/x/y/pull/99';

const executavel = (arquivo: string, conteudo: string) => {
  writeFileSync(arquivo, conteudo);
  chmodSync(arquivo, 0o755);
};

// gh de mentira: os testes do PR da revisão já estão verdes; os do PR para a main só ficam verdes na 2ª
// consulta, e o merge na main é recusado enquanto eles não terminam (como o GitHub fez em 02/12).
const GH = `#!/bin/sh
echo "gh $*" >> "$FAKE/log"
case "$1 $2" in
  "pr checkout") exit 0 ;;
  "pr list") cat "$FAKE/release_aberto" 2>/dev/null; exit 0 ;;
  "pr create") echo "${RELEASE}"; exit 0 ;;
  "pr view")
    case "$*" in *"--json state"*) cat "$FAKE/estado_$3" 2>/dev/null || echo OPEN; exit 0 ;; esac
    if [ "$3" = "${RELEASE}" ]; then
      if [ -f "$FAKE/cabeca_nova" ] && ! echo "$*" | grep -q def456; then echo velho; exit 0; fi
      if [ -f "$FAKE/consultou_release" ]; then touch "$FAKE/release_verde"; echo verde; else touch "$FAKE/consultou_release"; echo esperando; fi
    else echo verde; fi
    exit 0 ;;
  "pr merge")
    if [ "$3" = "${RELEASE}" ]; then [ -f "$FAKE/release_verde" ] || exit 1; else echo MERGED > "$FAKE/estado_$3"; fi
    exit 0 ;;
esac
exit 0
`;

function montar(op: { jaNaDevelop?: boolean; releaseAberto?: boolean; developAnda?: boolean } = {}) {
  const raiz = mkdtempSync(join(tmpdir(), 'mergear-'));
  const home = join(raiz, 'home');
  const bin = join(raiz, 'bin');
  const fake = join(raiz, 'fake');
  for (const d of [bin, fake, join(home, 'pelada-revisao'), join(home, 'pelada', 'scripts')]) mkdirSync(d, { recursive: true });
  executavel(join(bin, 'gh'), GH);
  // Com developAnda: a 1ª leitura da develop dá abc123, as outras def456 (outro PR juntado no meio).
  executavel(
    join(bin, 'git'),
    '#!/bin/sh\nif [ "$1" = rev-parse ]; then if [ -f "$FAKE/cabeca_nova" ] && [ -f "$FAKE/leu_develop" ]; then echo def456; else touch "$FAKE/leu_develop"; echo abc123; fi; fi\nexit 0\n',
  );
  executavel(join(bin, 'pnpm'), '#!/bin/sh\nexit 0\n');
  executavel(join(bin, 'sleep'), '#!/bin/sh\nexit 0\n');
  executavel(join(home, 'pelada', 'scripts', 'robo-reiniciar.sh'), '#!/bin/sh\nexit 0\n');
  if (op.jaNaDevelop) writeFileSync(join(fake, 'estado_70'), 'MERGED\n');
  if (op.releaseAberto) writeFileSync(join(fake, 'release_aberto'), `${RELEASE}\n`);
  if (op.developAnda) writeFileSync(join(fake, 'cabeca_nova'), '');
  const r = spawnSync('zsh', [SCRIPT, '70'], { env: { NODE_ENV: 'test', HOME: home, MERGEAR_PATH: bin, FAKE: fake }, encoding: 'utf8' });
  const saida = join(home, 'Library/Logs/PeladaRobo/revisao/merge.json');
  return {
    merge: existsSync(saida) ? JSON.parse(readFileSync(saida, 'utf8')) : null,
    chamadas: existsSync(join(fake, 'log')) ? readFileSync(join(fake, 'log'), 'utf8').trim().split('\n') : [],
    stdout: r.stdout + r.stderr,
  };
}

describe.skipIf(!temZsh)('mergear.sh', () => {
  it('espera os testes do PR para a main antes de juntar nela', () => {
    const { merge, chamadas, stdout } = montar();
    expect(merge, stdout).toMatchObject({ status: 'ok', pr: 70 });
    const mergeMain = chamadas.findIndex((c) => c.startsWith(`gh pr merge ${RELEASE}`));
    expect(mergeMain).toBeGreaterThan(-1);
    expect(chamadas.slice(0, mergeMain).filter((c) => c.startsWith(`gh pr view ${RELEASE}`))).toHaveLength(2);
  });

  it('a develop andou enquanto esperava: espera os testes da cabeça nova e junta (10/12)', () => {
    const { merge, chamadas, stdout } = montar({ jaNaDevelop: true, releaseAberto: true, developAnda: true });
    expect(merge, stdout).toMatchObject({ status: 'ok', pr: 70 });
    expect(chamadas.some((c) => c.startsWith(`gh pr merge ${RELEASE}`) && c.includes('def456'))).toBe(true);
  });

  it('no "pode mergear" de novo, com o PR já na develop, só leva para a main', () => {
    const { merge, chamadas, stdout } = montar({ jaNaDevelop: true, releaseAberto: true });
    expect(merge, stdout).toMatchObject({ status: 'ok', pr: 70 });
    expect(chamadas.some((c) => c.startsWith('gh pr checkout'))).toBe(false);
    expect(chamadas.some((c) => c.startsWith('gh pr create'))).toBe(false);
    expect(chamadas.some((c) => c.startsWith(`gh pr merge ${RELEASE}`))).toBe(true);
  });
});
