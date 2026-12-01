// O jeito do Bald: as frases que se repetem muito têm mais de uma versão, e ele alterna entre elas.
// Também decide o que vira mensagem separada: conversa sai em mensagens curtas; lista, times e ranking
// saem inteiros, numa mensagem só.

const vez = new Map<string, number>();
let alterna = true;

/** Nos testes: sempre a primeira versão (ou `true` para voltar a alternar). */
export function alternarFrases(sim: boolean): void {
  alterna = sim;
  vez.clear();
}

/** Uma das versões da frase: começa numa qualquer e depois segue a ordem, sem repetir a anterior. */
export function variar(chave: string, versoes: readonly string[]): string {
  if (!alterna) return versoes[0];
  const n = (vez.get(chave) ?? Math.floor(Math.random() * versoes.length)) % versoes.length;
  vez.set(chave, n + 1);
  return versoes[n];
}

/**
 * O texto em mensagens, uma por parágrafo, quando é conversa (nenhum parágrafo com quebra de linha dentro).
 * Com lista ou times no meio, fica numa mensagem só. `fecho`: o fim fixo que sempre sai separado.
 */
export function emMensagensCurtas(texto: string, fecho?: string): string[] {
  if (fecho) {
    const i = texto.indexOf(`\n\n${fecho}`);
    if (i > 0) return [texto.slice(0, i), ...texto.slice(i + 2).split(/\n\s*\n/)];
  }
  const ps = texto.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
  return ps.length > 1 && ps.every((p) => !p.includes('\n')) ? ps : [texto];
}
