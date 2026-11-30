import { and, eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import type { DB } from '@/db/client';
import { jogadores, mensalidades, mensalistasMes, presencas } from '@/db/schema';
import * as M from '@/server/mensalidades';
import { definirMensalistas } from '@/server/mensalistas';
import { obterPeladaDaSemana } from '@/server/pelada';
import { createTestDb } from '../helpers/db';

const em = (s: string) => new Date(`${s}-03:00`);
const MES = '2026-12';
const SEGUNDA = em('2026-11-30T12:00:00');
const QUINTA = em('2026-12-03T10:00:00');
let db: DB;
let ids: Record<string, number>;
const op = (now = SEGUNDA) => ({ quem: 'Marco', descricao: 'teste', now });
const sit = async (nome: string) => (await M.lerMes(db, MES))?.itens.find((i) => i.nome === nome)?.situacao;
const membros = async () => (await M.nomesDosMensalistas(db, MES)).map((m) => m.nome);

beforeEach(async () => {
  db = await createTestDb();
  ids = {};
  for (const nome of ['Ana', 'Bia', 'Caio', 'Davi']) ids[nome] = (await db.insert(jogadores).values({ nome }).returning())[0].id;
  await definirMensalistas(db, '2026-11', [ids.Ana, ids.Bia, ids.Caio]);
  await M.definirValor(db, 4400, SEGUNDA);
});
const abrir = (now = SEGUNDA) => M.abrirMes(db, MES, now, 'Marco');

describe('abrir o mês', () => {
  it('sem valor, recusa', async () => {
    await expect(M.abrirMes(await createTestDb(), MES, SEGUNDA, 'x')).rejects.toThrow('valor');
  });
  it('copia a lista, cobra o valor cheio e vence na primeira quarta; abrir de novo não muda nada', async () => {
    expect(await abrir()).toEqual({ jaAberta: false });
    await M.marcarPagas(db, MES, [ids.Ana], { ...op(), origem: 'manual' });
    expect(await abrir()).toEqual({ jaAberta: true });
    const m = (await M.lerMes(db, MES))!;
    expect(m.itens.map((i) => [i.nome, i.situacao, i.valorCentavos, i.vencimento])).toEqual([
      ['Ana', 'paga', 4400, '2026-12-02'],
      ['Bia', 'aberta', 4400, '2026-12-02'],
      ['Caio', 'aberta', 4400, '2026-12-02'],
    ]);
  });
  it('deixa de fora quem o organizador pediu', async () => {
    await M.abrirMes(db, MES, SEGUNDA, 'Marco', [ids.Bia]);
    expect(await membros()).toEqual(['Ana', 'Caio']);
  });
  it('editar a lista no site não apaga pagamento, cobra quem entrou e solta quem saiu', async () => {
    await abrir();
    await M.marcarPagas(db, MES, [ids.Ana], { ...op(), origem: 'manual' });
    await definirMensalistas(db, MES, [ids.Caio, ids.Davi]);
    await M.sincronizarMes(db, MES, QUINTA);
    expect([await sit('Ana'), await sit('Bia'), await sit('Caio'), await sit('Davi')]).toEqual(['paga', 'cancelada', 'aberta', 'aberta']);
    expect((await M.lerMes(db, MES))!.itens.find((i) => i.nome === 'Davi')!.valorCentavos).toBe(4400);
  });
});

describe('pagar, dispensar e desfazer', () => {
  beforeEach(() => abrir());
  it('paga e desfaz', async () => {
    await M.marcarPagas(db, MES, [ids.Ana, ids.Bia], { ...op(), origem: 'manual' });
    const u = (await M.ultimaMudanca(db, SEGUNDA))!;
    await M.desfazerMudanca(db, u.id, SEGUNDA);
    expect([await sit('Ana'), await sit('Bia')]).toEqual(['aberta', 'aberta']);
    await expect(M.desfazerMudanca(db, u.id, SEGUNDA)).rejects.toThrow(M.ErroMensalidade);
  });
  it('quem não é mensalista não pode ser marcado', async () => {
    await expect(M.marcarPagas(db, MES, [ids.Davi], { ...op(), origem: 'manual' })).rejects.toThrow('não é mensalista');
  });
  it('dispensa', async () => {
    await M.mudarSituacao(db, MES, [ids.Caio], 'dispensada', op());
    expect(await sit('Caio')).toBe('dispensada');
    expect(await membros()).toContain('Caio');
  });
});

describe('sair e voltar', () => {
  beforeEach(() => abrir());
  it('quem não pagou sai da lista do mês e volta no mesmo mês pagando o valor cheio', async () => {
    await M.tirarMensalistas(db, MES, [ids.Caio], { ...op(QUINTA), porNaoPagar: true });
    expect(await sit('Caio')).toBe('retirada');
    expect(await membros()).toEqual(['Ana', 'Bia']);
    await M.marcarPagas(db, MES, [ids.Caio], { ...op(QUINTA), origem: 'manual' });
    expect(await sit('Caio')).toBe('paga');
    expect(await membros()).toContain('Caio');
    expect((await M.lerMes(db, MES))!.itens.find((i) => i.nome === 'Caio')!.valorCentavos).toBe(4400);
  });
  it('na pelada já criada, o M vira o fim da fila; desfazer devolve a vaga', async () => {
    const p = await obterPeladaDaSemana(db, SEGUNDA);
    const presenca = async () => (await db.select().from(presencas).where(and(eq(presencas.peladaId, p.id), eq(presencas.jogadorId, ids.Caio))))[0];
    const antes = await presenca();
    const now = em('2026-12-01T10:00:00');
    await M.tirarMensalistas(db, MES, [ids.Caio], op(now));
    expect(await presenca()).toMatchObject({ tipo: 'D', status: 'pendente' });
    await M.desfazerMudanca(db, (await M.ultimaMudanca(db, now))!.id, now);
    expect(await presenca()).toMatchObject({ tipo: 'M', entrouEm: antes.entrouEm });
    expect(await membros()).toContain('Caio');
  });
  it('não passa de 16', async () => {
    const extra: number[] = [];
    for (let i = 0; i < 14; i++) extra.push((await db.insert(jogadores).values({ nome: `X${i}` }).returning())[0].id);
    await M.botarMensalistas(db, MES, extra.slice(0, 13), op());
    await expect(M.botarMensalistas(db, MES, [extra[13]], op())).rejects.toThrow('cheios');
    expect(await db.select().from(mensalistasMes).where(eq(mensalistasMes.mes, MES))).toHaveLength(16);
  });
  it('troca é uma mudança só', async () => {
    await M.trocarMensalista(db, MES, ids.Caio, ids.Davi, op());
    expect(await membros()).toEqual(['Ana', 'Bia', 'Davi']);
    await M.desfazerMudanca(db, (await M.ultimaMudanca(db, SEGUNDA))!.id, SEGUNDA);
    expect(await membros()).toEqual(['Ana', 'Bia', 'Caio']);
  });
});

describe('interessados', () => {
  it('entram quando o mês abre, aprovados na frente, até encher; quem fica de fora continua na fila', async () => {
    await M.porInteressado(db, ids.Davi, SEGUNDA);
    const [eva] = await db.insert(jogadores).values({ nome: 'Eva' }).returning();
    await M.aprovarEntrada(db, MES, [eva.id], op());
    expect((await M.listarInteressados(db)).map((i) => i.nome)).toEqual(['Eva', 'Davi']);
    expect((await M.listaParaAbrir(db, MES)).novos.map((i) => i.nome)).toEqual(['Eva', 'Davi']);
    await M.abrirMes(db, MES, SEGUNDA, 'Marco', [ids.Davi]);
    expect(await membros()).toEqual(['Ana', 'Bia', 'Caio', 'Eva']);
    expect((await M.listarInteressados(db)).map((i) => i.nome)).toEqual(['Davi']);
    expect(await sit('Eva')).toBe('aberta');
  });
  it('mês aberto depois da primeira quarta não põe novo', async () => {
    await M.porInteressado(db, ids.Davi, SEGUNDA);
    await abrir(QUINTA);
    expect(await membros()).toEqual(['Ana', 'Bia', 'Caio']);
  });
  it('entrada aprovada e troca para o mês seguinte se desfazem', async () => {
    await abrir();
    await M.trocarParaODepois(db, MES, ids.Caio, ids.Davi, op(QUINTA));
    expect(await membros()).toEqual(['Ana', 'Bia']);
    await M.desfazerMudanca(db, (await M.ultimaMudanca(db, QUINTA))!.id, QUINTA);
    expect(await membros()).toEqual(['Ana', 'Bia', 'Caio']);
    expect(await M.listarInteressados(db)).toEqual([]);
  });
  it('em janeiro, a lista copiada de dezembro ganha quem foi aprovado', async () => {
    await abrir();
    await M.aprovarEntrada(db, MES, [ids.Davi], op(QUINTA));
    await M.tirarMensalistas(db, MES, [ids.Caio], { ...op(QUINTA), porNaoPagar: true });
    await M.abrirMes(db, '2027-01', em('2026-12-31T10:00:00'), 'Marco');
    expect((await M.lerMes(db, '2027-01'))!.itens.map((i) => i.nome)).toEqual(['Ana', 'Bia', 'Davi']);
  });
});

describe('achados da revisão', () => {
  it('aberta depois da primeira quarta, quem já é mensalista deve o mês inteiro', async () => {
    await abrir(QUINTA);
    expect((await M.lerMes(db, MES))!.itens.map((i) => i.valorCentavos)).toEqual([4400, 4400, 4400]);
  });
  it('quem o admin pôs no site sai da fila de interessados', async () => {
    await abrir();
    await M.porInteressado(db, ids.Davi, SEGUNDA);
    await definirMensalistas(db, MES, [ids.Ana, ids.Bia, ids.Caio, ids.Davi]);
    await M.sincronizarMes(db, MES, SEGUNDA);
    expect(await M.listarInteressados(db)).toEqual([]);
  });
  it('desfazer vale mesmo se o mês ainda não tinha sido copiado', async () => {
    await M.tirarMensalistas(db, MES, [ids.Caio], op());
    await M.desfazerMudanca(db, (await M.ultimaMudanca(db, SEGUNDA))!.id, SEGUNDA);
    expect(await membros()).toEqual(['Ana', 'Bia', 'Caio']);
  });
  it('pagamento de um mês que já passou não mexe na lista', async () => {
    await abrir();
    await M.tirarMensalistas(db, MES, [ids.Caio], { ...op(QUINTA), porNaoPagar: true });
    await M.marcarPagas(db, MES, [ids.Caio], { ...op(em('2027-01-02T10:00:00')), origem: 'manual' });
    expect(await sit('Caio')).toBe('paga');
    expect(await membros()).not.toContain('Caio');
  });
});

describe('comprovantes', () => {
  beforeEach(() => abrir());
  it('o mesmo código ou a mesma mensagem não vale duas vezes', async () => {
    const c = { codigo: 'E123', mensagemId: 'm1', pagador: 'Ana', valorCentavos: 4400, quando: SEGUNDA };
    await M.marcarPagas(db, MES, [ids.Ana], { ...op(), origem: 'comprovante', comprovante: c });
    expect(await M.comprovanteJaVisto(db, 'E123', 'm2')).toBe(true);
    expect(await M.comprovanteJaVisto(db, null, 'm1')).toBe(true);
    expect(await M.comprovanteJaVisto(db, null, 'm2')).toBe(false);
    const [l] = await db.select().from(mensalidades).where(eq(mensalidades.jogadorId, ids.Ana));
    expect(l.origem).toBe('comprovante');
  });
  it('dúvida fica aberta até resolver', async () => {
    const id = (await M.guardarDuvida(db, MES, { codigo: null, mensagemId: 'm9', pagador: 'Zé', valorCentavos: 4400, quando: SEGUNDA }))!;
    expect(await M.duvidasAbertas(db, MES)).toHaveLength(1);
    expect(await M.duvidasAbertas(db, '2027-01')).toEqual([]);
    await M.resolverDuvida(db, id);
    expect(await M.duvidasAbertas(db, MES)).toHaveLength(0);
  });
});
