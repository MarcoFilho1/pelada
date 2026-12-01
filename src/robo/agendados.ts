// O que um organizador pediu para depois ("lembra o pessoal amanhã às 10"). Fica no banco (um recado só
// com a lista), então reiniciar ou trocar de aparelho não perde nada.
import type { DB } from '@/db/client';
import { normalizarNome } from '@/domain/nome';
import { dataDe, diaMes } from '@/domain/tempo';
import { gravarRecado, lerRecado } from '@/server/ponte-do-robo';
import { lerData } from './mensalistas-comandos';

export type Agendado = { id: number; em: string; oque: 'lembrar' | 'divulgar' | 'aviso'; partes?: string[]; quem: number };

const NOME = 'agendados';
export const MAX_AGENDADOS = 10;
/** Fora disto o robô não começa conversa no grupo. */
const ABRE = 9;
const FECHA = 21;
const HORA_MS = 3_600_000;

const emRecife = (data: string, minutos: number) => new Date(Date.parse(`${data}T03:00:00Z`) + minutos * 60_000);
const maisUmDia = (data: string) => new Date(Date.parse(`${data}T12:00:00Z`) + 24 * HORA_MS).toISOString().slice(0, 10);

/**
 * "amanhã", "amanhã às 10", "sexta de tarde", "dia 2 9h30", "daqui a 2 horas", "às 18". Sem hora: 10h.
 * `null`: não entendi; `'silencio'`: hora em que o robô não começa conversa; `'passou'`: já passou.
 */
export function lerQuando(texto: string, now: Date): Date | 'silencio' | 'passou' | null {
  const t = normalizarNome(texto).replace(/[.!?]+$/u, '').replace(/,/gu, ' ').replace(/\s+/gu, ' ').trim();
  const daqui = /^daqui (?:a |h[aá] )?(?:uns? |umas? )?(\d{1,3}|uma|meia) ?(h|hora|horas|min|minuto|minutos)$/u.exec(t);
  let quando: Date;
  if (daqui) {
    const n = daqui[1] === 'uma' ? 1 : daqui[1] === 'meia' ? 0.5 : Number(daqui[1]);
    quando = new Date(now.getTime() + n * (daqui[2].startsWith('h') ? HORA_MS : 60_000));
  } else {
    const h = /(?:^| )(?:(?:as|a partir das|la pelas|umas) )?(\d{1,2})(?:(?::| ?h ?)(\d{2})?| ?horas?)(?: |$)/u.exec(t) ?? /(?:^| )(?:as|la pelas|umas) (\d{1,2})()(?: |$)/u.exec(t);
    const periodo = /meio ?dia/u.test(t) ? 12 * 60 : /manha/u.test(t.replace(/amanha/gu, '')) || /de manha|pela manha|manhazinha/u.test(t) ? 10 * 60 : /tarde/u.test(t) ? 15 * 60 : /noite/u.test(t) ? 19 * 60 : null;
    let minutos = h ? Number(h[1]) * 60 + Number(h[2] || 0) : periodo;
    // "às 6 da tarde", "8 da noite".
    if (h && minutos! < 12 * 60 && /tarde|noite/u.test(t)) minutos! += 12 * 60;
    if (h && (Number(h[1]) > 23 || Number(h[2] || 0) > 59)) return null;
    const dia = t
      .replace(h?.[0] ?? '\u0000', ' ')
      .replace(/(?:^| )(?:de|da|pela|a|na|ao) (?=manha|tarde|noite|meio)/gu, ' ')
      .replace(/(?:^| )(?:manha|tarde|noite|meio ?dia|cedo|manhazinha)(?= |$)/gu, ' ')
      .replace(/^(?: ?(?:na|no|pra|para|em|la|so|de|a|la pra))+ /u, '')
      .replace(/\s+/gu, ' ')
      .trim();
    const data = dia === '' ? dataDe(now) : lerData(dia, now);
    if (!data || (dia === '' && minutos === null)) return null;
    minutos ??= 10 * 60;
    quando = emRecife(data, minutos);
    // Só a hora, e ela já passou: é a de amanhã.
    if (dia === '' && quando <= now) quando = emRecife(maisUmDia(data), minutos);
  }
  if (quando <= now) return 'passou';
  const hora = new Date(quando.getTime() - 3 * HORA_MS).getUTCHours();
  return hora < ABRE || hora >= FECHA ? 'silencio' : quando;
}

/** "amanhã às 10h", "hoje às 15h30", "02/12 às 10h". */
export function quandoEmTexto(d: Date, now: Date): string {
  const r = new Date(d.getTime() - 3 * HORA_MS);
  const hora = `${r.getUTCHours()}h${r.getUTCMinutes() ? String(r.getUTCMinutes()).padStart(2, '0') : ''}`;
  const data = dataDe(d);
  const dia = data === dataDe(now) ? 'hoje' : data === maisUmDia(dataDe(now)) ? 'amanhã' : diaMes(data);
  return `${dia} às ${hora}`;
}

export async function lerAgendados(db: DB): Promise<Agendado[]> {
  const texto = await lerRecado(db, NOME);
  if (!texto) return [];
  try {
    const l = JSON.parse(texto) as Agendado[];
    return Array.isArray(l) ? l.filter((a) => typeof a?.em === 'string' && typeof a?.oque === 'string').sort((a, b) => a.em.localeCompare(b.em)) : [];
  } catch {
    return [];
  }
}

const gravar = (db: DB, l: Agendado[], now: Date) => gravarRecado(db, NOME, JSON.stringify(l), now);

export async function agendar(db: DB, a: Omit<Agendado, 'id'>, now: Date): Promise<void> {
  const l = await lerAgendados(db);
  await gravar(db, [...l, { ...a, id: Math.max(0, ...l.map((x) => x.id)) + 1 }].slice(-MAX_AGENDADOS), now);
}

export async function tirarAgendados(db: DB, ids: number[], now: Date): Promise<void> {
  await gravar(db, (await lerAgendados(db)).filter((a) => !ids.includes(a.id)), now);
}
