import { beforeEach, describe, expect, it } from 'vitest';
import type { DB } from '@/db/client';
import { jogadores } from '@/db/schema';
import { definirMensalistas } from '@/server/mensalistas';
import * as Mens from '@/server/mensalidades';
import { gravarRecado } from '@/server/ponte-do-robo';
import { novaCobranca, registrarPagamento, type Cobranca } from '@/robo/cobranca';
import { devedores, dividas, HistoricoDeDiarias, impedimento, partesDaCobrancaNoGrupo, recusaPorDiaria, registroDaCobranca, textoDaPelada, textoDaRecusa, textoDasDividas, type Registro } from '@/robo/diarias';
import { dataDaPelada } from '@/robo/responder';
import { createTestDb } from '../helpers/db';

// Quarta 25/11, 02/12 e a lista da semana de 09/12.
const T = new Date('2026-12-07T10:00:00-03:00');
const PIX = { valor: '12,00', chave: 'chave@pix' };
let db: DB;
let ids: Record<string, number>;
let h: HistoricoDeDiarias;

const pagou = (c: Cobranca, id: number, nome: string) => registrarPagamento(c, { jogadorId: id, nome, quando: T.toISOString(), mensagemId: 'x' }, T);

beforeEach(async () => {
  db = await createTestDb();
  ids = {};
  for (const nome of ['Ana', 'Bia', 'Caio', 'Davi']) ids[nome] = (await db.insert(jogadores).values({ nome }).returning())[0].id;
  h = new HistoricoDeDiarias(db);
});

const cobranca = (data: string, nomes: string[]) => novaCobranca(data, nomes.map((n) => ({ jogadorId: ids[n], nome: n })));

describe('registro e textos (puros)', () => {
  const r: Registro = { data: '2026-11-25', diaristas: [{ jogadorId: 1, nome: 'Ana' }, { jogadorId: 2, nome: 'Bia' }, { jogadorId: 3, nome: 'Caio' }], pagos: [1], perdoados: [3], liberados: [] };
  it('quem deve: nem quem pagou nem quem foi perdoado', () => {
    expect(dividas([r]).map((d) => d.nome)).toEqual(['Bia']);
    expect(dividas([r], '2026-11-25')).toEqual([]);
    expect(impedimento([{ ...r, liberados: [2] }], 2, '2026-12-02')).toEqual([]);
    expect(impedimento([r], 2, '2026-12-02').map((d) => d.data)).toEqual(['2026-11-25']);
  });
  it('a cobrança da noite vira registro sem perder o que estava guardado', () => {
    const c = registrarPagamento(novaCobranca('2026-11-25', r.diaristas), { jogadorId: 2, nome: 'Bia', quando: '', mensagemId: 'm' }, T);
    expect(registroDaCobranca(c, r)).toEqual({ ...r, pagos: [1, 2] });
    // Comprovante sem dono não vira pagamento de ninguém.
    expect(registroDaCobranca(registrarPagamento(c, { jogadorId: null, nome: 'X', quando: '', mensagemId: 'n' }, T), null).pagos).toEqual([2]);
  });
  it('textos curtos', () => {
    expect(textoDaPelada(r)).toBe('Da pelada de 25/11 pagaram Ana\n\nFalta Bia');
    expect(textoDaPelada({ ...r, pagos: [1, 2] })).toBe('Da pelada de 25/11 todos os diaristas pagaram: Ana e Bia');
    expect(textoDasDividas(dividas([r, { ...r, data: '2026-12-02', pagos: [] }]))).toBe('25/11: Bia\n02/12: Ana, Bia e Caio'.replace(', Bia e Caio', ' e Bia'));
    expect(textoDasDividas([])).toBe('Ninguém tá devendo diária');
    expect(textoDaRecusa('Bia', dividas([r]), { valorCentavos: 1200, chave: 'chave@pix' })).toEqual(['Bia ainda tá com a diária de 25/11 em aberto (R$ 12)', 'É só mandar no Pix chave@pix e mandar o comprovante aqui, que entra na lista']);
    expect(partesDaCobrancaNoGrupo(r, PIX)).toEqual(['Bia, ficou a diária de 25/11', 'R$ 12,00 no Pix chave@pix', 'Manda o comprovante aqui quando pagar']);
    expect(partesDaCobrancaNoGrupo({ ...r, pagos: [1, 2] }, PIX)).toBeNull();
  });
  it('a data como a pessoa diz', () => {
    expect(['25/11', 'pelada de 25/11', 'dia 25', '2/12'].map((t) => dataDaPelada(t, T))).toEqual(['2026-11-25', '2026-11-25', '2026-11-25', '2026-12-02']);
    expect(dataDaPelada('31/12', T)).toBe('2025-12-31');
    expect(dataDaPelada('a última', T)).toBeNull();
  });
});

