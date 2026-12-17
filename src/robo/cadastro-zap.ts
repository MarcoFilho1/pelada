// "cadastrar Caio - 2,5 João - 3" pelo WhatsApp: lê nomes e notas do texto e monta a resposta.
// Só os organizadores podem (quem confere é o `responder`); a gravação é `cadastrarJogadores` do site.
import type { ResultadoDoCadastro } from '@/server/jogadores';
import { juntarNomes } from './foto';

/** `nota` como foi escrita (ainda sem validar); `null` = veio sem nota (o robô pede a nota antes de cadastrar). */
export type PessoaPedida = { nome: string; nota: number | null };

export const MAX_CADASTROS_POR_MENSAGEM = 10;
export const TEXTO_COMO_CADASTRAR = 'Manda assim: *cadastrar Caio - 2,5, João - 3*';
export const TEXTO_SO_ADMIN_CADASTRO = 'Cadastro é só com os organizadores';
export const TEXTO_MAX_CADASTROS = `Cadastro até ${MAX_CADASTROS_POR_MENSAGEM} por vez, manda o resto em outra`;

// Número com ponto ou vírgula decimal colada ("2.5", "2,5"); "2, 5" são dois números.
const NUMERO = /(\d+(?:[.,]\d+)?)(?!\d)/gu;
const PALAVRAS_MINUSCULAS = new Set(['da', 'das', 'de', 'do', 'dos', 'e']);
// "Lumo e Felipe, ambos 3": "ambos" fala da nota de todos, não é nome de jogador.
const TODOS_ELES = /(?:^|\s+)(?:ambos|ambas|todos|todas|(?:os|as)\s+(?:dois|duas|tr[eê]s))(?:\s+com)?$/iu;

// "esses jogadores:\nCaio - 3", "as seguintes pessoas: Caio - 3": o cabeçalho apresenta a lista, não é jogador.
const CABECALHO =
  /^\s*(?:(?:(?:os|as|o|a|mais|esses|essas|estes|estas|novos|novas|seguintes)\s+)*(?:jogadores|pessoas|pessoal|galera|nomes)(?:\s+(?:novos?|novas?|seguintes|abaixo|aqui|a[ií]))*|(?:mais\s+)?(?:esses|essas|estes|estas)(?:\s+(?:aqui|a[ií]))?)\s*(?::|[-–—]?\s*\n)\s*/iu;

/** Tira o que sobra entre um nome e a nota: "- ", ": ", "nota", "com nota", "como nota", "com", "ambos", "(" e, no começo, ")", vírgula ou "e". */
function limparTrecho(trecho: string): string {
  let s = trecho.replace(/^[\s,;:)\]\-–—/]+/u, '').replace(/^e\s+/iu, '');
  for (let antes = ''; antes !== s; ) {
    antes = s;
    s = s
      .replace(/[\s,;(\[\-–—:=]+$/u, '')
      // "Caio como nota 2" / "com a nota" / "Caio com 2,5": a ligação até a nota não é nome (09/12).
      .replace(/\s+(?:como?(?:\s+a)?\s+)?nota$/iu, '')
      .replace(/^(?:como?(?:\s+a)?\s+)?nota$/iu, '')
      .replace(/\s+como?$/iu, '')
      .replace(TODOS_ELES, '');
  }
  return s.trim();
}

/** Vários nomes no mesmo trecho ("Caio, Pedro e João") dividem a mesma nota. */
function separar(trecho: string): string[] {
  return limparTrecho(trecho)
    .split(/\s*[,;/]\s*|\s+e\s+/iu)
    .map(limparTrecho)
    .filter(Boolean);
}

/** Nome todo em minúsculas ganha iniciais maiúsculas ("joão da silva" → "João da Silva"); o resto fica como veio. */
export function arrumarNome(nome: string): string {
  const limpo = nome.trim().replace(/\s+/g, ' ');
  if (limpo !== limpo.toLocaleLowerCase('pt-BR')) return limpo;
  return limpo
    .split(' ')
    .map((p, i) => (i > 0 && PALAVRAS_MINUSCULAS.has(p) ? p : p.charAt(0).toLocaleUpperCase('pt-BR') + p.slice(1)))
    .join(' ');
}

/**
 * Texto depois de "cadastrar" → pessoas. Cada número é a nota dos nomes escritos antes dele (desde o
 * número anterior); nomes depois do último número ficam sem nota. Separadores: vírgula, ";", "/", " e "
 * e quebra de linha. "Caio Pedro" sem vírgula é um nome só (nomes compostos existem).
 */
export function lerCadastro(texto: string): PessoaPedida[] {
  const s = texto.replace(CABECALHO, '').replace(/\r?\n/g, ', ');
  const pessoas: PessoaPedida[] = [];
  let desde = 0;
  for (const m of s.matchAll(NUMERO)) {
    const nota = Number(m[1].replace(',', '.'));
    for (const nome of separar(s.slice(desde, m.index))) pessoas.push({ nome: arrumarNome(nome), nota });
    desde = m.index + m[0].length;
  }
  for (const nome of separar(s.slice(desde))) pessoas.push({ nome: arrumarNome(nome), nota: null });
  return pessoas;
}

/** Quem veio sem nota não é cadastrado: o robô pede a nota de cada um. */
export function pedirNotas(nomes: string[]): string {
  const exemplo = nomes
    .slice(0, 2)
    .map((n, i) => `${n} - ${i === 0 ? '2,5' : '3'}`)
    .join(', ');
  return `Faltou a nota de ${juntarNomes(nomes)}, manda de novo assim: *cadastrar ${exemplo}*`;
}

const notaZap = (n: number) => n.toFixed(1).replace('.', ',');

/** Uma linha por situação, só as que aconteceram; `mudou` quando alguém foi cadastrado. */
export function respostaCadastro(r: ResultadoDoCadastro): { texto: string; mudou: boolean } {
  const linhas: string[] = [];
  if (r.criados.length) {
    linhas.push(`Cadastrei ${juntarNomes(r.criados.map((c) => `${c.nome} com ${notaZap(c.nota)}`))}`);
  }
  if (r.jaExistiam.length) linhas.push(`${juntarNomes(r.jaExistiam)} já ${r.jaExistiam.length === 1 ? 'tava cadastrado' : 'tavam cadastrados'}`);
  if (r.notaInvalida.length) linhas.push(`A nota vai de 0 a 6, de meio em meio. Qual a de ${juntarNomes(r.notaInvalida.map((n) => n.nome))}?`);
  if (r.nomeComprido.length) linhas.push(`${r.nomeComprido.length === 1 ? 'Um nome ficou de fora porque tá grande' : `${r.nomeComprido.length} nomes ficaram de fora porque tão grandes`} demais, manda mais curto`);
  return { texto: linhas.join('\n') || TEXTO_COMO_CADASTRAR, mudou: r.criados.length > 0 };
}
