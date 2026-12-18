// O Pix dos diaristas depois da pelada: o lembrete no grupo, quem já mandou comprovante e o aviso
// para o dono da pelada no privado (agrupado: um comprovante espera uns minutos pelos próximos).
// Tudo puro: quem lê o comprovante (IA) e quem envia ficam no `principal`.
import { normalizarNome } from '@/domain/nome';
import { dataDe, diaMes } from '@/domain/tempo';

export type Diarista = { jogadorId: number; nome: string };

export type Pagamento = {
  /** `null`: comprovante que o robô não conseguiu ligar a um diarista. */
  jogadorId: number | null;
  /** O diarista ou, sem dono, como a pessoa aparece no WhatsApp. */
  nome: string;
  quando: string;
  mensagemId: string;
  /** Nome de quem pagou, lido no comprovante. */
  pagador?: string | null;
  valor?: number | null;
  /** Sem dono e já contado ao dono: não volta nos próximos avisos (03/12: voltava em todos). */
  avisado?: boolean;
};

export type Cobranca = {
  /** A noite da pelada ('YYYY-MM-DD'). */
  data: string;
  /** Até quando um comprovante no grupo conta (ISO). */
  ate: string;
  diaristas: Diarista[];
  pagos: Pagamento[];
  /** Quando mandar o próximo aviso ao dono (ISO); `null`: nada novo para avisar. */
  avisarDonoEm: string | null;
  /** Imagens já olhadas pela IA no dia `analisadasEm` (há um teto por dia). */
  analisadas: number;
  /** O dia ('YYYY-MM-DD', Recife) a que `analisadas` se refere. Sem ele: o dia da pelada. */
  analisadasEm?: string;
  /** O dia ('YYYY-MM-DD', Recife) do último lembrete diário a quem falta pagar. */
  lembradoEm?: string | null;
  /** A hora (ISO) do último lembrete a quem falta pagar: o próximo sai 3 horas depois. */
  lembradoAs?: string | null;
  /** Um organizador pediu para parar os lembretes diários (os comprovantes continuam valendo). */
  semLembrete?: boolean;
};

export type Pix = { valor: string; chave: string };

/** Espera depois de um comprovante, juntando os que chegarem, antes de avisar o dono. */
export const ESPERA_AVISO_DONO_MS = 3 * 60_000;
/** Teto de imagens que a IA olha por dia (custo). */
export const MAX_ANALISES = 40;
/** Por quantos dias depois da pelada a cobrança fica aberta (até a véspera da pelada seguinte). */
export const DIAS_DA_COBRANCA = 6;
/** O lembrete a quem falta pagar sai entre estas horas de Recife, de 3 em 3 horas (9h, 12h, 15h e 18h). */
export const LEMBRETE_DIARIO_DAS = 9;
export const LEMBRETE_DIARIO_ATE = 20;
export const INTERVALO_DO_LEMBRETE_MS = 3 * 60 * 60 * 1000;

// Recife é sempre UTC-03:00 (sem horário de verão), como em tempo.ts.
const OFFSET_RECIFE_MS = -3 * 60 * 60 * 1000;

/** Comprovante conta até as 23:00 (Recife) do sexto dia depois da pelada (a véspera da seguinte). */
export function prazoDaCobranca(data: string): Date {
  return new Date(Date.parse(`${data}T23:00:00Z`) - OFFSET_RECIFE_MS + DIAS_DA_COBRANCA * 24 * 60 * 60 * 1000);
}

/** O próximo 07:05 de Recife depois de `now` (o ZapGate não começa conversa entre 22:00 e 07:00). */
export function proximaManha(now: Date): Date {
  const local = new Date(now.getTime() + OFFSET_RECIFE_MS);
  const alvo = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate(), 7, 5) - OFFSET_RECIFE_MS;
  return new Date(alvo > now.getTime() ? alvo : alvo + 24 * 60 * 60 * 1000);
}

