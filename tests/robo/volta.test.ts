import { describe, expect, it, vi } from 'vitest';
import type { EstadoDaSemana } from '@/server/presencas';
import type { EstadoDoRobo } from '@/robo/agenda';
import { motivoDoErro, umaVolta } from '@/robo/volta';

const t = (s: string) => new Date(`${s}-03:00`);
const lista: EstadoDaSemana = {
  aberta: true,
  cancelada: false,
  principal: [{ jogadorId: 1, nome: 'Ana', tipo: 'M', confirmado: true }],
  fila: [],
  vagas: 16,
  peladaId: 1,
  data: '2026-11-11',
  estadoManual: null,
  foraDoPrazo: [],
};
const vazio: EstadoDoRobo = { ultimo: null, aberturaEnviada: null, grupoId: 'g@g.us' };

function deps(over: Partial<Parameters<typeof umaVolta>[2]> = {}) {
  return {
    lerLista: vi.fn(async () => lista),
    enviar: vi.fn(async () => {}),
    gravar: vi.fn(),
    log: vi.fn(),
    ...over,
  };
}

describe('uma volta do laço', () => {
  it('envio confirmado: grava ultimo (com a rodada) e aberturaEnviada', async () => {
    const d = deps();
    const now = t('2026-11-09T14:00:30');
    const novo = await umaVolta(now, vazio, d);
    expect(d.enviar).toHaveBeenCalledWith(expect.stringContaining('Lista de quarta tá aberta, bora confirmar'));
    expect(novo.ultimo).toMatchObject({ tipo: 'abertura', quando: now.toISOString(), rodada: t('2026-11-09T14:00:00').toISOString() });
    expect(novo.aberturaEnviada).toBe('2026-11-11');
    expect(d.gravar).toHaveBeenCalledWith(novo);
  });

  it('mudança na rodada: a lista muda no lugar e conta como mandada; sem dar, manda', async () => {
    const now = t('2026-11-10T14:00:30');
    const foto = { dataQuarta: '2026-11-11', estadoManual: null, jogadores: { 1: { nome: 'Ana', onde: 'pendente' as const, tipo: 'M' as const } } };
    const estado: EstadoDoRobo = { ...vazio, aberturaEnviada: '2026-11-11', ultimo: { quando: t('2026-11-10T13:30:10').toISOString(), rodada: t('2026-11-10T13:30:00').toISOString(), tipo: 'rodada', foto } };
    const editou = deps({ editarLista: vi.fn(async () => true) });
    const novo = await umaVolta(now, estado, editou);
    expect(editou.enviar).not.toHaveBeenCalled();
    expect(editou.editarLista).toHaveBeenCalledWith(expect.stringMatching(/^Pelada 11\/11 - /));
    expect(novo.ultimo!.rodada).toBe(t('2026-11-10T14:00:00').toISOString());
    const naoDeu = deps({ editarLista: vi.fn(async () => false) });
    await umaVolta(now, estado, naoDeu);
    expect(naoDeu.enviar).toHaveBeenCalledTimes(1);
  });

  it('lista segurada: não manda nem grava; solta, sai na volta seguinte', async () => {
    const preso = deps({ podeMandar: async () => false });
    expect(await umaVolta(t('2026-11-09T14:00:30'), vazio, preso)).toBe(vazio);
    expect(preso.enviar).not.toHaveBeenCalled();
    expect(preso.gravar).not.toHaveBeenCalled();
    const solto = deps({ podeMandar: async () => true });
    expect((await umaVolta(t('2026-11-09T18:10:30'), vazio, solto)).aberturaEnviada).toBe('2026-11-11');
    expect(solto.enviar).toHaveBeenCalledTimes(1);
  });

  it('envio que falha: não grava nada e devolve o mesmo estado', async () => {
    const d = deps({ enviar: vi.fn(async () => Promise.reject(new Error('sem rede'))) });
    expect(await umaVolta(t('2026-11-09T14:00:30'), vazio, d)).toBe(vazio);
    expect(d.gravar).not.toHaveBeenCalled();
    expect(d.log).toHaveBeenCalledWith(expect.stringContaining('sem rede'));
  });

  it('erro de banco: não envia nem grava', async () => {
    const d = deps({ lerLista: vi.fn(async () => Promise.reject(new Error('banco fora'))) });
    expect(await umaVolta(t('2026-11-09T14:00:30'), vazio, d)).toBe(vazio);
    expect(d.enviar).not.toHaveBeenCalled();
    expect(d.gravar).not.toHaveBeenCalled();
  });

  it('nada a enviar: não envia nem grava', async () => {
    const d = deps();
    const depois = await umaVolta(t('2026-11-09T14:00:30'), vazio, d);
    const d2 = deps();
    expect(await umaVolta(t('2026-11-09T14:30:10'), depois, d2)).toBe(depois);
    expect(d2.enviar).not.toHaveBeenCalled();
    expect(d2.gravar).not.toHaveBeenCalled();
  });

  it('enviou mas a gravação falhou: segue com o estado novo (não repete a rodada neste processo)', async () => {
    const d = deps({ gravar: vi.fn(() => { throw new Error('disco cheio'); }) });
    const novo = await umaVolta(t('2026-11-09T14:00:30'), vazio, d);
    expect(novo.ultimo?.tipo).toBe('abertura');
    expect(d.log).toHaveBeenCalledWith(expect.stringContaining('ATENÇÃO'));
    const d2 = deps();
    await umaVolta(t('2026-11-09T14:00:50'), novo, d2);
    expect(d2.enviar).not.toHaveBeenCalled();
  });
});

describe('motivoDoErro', () => {
  it('junta o motivo de baixo (o pg) ao "Failed query", numa linha e sem os parâmetros', () => {
    const pg = Object.assign(new Error(''), { code: 'ETIMEDOUT' });
    const err = Object.assign(new Error('Failed query: select 1 where data = $1\nparams: 2026-11-18'), { cause: pg });
    expect(motivoDoErro(err)).toBe('Failed query: select 1 where data = $1 (motivo: ETIMEDOUT)');
    expect(motivoDoErro(Object.assign(new Error('Failed query'), { cause: new Error('Connection terminated') }))).toBe('Failed query (motivo: Connection terminated)');
  });
  it('sem causa, só a mensagem; erro que não é Error vira texto', () => {
    expect(motivoDoErro(new Error('caiu'))).toBe('caiu');
    expect(motivoDoErro('estranho')).toBe('estranho');
  });
});
