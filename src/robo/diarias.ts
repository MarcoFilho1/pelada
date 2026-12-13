// O histórico das diárias: de cada pelada, quem foi diarista e quem pagou. A cobrança da noite (`estado.cobranca`)
// vive no aparelho e é trocada pela da pelada seguinte; aqui ela fica guardada no banco (um recado por pelada,
// `diarias:AAAA-MM-DD`), para consultar depois e para não deixar entrar na próxima lista quem ficou devendo.
// Só conta o que foi guardado daqui para a frente: nada é inventado para trás.
import type { DB } from '@/db/client';
import { lerValor } from '@/domain/mensalidade';
import { acharJogador } from '@/domain/nome';
import { diaMes, proximaQuarta } from '@/domain/tempo';
import { listarJogadores } from '@/server/jogadores';
import { lerMes } from '@/server/mensalidades';
import { gravarRecado, lerRecado, recadosComPrefixo, apagarRecado } from '@/server/ponte-do-robo';
import { casarPessoa, type Cobranca, type Diarista } from './cobranca';

export const PREFIXO = 'diarias:';
/** Guarda por 10 semanas (o pedido foi pelo menos 8). */
export const GUARDA_MS = 70 * 24 * 60 * 60_000;

export type Registro = {
  /** A noite da pelada ('AAAA-MM-DD'). */
  data: string;
  diaristas: Diarista[];
  /** Quem pagou (comprovante ou um organizador marcou). */
  pagos: number[];
  /** Um organizador disse que não precisa pagar. */
  perdoados: number[];
  /** Um organizador deixou entrar na lista mesmo devendo (a dívida continua). */
  liberados: number[];
  /** Quando a cobrança desta pelada saiu no grupo (pelo lembrete da noite ou a pedido de um organizador). */
  cobradoNoGrupoEm?: string;
};

export type Divida = { data: string; jogadorId: number; nome: string };

const unir = (a: number[], b: number[]) => [...new Set([...a, ...b])];

/** O registro da cobrança da noite, sem perder o que já estava guardado (pagamentos, perdões, liberações). */
export function registroDaCobranca(c: Cobranca, antes: Registro | null): Registro {
  const ids = new Set(c.diaristas.map((d) => d.jogadorId));
  return {
    data: c.data,
    diaristas: c.diaristas.map((d) => ({ jogadorId: d.jogadorId, nome: d.nome })),
    pagos: unir(antes?.pagos ?? [], c.pagos.flatMap((p) => (p.jogadorId !== null && ids.has(p.jogadorId) ? [p.jogadorId] : []))),
    perdoados: antes?.perdoados ?? [],
    liberados: antes?.liberados ?? [],
    ...(antes?.cobradoNoGrupoEm ? { cobradoNoGrupoEm: antes.cobradoNoGrupoEm } : {}),
  };
}

const deve = (r: Registro, id: number) => r.diaristas.some((d) => d.jogadorId === id) && !r.pagos.includes(id) && !r.perdoados.includes(id);

/** Quem está devendo, de peladas anteriores a `antesDe` (ou de todas), mais antiga primeiro. */
export function dividas(registros: Registro[], antesDe?: string): Divida[] {
  return registros
    .filter((r) => !antesDe || r.data < antesDe)
    .sort((a, b) => a.data.localeCompare(b.data))
    .flatMap((r) => r.diaristas.filter((d) => deve(r, d.jogadorId)).map((d) => ({ data: r.data, jogadorId: d.jogadorId, nome: d.nome })));
}

/** Cada pessoa que deve, uma vez só (para achar pelo nome). */
export function devedores(ds: Divida[]): Divida[] {
  return ds.filter((d, i) => ds.findIndex((x) => x.jogadorId === d.jogadorId) === i);
}

/** O que impede alguém de entrar na lista da pelada `data`: dívidas anteriores que nenhum organizador liberou. */
export function impedimento(registros: Registro[], jogadorId: number, data: string): Divida[] {
  return dividas(registros, data).filter((d) => d.jogadorId === jogadorId && !registros.find((r) => r.data === d.data)!.liberados.includes(jogadorId));
}

const juntar = (ls: string[]) => (ls.length <= 1 ? (ls[0] ?? '') : `${ls.slice(0, -1).join(', ')} e ${ls[ls.length - 1]}`);
const reais = (centavos: number) => `R$ ${Math.floor(centavos / 100)}${centavos % 100 ? `,${String(centavos % 100).padStart(2, '0')}` : ''}`;