/** "Ana", "Ana e Bia", "Ana, Bia e Caio". */
function nomes(ls: string[]): string {
  return ls.length <= 1 ? (ls[0] ?? '') : `${ls.slice(0, -1).join(', ')} e ${ls[ls.length - 1]}`;
}

export function novaCobranca(data: string, diaristas: Diarista[]): Cobranca {
  return { data, ate: prazoDaCobranca(data).toISOString(), diaristas, pagos: [], avisarDonoEm: null, analisadas: 0 };
}

export function cobrancaAtiva(c: Cobranca | null | undefined, now: Date): c is Cobranca {
  // O prazo sai da data da pelada, não do `ate` gravado: uma cobrança aberta antes de o prazo
  // crescer (era só até o dia seguinte) também ganha os dias a mais.
  return !!c && now < prazoDaCobranca(c.data);
}

export function textoDoLembrete(diaristas: Diarista[], pix: Pix, ontem = false): string {
  return [
    `${nomes(diaristas.map((d) => d.nome))}, ${ontem ? 'ontem' : 'hoje'} foi diária`,
    `R$ ${pix.valor} no Pix ${pix.chave}`,
    'Manda o comprovante aqui quando pagar',
  ].join('\n\n');
}

const pedacos = (s: string) => normalizarNome(s).split(' ').filter(Boolean);

/**
 * O diarista desta mensagem. Tenta, em ordem, cada candidato (o nome do jogador pelo telefone, o
 * nome do WhatsApp, o pagador escrito no comprovante): vale o diarista cujo nome inteiro aparece
 * no candidato ("João Pedro" em "JOAO PEDRO DA SILVA"); se nenhum, o único diarista com aquele
 * primeiro nome. Dois possíveis: ninguém (melhor perguntar ao dono do que marcar errado).
 */
export function casarDiarista(c: Cobranca, candidatos: (string | null | undefined)[]): Diarista | null {
  return casarPessoa(c.diaristas, candidatos);
}

/** Como o `casarDiarista`, em qualquer lista de pessoas. */
export function casarPessoa<T extends { nome: string }>(pessoas: T[], candidatos: (string | null | undefined)[]): T | null {
  for (const cand of candidatos) {
    if (!cand?.trim()) continue;
    const ps = new Set(pedacos(cand));
    const inteiro = pessoas.filter((d) => pedacos(d.nome).every((p) => ps.has(p)));
    if (inteiro.length === 1) return inteiro[0];
    if (inteiro.length > 1) {
      // "Caio" e "Caio Lima" no comprovante "CAIO LIMA": o nome mais completo.
      const maior = Math.max(...inteiro.map((d) => pedacos(d.nome).length));
      const melhores = inteiro.filter((d) => pedacos(d.nome).length === maior);
      if (melhores.length === 1) return melhores[0];
      continue;
    }
    const primeiro = pedacos(cand)[0];
    const mesmoPrimeiro = pessoas.filter((d) => pedacos(d.nome)[0] === primeiro);
    if (mesmoPrimeiro.length === 1) return mesmoPrimeiro[0];
  }
  return null;
}

export function jaPagou(c: Cobranca, jogadorId: number): boolean {
  return c.pagos.some((p) => p.jogadorId === jogadorId);
}

/** A mesma mensagem já virou pagamento? O ZapGate pode entregar a mesma foto de novo; as marcações na mão dividem o id 'manual'. */
export function comprovanteJaGuardado(c: Cobranca, mensagemId: string): boolean {
  return mensagemId !== 'manual' && c.pagos.some((p) => p.mensagemId === mensagemId);
}

/** Guarda o comprovante e marca o aviso ao dono (o primeiro de uma leva espera os próximos). */
export function registrarPagamento(c: Cobranca, p: Pagamento, now: Date): Cobranca {
  if (comprovanteJaGuardado(c, p.mensagemId)) return c;
  return {
    ...c,
    pagos: [...c.pagos, p],
    avisarDonoEm: c.avisarDonoEm ?? new Date(now.getTime() + ESPERA_AVISO_DONO_MS).toISOString(),
  };
}

