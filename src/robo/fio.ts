// O fio da conversa no privado do organizador, fora da mensalidade: o robô perguntou algo ("você quis dizer
// Caio?", "qual a nota?", "cancelo mesmo?") e a resposta curta segue dali, em vez de virar outro assunto.
// Só vale para a mensagem seguinte e por 15 minutos.
import { normalizarNome } from '@/domain/nome';
import type { AcaoNaLista } from './comandos';

export type AcaoNaPelada = 'cancelar' | 'voltar' | 'fechar_lista' | 'reabrir_lista';

export type Espera =
  | { tipo: 'pelada'; acao: AcaoNaPelada }
  | { tipo: 'nota'; nome: string; nota: number }
  | { tipo: 'nota_certa'; nome: string }
  | { tipo: 'renomear'; de: string; para: string }
  | { tipo: 'lista'; acao: AcaoNaLista; nome: string }
  | { tipo: 'por_na_lista'; nomes: string[] }
  | { tipo: 'notas_do_cadastro'; nomes: string[] }
  | { tipo: 'sortear'; incluirPendentes: boolean }
  | { tipo: 'recado'; para: string; partes: string[] }
  | { tipo: 'cobrar_diarias'; partes: string[]; data?: string }
  /** Uma ideia nova para a próxima revisão, como o robô entendeu. */
  | { tipo: 'sugestao'; texto: string }
  | { tipo: 'importar' };

export const VALIDADE_DO_FIO_MS = 15 * 60_000;

/** "cancela a pelada", "a pelada voltou", "fecha a lista", "reabre a lista". Pergunta ou negação: `null`. */
export function lerAcaoNaPelada(texto: string): AcaoNaPelada | null {
  if (texto.includes('?')) return null;
  const t = normalizarNome(texto).replace(/[.!,]+/gu, ' ').replace(/\s+/gu, ' ').trim();
  if (/(?:^| )nao(?: |$)/u.test(t) && !/^nao (?:vai ter|tem|vai rolar) (?:mais )?(?:a )?pelada/u.test(t)) return null;
  const fim = '(?: (?:de|dessa|desta|essa) (?:quarta|semana))?(?: (?:por favor|pfv|ai|vei|mano))*$';
  if (new RegExp(`^(?:pode )?(?:cancela|cancele|cancelar) a pelada${fim}`, 'u').test(t) || new RegExp(`^nao (?:vai ter|tem|vai rolar) (?:mais )?(?:a )?pelada${fim}`, 'u').test(t)) return 'cancelar';
  if (new RegExp(`^(?:pode )?(?:descancela|descancelar|volta|voltar|reativa|reabre|reabrir) (?:com )?a pelada${fim}`, 'u').test(t) || new RegExp(`^(?:a pelada (?:voltou|vai ter sim|ta de pe)|vai ter (?:a )?pelada(?: sim)?)${fim}`, 'u').test(t)) return 'voltar';
  if (new RegExp(`^(?:pode )?(?:fecha|feche|fechar) a lista${fim}`, 'u').test(t)) return 'fechar_lista';
  if (new RegExp(`^(?:pode )?(?:reabre|reabra|reabrir|abre|abrir) a lista${fim}`, 'u').test(t)) return 'reabrir_lista';
  return null;
}

/** O nome que o robô sugeriu no "Você quis dizer Fulano?". */
export const nomeSugerido = (texto: string): string | null => /quis dizer ([^?\n]+)\?/u.exec(texto)?.[1]?.trim() ?? null;

/** As notas que faltavam: "2,5" (uma pessoa só) ou "Caio 2,5, João 3". `null`: não são notas. */
export function lerNotasQueFaltavam(texto: string, nomes: string[]): { nome: string; nota: number }[] | null {
  const numeros = [...texto.matchAll(/(\d(?:[.,]\d)?)/gu)].map((m) => Number(m[1].replace(',', '.')));
  if (!numeros.length || numeros.length !== nomes.length || numeros.some((n) => n < 0 || n > 5)) return null;
  // Na ordem em que o robô pediu, a não ser que a pessoa tenha dito os nomes em outra ordem.
  const t = normalizarNome(texto);
  const ditos = nomes.map((n) => ({ nome: n, onde: t.indexOf(normalizarNome(n).split(' ')[0]) }));
  if (nomes.length === 1 || ditos.every((d) => d.onde < 0)) return nomes.map((nome, i) => ({ nome, nota: numeros[i] }));
  if (ditos.some((d) => d.onde < 0)) return null;
  return ditos.sort((a, b) => a.onde - b.onde).map((d, i) => ({ nome: d.nome, nota: numeros[i] }));
}