/** A recusa, curta: quanto deve, de qual pelada, o Pix e o que fazer. */
export function textoDaRecusa(nome: string, devidas: Divida[], pix: { valorCentavos: number | null; chave: string } | null): string[] {
  const datas = devidas.map((d) => diaMes(d.data));
  const quanto = pix?.valorCentavos ? ` (${reais(pix.valorCentavos * devidas.length)})` : '';
  return [
    `${nome} ainda tá com ${datas.length === 1 ? `a diária de ${datas[0]}` : `as diárias de ${juntar(datas)}`} em aberto${quanto}`,
    `${pix ? `É só mandar no Pix ${pix.chave} e` : 'É só pagar e'} mandar o comprovante aqui, que entra na lista`,
  ];
}

/** "Da pelada de 25/11 pagaram Ana e Bia, falta Caio." */
export function textoDaPelada(r: Registro): string {
  const pagaram = r.diaristas.filter((d) => r.pagos.includes(d.jogadorId)).map((d) => d.nome);
  const faltam = r.diaristas.filter((d) => deve(r, d.jogadorId)).map((d) => d.nome);
  const dia = diaMes(r.data);
  if (!r.diaristas.length) return `A pelada de ${dia} não teve diarista`;
  if (!faltam.length) return `Da pelada de ${dia} todos os diaristas pagaram: ${juntar(pagaram)}`;
  return [pagaram.length ? `Da pelada de ${dia} pagaram ${juntar(pagaram)}` : `Da pelada de ${dia} nenhum diarista pagou ainda`, `Falta ${juntar(faltam)}`].join('\n\n');
}

/** Quem deve, pelada por pelada. */
export function textoDasDividas(ds: Divida[]): string {
  if (!ds.length) return 'Ninguém tá devendo diária';
  const porData = new Map<string, string[]>();
  for (const d of ds) porData.set(d.data, [...(porData.get(d.data) ?? []), d.nome]);
  return [...porData].map(([data, nomes]) => `${diaMes(data)}: ${juntar(nomes)}`).join('\n');
}

/** A cobrança no grupo da pelada: os nomes e o Pix, sem mais nada. */
export function partesDaCobrancaNoGrupo(r: Registro, pix: { valor: string; chave: string } | null): string[] | null {
  const faltam = r.diaristas.filter((d) => deve(r, d.jogadorId)).map((d) => d.nome);
  if (!faltam.length) return null;
  return [`${juntar(faltam)}, ficou a diária de ${diaMes(r.data)}`, pix ? `R$ ${pix.valor} no Pix ${pix.chave}` : 'Manda o Pix pra quem organiza', 'Manda o comprovante aqui quando pagar'];
}

/** Lido do banco: o que não tiver o formato esperado é ignorado (nunca vira dívida). */
function ler(dados: string): Registro | null {
  try {
    const r = JSON.parse(dados) as Partial<Registro>;
    if (typeof r.data !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(r.data) || !Array.isArray(r.diaristas)) return null;
    const ids = (x: unknown) => (Array.isArray(x) ? x.filter((n): n is number => Number.isInteger(n)) : []);
    const diaristas = r.diaristas.filter((d): d is Diarista => !!d && Number.isInteger(d.jogadorId) && typeof d.nome === 'string');
    const cobrado = typeof r.cobradoNoGrupoEm === 'string' && !Number.isNaN(Date.parse(r.cobradoNoGrupoEm)) ? { cobradoNoGrupoEm: r.cobradoNoGrupoEm } : {};
    return { data: r.data, diaristas, pagos: ids(r.pagos), perdoados: ids(r.perdoados), liberados: ids(r.liberados), ...cobrado };
  } catch {
    return null;
  }
}

/** O histórico no banco. */
export class HistoricoDeDiarias {
  constructor(private readonly db: DB) {}

  /**
   * Cada mudança lê o registro e grava de novo: duas ao mesmo tempo gravavam por cima uma da outra.
   * Em 10/12 a contagem da análise do comprovante gravou depois do pagamento e o apagou do banco
   * (Rodrigo pagou e ficou devendo). Aqui elas saem uma de cada vez, na ordem em que chegaram.
   */
  private fila: Promise<unknown> = Promise.resolve();
  private emOrdem<T>(f: () => Promise<T>): Promise<T> {
    const vez = this.fila.then(f, f);
    this.fila = vez.catch(() => {});
    return vez;
  }

  private async um(data: string): Promise<Registro | null> {
    const t = await lerRecado(this.db, PREFIXO + data);
    return t === null ? null : ler(t);
  }

  private gravar(r: Registro, now: Date): Promise<void> {
    return gravarRecado(this.db, PREFIXO + r.data, JSON.stringify(r), now);
  }

  /** A cobrança da noite mudou (abriu, alguém pagou, entrou mais gente): o banco fica igual. */
  guardar(c: Cobranca, now: Date): Promise<void> {
    return this.emOrdem(async () => this.gravar(registroDaCobranca(c, await this.um(c.data)), now));
  }

