import { describe, expect, it } from 'vitest';
import { comMaisDiaristas, novaCobranca, registrarPagamento, semDiaristas } from '@/robo/cobranca';
import { lerResposta } from '@/robo/comprovante';
import { decidirComprovante, type Entrada } from '@/robo/mensalistas-comprovante';

const p = (jogadorId: number, nome: string) => ({ jogadorId, nome });
const m = (id: number, nome: string, deve = true, valorCentavos = 4400) => ({ ...p(id, nome), valorCentavos, deve });
const e = (x: Partial<Entrada> & { valor?: number | null; pagador?: string | null; data?: string | null; recebedorLido?: string; codigo?: string | null }): Entrada => ({
  doMes: [m(1, 'Caio Souza'), m(2, 'Ana')],
  diaristas: [p(3, 'Caio Lima'), p(4, 'Davi')],
  diariaCentavos: 1200,
  recebedor: null,
  hoje: '2026-12-01',
  desde: '2026-11-25',
  ...x,
  leitura: {
    ehComprovante: true,
    valor: x.valor === undefined ? 44 : x.valor,
    pagador: x.pagador ?? null,
    ...(x.data === null ? {} : { data: x.data ?? '2026-12-01' }),
    ...(x.codigo === null ? {} : { codigo: x.codigo ?? 'E12345678' }),
    ...(x.recebedorLido ? { recebedor: x.recebedorLido } : {}),
  },
});

describe('decidirComprovante', () => {
  it('valor da mensalidade e pessoa certa: paga', () => {
    expect(decidirComprovante(e({ remetente: 'Ana' }))).toEqual({ tipo: 'mensalidade', pessoa: p(2, 'Ana') });
    expect(decidirComprovante(e({ doTelefone: 'Ana', remetente: 'Aninha', pagador: 'MARIA' }))).toEqual({ tipo: 'mensalidade', pessoa: p(2, 'Ana') });
    expect(decidirComprovante(e({ pagador: 'CAIO DE SOUZA SILVA', codigo: null }))).toEqual({ tipo: 'mensalidade', pessoa: p(1, 'Caio Souza') });
  });
  it('a diária de quem tem nome parecido não se confunde', () => {
    expect(decidirComprovante(e({ remetente: 'Caio Lima', valor: 12 }))).toEqual({ tipo: 'diaria', pessoa: p(3, 'Caio Lima') });
    expect(decidirComprovante(e({ remetente: 'Caio Souza', valor: 12 }))).toEqual({ tipo: 'diaria', pessoa: null });
  });
  it('quem já pagou não empurra o comprovante para outro de nome parecido', () => {
    const doMes = [m(1, 'João Pedro', false), m(2, 'João Paulo')];
    expect(decidirComprovante(e({ doMes, pagador: 'JOAO PEDRO SILVA' }))).toEqual({ tipo: 'ja_pago', pessoa: p(1, 'João Pedro') });
    expect(decidirComprovante(e({ doMes: [m(2, 'João Paulo')], pagador: 'JOAO PEDRO SILVA' }))).toEqual({ tipo: 'duvida' });
  });
  it('quem manda e quem paga são mensalistas diferentes: dúvida', () => {
    expect(decidirComprovante(e({ remetente: 'Ana', pagador: 'CAIO SOUZA' }))).toEqual({ tipo: 'duvida' });
  });
  it.each([
    ['só o primeiro nome', { remetente: 'Caio' }],
    ['valor não lido', { remetente: 'Ana', valor: null }],
    ['valor diferente', { remetente: 'Ana', valor: 40 }],
    ['sem data', { remetente: 'Ana', data: null }],
    ['sem código e pago por outra pessoa', { remetente: 'Ana', pagador: 'MARIA', codigo: null }],
    ['ninguém conhecido', { remetente: 'Zé' }],
    ['dois pagamentos juntos', { remetente: 'Zé', valor: 88 }],
  ])('dúvida: %s', (_n, x) => expect(decidirComprovante(e(x))).toEqual({ tipo: 'duvida' }));
  it('recusa antigo, do futuro e de outro recebedor', () => {
    expect(decidirComprovante(e({ remetente: 'Ana', data: '2026-11-02' })).tipo).toBe('recusado');
    expect(decidirComprovante(e({ remetente: 'Ana', data: '2026-12-09' })).tipo).toBe('recusado');
    expect(decidirComprovante(e({ remetente: 'Ana', recebedor: 'Fulano Silva', recebedorLido: 'Loja X' })).tipo).toBe('recusado');
    expect(decidirComprovante(e({ remetente: 'Ana', recebedor: 'Fulano Silva', recebedorLido: 'FULANO DA SILVA' })).tipo).toBe('mensalidade');
    expect(decidirComprovante(e({ remetente: 'Ana', recebedor: 'Fulano Silva' })).tipo).toBe('duvida');
  });
  it('sem mensalidade em aberto, a diária segue como sempre', () => {
    expect(decidirComprovante(e({ doMes: [m(2, 'Ana', false)], remetente: 'Davi', valor: 99 }))).toEqual({ tipo: 'diaria', pessoa: p(4, 'Davi') });
    expect(decidirComprovante(e({ doMes: [], diaristas: null, remetente: 'Davi' }))).toEqual({ tipo: 'ignorar' });
  });
  it('diarista com valor estranho continua na diária; outro Pix qualquer é ignorado', () => {
    expect(decidirComprovante(e({ remetente: 'Davi', valor: 15 }))).toEqual({ tipo: 'diaria', pessoa: p(4, 'Davi') });
    expect(decidirComprovante(e({ remetente: 'Zé', valor: 7, diaristas: null }))).toEqual({ tipo: 'ignorar' });
  });
});