export function horaDeAvisarDono(c: Cobranca | null | undefined, now: Date): boolean {
  return !!c?.avisarDonoEm && now >= new Date(c.avisarDonoEm);
}

/** A situação para o dono: quem pagou, quem falta e comprovantes sem dono. */
/** `todos`: quando perguntam, os sem dono já avisados também aparecem. */
export function textoParaODono(c: Cobranca, op: { todos?: boolean } = {}): string {
  const pagaram = c.diaristas.filter((d) => jaPagou(c, d.jogadorId));
  const faltam = c.diaristas.filter((d) => !jaPagou(c, d.jogadorId));
  // Sem dono e ainda não contado; a mesma mensagem guardada duas vezes (antes do conserto de 03/12) conta uma.
  const semDono = c.pagos.filter((p, i) => p.jogadorId === null && (op.todos || !p.avisado) && c.pagos.findIndex((x) => x.jogadorId === null && x.mensagemId === p.mensagemId) === i);
  const dia = diaMes(c.data);
  const linhas = !faltam.length
    ? [`Do Pix de ${dia} todo mundo pagou`]
    : [
        pagaram.length ? `Do Pix de ${dia}, já ${pagaram.length === 1 ? 'pagou' : 'pagaram'} ${nomes(pagaram.map((d) => d.nome))}` : `Do Pix de ${dia} ninguém pagou ainda`,
        `Falta ${nomes(faltam.map((d) => d.nome))}`,
      ];
  if (semDono.length) {
    linhas.push(`${semDono.length === 1 ? 'Chegou um comprovante' : 'Chegaram comprovantes'} de ${nomes(semDono.map((p) => (p.pagador ? `${p.nome} (no comprovante: ${p.pagador})` : p.nome)))} e não sei quem ${semDono.length === 1 ? 'é' : 'são'}`);
  }
  return linhas.join('\n\n');
}

/** Depois do aviso ao dono: os comprovantes sem dono já foram contados e não voltam no próximo. */
export function semDonoAvisados(c: Cobranca): Cobranca {
  return { ...c, pagos: c.pagos.map((p) => (p.jogadorId === null ? { ...p, avisado: true } : p)) };
}

/** Os diaristas que ainda não pagaram. */
export function quemFalta(c: Cobranca): Diarista[] {
  return c.diaristas.filter((d) => !jaPagou(c, d.jogadorId));
}

const horaDeRecife = (now: Date) => new Date(now.getTime() + OFFSET_RECIFE_MS).getUTCHours();

/** O último lembrete. Gravado antes de `lembradoAs` existir: só o dia, conta como meio-dia desse dia
 * (a hora do lembrete único de antes). */
function ultimoLembrete(c: Cobranca): number | null {
  if (c.lembradoAs && !Number.isNaN(Date.parse(c.lembradoAs))) return Date.parse(c.lembradoAs);
  return c.lembradoEm ? Date.parse(`${c.lembradoEm}T12:00:00-03:00`) : null;
}

/**
 * Hora do lembrete a quem falta pagar? A partir do dia seguinte à pelada, entre 9h e 20h, de 3 em
 * 3 horas desde o último (se o robô estava fora do ar, sai quando voltar), enquanto faltar alguém e
 * nenhum organizador tiver mandado parar.
 */
export function horaDoLembreteDiario(c: Cobranca | null | undefined, now: Date): c is Cobranca {
  if (!cobrancaAtiva(c, now) || c.semLembrete || !quemFalta(c).length) return false;
  if (dataDe(now) <= c.data) return false;
  const hora = horaDeRecife(now);
  if (hora < LEMBRETE_DIARIO_DAS || hora >= LEMBRETE_DIARIO_ATE) return false;
  const ultimo = ultimoLembrete(c);
  return ultimo === null || now.getTime() - ultimo >= INTERVALO_DO_LEMBRETE_MS;
}