describe('no banco', () => {
  it('guarda cada mudança da cobrança e consulta peladas passadas', async () => {
    let c = cobranca('2026-11-25', ['Ana', 'Bia']);
    await h.guardar(c, T);
    c = pagou(c, ids.Ana, 'Ana');
    await h.guardar(c, T);
    await h.guardar(cobranca('2026-12-02', ['Caio']), T);
    expect(textoDaPelada((await h.pelada('2026-11-25', T))!)).toBe('Da pelada de 25/11 pagaram Ana\n\nFalta Bia');
    expect((await h.pelada(null, T))!.data).toBe('2026-12-02');
    expect(await h.pelada('2026-11-18', T)).toBeNull();
  });
  it('apaga o que passou de 10 semanas, e ignora registro estragado', async () => {
    await h.guardar(cobranca('2026-09-01', ['Ana']), new Date('2026-09-01T23:00:00-03:00'));
    await gravarRecado(db, 'diarias:lixo', '{nada', T);
    await h.guardar(cobranca('2026-12-02', ['Bia']), T);
    expect((await h.todos(T)).map((r) => r.data)).toEqual(['2026-12-02']);
  });
  it('organizador marca pago, perdoa e libera; comprovante paga as mais antigas', async () => {
    await h.guardar(cobranca('2026-11-18', ['Ana', 'Bia', 'Caio']), T);
    await h.guardar(cobranca('2026-11-25', ['Ana', 'Bia']), T);
    expect(await h.marcarPago('ana', '2026-11-18', T)).toEqual({ jogadorId: ids.Ana, nome: 'Ana', datas: ['2026-11-18'] });
    // Com o id: quem chama tira a pessoa também da cobrança aberta (senão o lembrete do grupo seguia cobrando).
    expect(await h.perdoar('Caio', null, T)).toEqual({ jogadorId: ids.Caio, nome: 'Caio', datas: ['2026-11-18'] });
    expect(await h.liberar('Bia', T)).toEqual({ jogadorId: ids.Bia, nome: 'Bia', datas: ['2026-11-18', '2026-11-25'] });
    expect(await h.perdoar('Davi', null, T)).toBe('nao_achei');
    expect(devedores(dividas(await h.todos(T))).map((d) => d.nome)).toEqual(['Bia', 'Ana']);
    expect(await h.pagarDividas(ids.Bia, 1, T)).toEqual(['2026-11-18']);
    expect(dividas(await h.todos(T)).map((d) => `${d.nome} ${d.data}`)).toEqual(['Ana 2026-11-25', 'Bia 2026-11-25']);
  });
});