  async todos(now: Date): Promise<Registro[]> {
    const linhas = await recadosComPrefixo(this.db, PREFIXO);
    const velhos = linhas.filter((l) => now.getTime() - l.quando.getTime() > GUARDA_MS);
    for (const v of velhos) await apagarRecado(this.db, v.nome);
    return linhas.filter((l) => !velhos.includes(l)).flatMap((l) => ler(l.dados) ?? []);
  }

  /** A pelada de `data`, ou a mais recente. */
  async pelada(data: string | null, now: Date): Promise<Registro | null> {
    const todos = await this.todos(now);
    return data ? (todos.find((r) => r.data === data) ?? null) : (todos.sort((a, b) => b.data.localeCompare(a.data))[0] ?? null);
  }

  /** Muda um registro: quem é achado pelo nome entre os diaristas que ainda devem (ou entre todos, para `pagos`). */
  private mudar(nome: string, campo: 'pagos' | 'perdoados' | 'liberados', data: string | null, now: Date): Promise<{ jogadorId: number; nome: string; datas: string[] } | 'nao_achei'> {
    return this.emOrdem(() => this.mudarAgora(nome, campo, data, now));
  }

  private async mudarAgora(nome: string, campo: 'pagos' | 'perdoados' | 'liberados', data: string | null, now: Date): Promise<{ jogadorId: number; nome: string; datas: string[] } | 'nao_achei'> {
    const todos = (await this.todos(now)).filter((r) => !data || r.data === data);
    const quem = casarPessoa(devedores(dividas(todos)), [nome]);
    if (!quem) return 'nao_achei';
    const datas: string[] = [];
    for (const r of todos) {
      if (!deve(r, quem.jogadorId)) continue;
      r[campo] = unir(r[campo], [quem.jogadorId]);
      await this.gravar(r, now);
      datas.push(r.data);
    }
    return { jogadorId: quem.jogadorId, nome: quem.nome, datas };
  }

  /** A cobrança da pelada de `data` saiu no grupo agora (sem registro da pelada, não há o que marcar). */
  marcarCobrado(data: string, now: Date): Promise<void> {
    return this.emOrdem(async () => {
      const r = await this.um(data);
      if (r) await this.gravar({ ...r, cobradoNoGrupoEm: now.toISOString() }, now);
    });
  }

  /** Quando a cobrança da pelada de `data` saiu no grupo, ou `null`. */
  async cobradoEm(data: string): Promise<Date | null> {
    const r = await this.um(data);
    return r?.cobradoNoGrupoEm ? new Date(r.cobradoNoGrupoEm) : null;
  }

  marcarPago(nome: string, data: string | null, now: Date) {
    return this.mudar(nome, 'pagos', data, now);
  }

  perdoar(nome: string, data: string | null, now: Date) {
    return this.mudar(nome, 'perdoados', data, now);
  }

  liberar(nome: string, now: Date) {
    return this.mudar(nome, 'liberados', null, now);
  }

  /** Paga as `quantas` diárias mais antigas de quem mandou o comprovante (todas, se `null`). */
  pagarDividas(jogadorId: number, quantas: number | null, now: Date): Promise<string[]> {
    return this.emOrdem(async () => {
      const todos = await this.todos(now);
      const ds = dividas(todos).filter((d) => d.jogadorId === jogadorId).slice(0, quantas ?? undefined);
      for (const d of ds) {
        const r = todos.find((x) => x.data === d.data)!;
        r.pagos = unir(r.pagos, [jogadorId]);
        await this.gravar(r, now);
      }
      return ds.map((d) => d.data);
    });
  }
}

/**
 * A recusa de quem pediu (ou por quem pediram) para entrar ou confirmar na lista da semana, se deve diária
 * de pelada anterior e nenhum organizador liberou. Mensalista com o mês pago (ou dispensado) não paga diária.
 */
export async function recusaPorDiaria(db: DB, h: HistoricoDeDiarias, nome: string, now: Date, pix: { valor: string; chave: string } | null): Promise<{ nome: string; datas: string[]; texto: string } | null> {
  const achado = acharJogador(nome, await listarJogadores(db, { incluirInativos: false }));
  if (!achado || !('jogador' in achado)) return null;
  const j = achado.jogador;
  const data = proximaQuarta(now);
  const devidas = impedimento(await h.todos(now), j.id, data);
  if (!devidas.length) return null;
  const situacao = (await lerMes(db, data.slice(0, 7)))?.itens.find((i) => i.jogadorId === j.id)?.situacao;
  if (situacao === 'paga' || situacao === 'dispensada') return null;
  return { nome: j.nome, datas: devidas.map((d) => d.data), texto: textoDaRecusa(j.nome, devidas, pix ? { valorCentavos: lerValor(pix.valor), chave: pix.chave } : null).join('\n\n') };
}