/** O lembrete diário: só o nome de quem falta. */
export function textoDoLembreteDiario(c: Cobranca, pix: Pix): string {
  const faltam = quemFalta(c);
  return [
    `Da pelada de ${diaMes(c.data)} falta ${nomes(faltam.map((d) => d.nome))} pagar`,
    `R$ ${pix.valor} no Pix ${pix.chave}, manda o comprovante aqui`,
  ].join('\n\n');
}

export function aposLembrar(c: Cobranca, now: Date): Cobranca {
  return { ...c, lembradoEm: dataDe(now), lembradoAs: now.toISOString() };
}

/** Mais gente na cobrança da noite (mensalista que jogou e não pagou o mês); abre a cobrança se não havia. `null`: já é a de outra noite. */
export function comMaisDiaristas(c: Cobranca | null | undefined, data: string, pessoas: Diarista[]): Cobranca | null {
  if (c && c.data > data) return null;
  const base = c && c.data === data ? c : novaCobranca(data, []);
  const novos = pessoas.filter((p) => !base.diaristas.some((d) => d.jogadorId === p.jogadorId));
  return { ...base, diaristas: [...base.diaristas, ...novos] };
}

/** Tira da cobrança da noite quem ainda não pagou (voltou a ser mensalista). */
export function semDiaristas(c: Cobranca | null | undefined, data: string, ids: number[]): Cobranca | null {
  if (!c || c.data !== data) return c ?? null;
  return { ...c, diaristas: c.diaristas.filter((d) => !ids.includes(d.jogadorId) || jaPagou(c, d.jogadorId)) };
}

/**
 * Um organizador tirou a diária de alguém: sai também da cobrança aberta daquela noite. Só no histórico,
 * o lembrete do grupo seguia cobrando a pessoa depois do "Pronto, X não deve mais a diária" (11/12).
 */
export function semPerdoado(c: Cobranca | null | undefined, perdoado: { jogadorId: number; datas: string[] }): Cobranca | null {
  return perdoado.datas.reduce<Cobranca | null>((acc, data) => semDiaristas(acc, data, [perdoado.jogadorId]), c ?? null);
}

/** Um organizador mandou parar os lembretes diários. */
export function semLembretes(c: Cobranca): Cobranca {
  return { ...c, semLembrete: true };
}

/** Um organizador disse que todo mundo pagou: marca quem faltava (o dono recebe a situação final). */
export function marcarTodos(c: Cobranca, now: Date): Cobranca {
  return quemFalta(c).reduce<Cobranca>(
    (acc, d) => registrarPagamento(acc, { jogadorId: d.jogadorId, nome: d.nome, quando: now.toISOString(), mensagemId: 'manual' }, now),
    c,
  );
}

/**
 * A diária da última pelada para a IA do grupo: se ainda falta alguém pagar (só quantos, sem nomes) ou se a
 * cobrança acabou. Sem ela, pediam no grupo para "tirar a cobrança" já encerrada e o robô não sabia. `null`: sem cobrança.
 */
export function resumoDaDiaria(c: Cobranca | null | undefined, now: Date): { pelada: string; situacao: string } | null {
  if (!cobrancaAtiva(c, now)) return null;
  const faltam = quemFalta(c).length;
  if (!faltam) return { pelada: diaMes(c.data), situacao: 'todos pagaram, não tem mais cobrança' };
  return { pelada: diaMes(c.data), situacao: `faltam ${faltam} pagar${c.semLembrete ? ', mas os organizadores mandaram parar de cobrar' : ''}` };
}

/** Quantas imagens a IA já olhou hoje (o teto é por dia: a cobrança fica aberta vários dias). */
export function analisadasHoje(c: Cobranca, now: Date): number {
  return (c.analisadasEm ?? c.data) === dataDe(now) ? c.analisadas : 0;
}

export function contarAnalise(c: Cobranca, now: Date): Cobranca {
  return { ...c, analisadas: analisadasHoje(c, now) + 1, analisadasEm: dataDe(now) };
}