it('a leitura traz recebedor, data e código só quando existem', () => {
  expect(lerResposta('{"comprovante":true,"pagador":"Ana","valor":44,"recebedor":"Fulano","data":"2026-12-01","codigo":"E123 4567 89"}')).toEqual({ ehComprovante: true, pagador: 'Ana', valor: 44, recebedor: 'Fulano', data: '2026-12-01', codigo: 'E123456789' });
  expect(lerResposta('{"comprovante":true,"pagador":null,"valor":44,"recebedor":null,"data":"01/12","codigo":null}')).toEqual({ ehComprovante: true, pagador: null, valor: 44 });
});

it('quem não pagou e jogou entra na cobrança da noite; volta a sair se não pagou a diária', () => {
  const now = new Date('2026-12-03T12:00:00-03:00');
  const c = comMaisDiaristas(null, '2026-12-02', [p(1, 'Caio')])!;
  expect(c).toMatchObject({ data: '2026-12-02', diaristas: [p(1, 'Caio')] });
  const dois = comMaisDiaristas(c, '2026-12-02', [p(1, 'Caio'), p(2, 'Ana')])!;
  expect(dois.diaristas).toHaveLength(2);
  const pago = registrarPagamento(dois, { jogadorId: 2, nome: 'Ana', quando: now.toISOString(), mensagemId: 'x' }, now);
  expect(semDiaristas(pago, '2026-12-02', [1, 2])!.diaristas).toEqual([p(2, 'Ana')]);
  expect(comMaisDiaristas(novaCobranca('2026-12-09', []), '2026-12-02', [p(1, 'Caio')])).toBeNull();
  expect(comMaisDiaristas({ ...c, semLembrete: true }, '2026-12-02', [p(2, 'Ana')])!.semLembrete).toBe(true);
});

describe('a legenda do comprovante', () => {
  // 03/12: um mensalista mandou o comprovante com "Diaria de Lucas", e a diária ficou sem dono.
  it('a legenda que diz de quem é a diária vale mais que quem mandou', () => {
    const diaristas = [p(3, 'Lucas Santana'), p(4, 'Davi')];
    expect(decidirComprovante(e({ diaristas, remetente: 'Ana', legenda: 'Diaria de Lucas', valor: 12 }))).toEqual({ tipo: 'diaria', pessoa: p(3, 'Lucas Santana') });
    expect(decidirComprovante(e({ diaristas, remetente: 'Ana', legenda: 'pix do davi e do lucas', valor: 24 }))).not.toMatchObject({ pessoa: p(3, 'Lucas Santana') });
    expect(decidirComprovante(e({ diaristas, remetente: 'Ana', legenda: 'diária do Lucas Santana', valor: null }))).toEqual({ tipo: 'diaria', pessoa: p(3, 'Lucas Santana') });
  });
  it('legenda sem nome de diarista ou valor da mensalidade: decide como antes', () => {
    expect(decidirComprovante(e({ remetente: 'Ana', legenda: 'toma ai' }))).toEqual({ tipo: 'mensalidade', pessoa: p(2, 'Ana') });
    expect(decidirComprovante(e({ remetente: 'Ana', legenda: 'Davi', valor: 44 }))).toEqual({ tipo: 'mensalidade', pessoa: p(2, 'Ana') });
  });
});