describe('mudanças ao mesmo tempo', () => {
  it('a contagem da análise gravando por último não apaga o pagamento (10/12)', async () => {
    const c = cobranca('2026-12-09', ['Ana', 'Bia']);
    await h.guardar(c, T);
    // A primeira gravação demora (banco lento): sem a fila, ela chegava depois da segunda.
    const interno = h as unknown as { gravar: (r: Registro, now: Date) => Promise<void> };
    const gravar = interno.gravar.bind(h);
    let vez = 0;
    interno.gravar = async (r, now) => {
      if (vez++ === 0) await new Promise((ok) => setTimeout(ok, 30));
      return gravar(r, now);
    };
    await Promise.all([h.guardar({ ...c, analisadas: 1 }, T), h.guardar(pagou({ ...c, analisadas: 1 }, ids.Ana, 'Ana'), T)]);
    expect((await h.pelada('2026-12-09', T))!.pagos).toEqual([ids.Ana]);
  });
});

describe('cobrança no grupo marcada', () => {
  it('guarda quando a cobrança saiu e não perde a marca quando a cobrança muda', async () => {
    let c = cobranca('2026-12-09', ['Ana', 'Bia']);
    await h.guardar(c, T);
    expect(await h.cobradoEm('2026-12-09')).toBeNull();
    const quando = new Date('2026-12-10T00:11:00-03:00');
    await h.marcarCobrado('2026-12-09', quando);
    expect((await h.cobradoEm('2026-12-09'))?.toISOString()).toBe(quando.toISOString());
    c = pagou(c, ids.Ana, 'Ana');
    await h.guardar(c, T);
    expect((await h.cobradoEm('2026-12-09'))?.toISOString()).toBe(quando.toISOString());
    expect((await h.pelada('2026-12-09', T))!.pagos).toEqual([ids.Ana]);
  });
  it('sem registro da pelada não marca nada; marca estragada é ignorada', async () => {
    await h.marcarCobrado('2026-12-02', T);
    expect(await h.cobradoEm('2026-12-02')).toBeNull();
    await gravarRecado(db, 'diarias:2026-12-16', JSON.stringify({ data: '2026-12-16', diaristas: [], pagos: [], perdoados: [], liberados: [], cobradoNoGrupoEm: 'ontem' }), T);
    expect(await h.cobradoEm('2026-12-16')).toBeNull();
  });
});

describe('recusa de quem deve', () => {
  it('quem deve não entra; pagou, foi perdoado ou liberado, entra; mensalista pago não paga diária', async () => {
    await h.guardar(cobranca('2026-12-02', ['Ana', 'Bia', 'Caio']), T);
    const r = await recusaPorDiaria(db, h, 'ana', T, PIX);
    expect(r).toEqual({ nome: 'Ana', datas: ['2026-12-02'], texto: 'Ana ainda tá com a diária de 02/12 em aberto (R$ 12)\n\nÉ só mandar no Pix chave@pix e mandar o comprovante aqui, que entra na lista' });
    expect(await recusaPorDiaria(db, h, 'Davi', T, PIX)).toBeNull();
    expect(await recusaPorDiaria(db, h, 'Ninguém', T, PIX)).toBeNull();
    await h.pagarDividas(ids.Ana, null, T);
    expect(await recusaPorDiaria(db, h, 'Ana', T, PIX)).toBeNull();
    await h.liberar('Bia', T);
    expect(await recusaPorDiaria(db, h, 'Bia', T, PIX)).toBeNull();
    await definirMensalistas(db, '2026-12', [ids.Caio]);
    await Mens.definirValor(db, 4400, T);
    await Mens.abrirMes(db, '2026-12', new Date('2026-11-30T10:00:00-03:00'), 'x', [], '2026-12-09');
    expect(await recusaPorDiaria(db, h, 'Caio', T, PIX)).not.toBeNull();
    await Mens.marcarPagas(db, '2026-12', [ids.Caio], { quem: 'x', descricao: 'y', now: T, origem: 'manual' });
    expect(await recusaPorDiaria(db, h, 'Caio', T, PIX)).toBeNull();
  });
  it('a dívida da pelada da própria semana não conta (ela ainda nem aconteceu)', async () => {
    await h.guardar(cobranca('2026-12-09', ['Ana']), T);
    expect(await recusaPorDiaria(db, h, 'Ana', T, PIX)).toBeNull();
  });
});
