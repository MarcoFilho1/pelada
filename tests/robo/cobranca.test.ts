import { describe, expect, it } from 'vitest';
import {
  ESPERA_AVISO_DONO_MS,
  casarDiarista,
  cobrancaAtiva,
  comprovanteJaGuardado,
  horaDeAvisarDono,
  novaCobranca,
  prazoDaCobranca,
  proximaManha,
  registrarPagamento,
  textoDoLembrete,
  textoParaODono,
  semDonoAvisados,
  MAX_ANALISES,
  analisadasHoje,
  aposLembrar,
  contarAnalise,
  horaDoLembreteDiario,
  marcarTodos,
  quemFalta,
  semLembretes,
  semPerdoado,
  resumoDaDiaria,
  textoDoLembreteDiario,
} from '@/robo/cobranca';

const DIARISTAS = [
  { jogadorId: 1, nome: 'Caio' },
  { jogadorId: 2, nome: 'João Pedro' },
  { jogadorId: 3, nome: 'João Victor' },
  { jogadorId: 4, nome: 'Renan' },
];
const c0 = () => novaCobranca('2026-11-25', DIARISTAS);
const t = (iso: string) => new Date(iso);

describe('cobrança do Pix', () => {
  it('lembrete com nomes, valor e chave', () => {
    expect(textoDoLembrete(DIARISTAS.slice(0, 2), { valor: '15,00', chave: 'pix@exemplo.com' })).toBe(
      'Caio e João Pedro, hoje foi diária\n\nR$ 15,00 no Pix pix@exemplo.com\n\nManda o comprovante aqui quando pagar',
    );
    expect(textoDoLembrete(DIARISTAS.slice(0, 1), { valor: '15,00', chave: 'pix@exemplo.com' }, true)).toContain('ontem foi diária');
  });

  it('comprovante vale até as 23:00 do dia seguinte', () => {
    expect(prazoDaCobranca('2026-11-25').toISOString()).toBe('2026-12-02T02:00:00.000Z');
    expect(cobrancaAtiva(c0(), t('2026-12-01T22:59:00-03:00'))).toBe(true);
    expect(cobrancaAtiva(c0(), t('2026-12-01T23:00:00-03:00'))).toBe(false);
    // Uma cobrança gravada com o prazo antigo (até o dia seguinte) também ganha os dias a mais.
    expect(cobrancaAtiva({ ...c0(), ate: '2026-11-27T02:00:00.000Z' }, t('2026-11-28T12:00:00-03:00'))).toBe(true);
    expect(cobrancaAtiva(null, t('2026-11-26T12:00:00-03:00'))).toBe(false);
  });

  it('casa o diarista: nome inteiro no comprovante, ou primeiro nome único', () => {
    const c = c0();
    expect(casarDiarista(c, [null, 'JOAO PEDRO DA SILVA'])?.jogadorId).toBe(2);
    expect(casarDiarista(c, ['Caio Lima'])?.jogadorId).toBe(1);
    expect(casarDiarista(c, ['renan 🔥'])?.jogadorId).toBe(4);
    // "João" sozinho: dois diaristas, ninguém (melhor perguntar ao dono).
    expect(casarDiarista(c, ['João'])).toBeNull();
    // O primeiro candidato não casa; o segundo (pagador no comprovante) sim.
    expect(casarDiarista(c, ['Jão', 'João Victor Alves'])?.jogadorId).toBe(3);
    expect(casarDiarista(c, ['Fulano'])).toBeNull();
  });

  it('pagamentos agrupam o aviso ao dono: o primeiro espera os próximos', () => {
    const now = t('2026-11-25T22:50:00-03:00');
    let c = registrarPagamento(c0(), { jogadorId: 1, nome: 'Caio', quando: now.toISOString(), mensagemId: 'A' }, now);
    expect(c.avisarDonoEm).toBe(new Date(now.getTime() + ESPERA_AVISO_DONO_MS).toISOString());
    const depois = new Date(now.getTime() + 60_000);
    c = registrarPagamento(c, { jogadorId: 2, nome: 'João Pedro', quando: depois.toISOString(), mensagemId: 'B' }, depois);
    expect(c.avisarDonoEm).toBe(new Date(now.getTime() + ESPERA_AVISO_DONO_MS).toISOString());
    expect(horaDeAvisarDono(c, depois)).toBe(false);
    expect(horaDeAvisarDono(c, new Date(now.getTime() + ESPERA_AVISO_DONO_MS))).toBe(true);
    c = registrarPagamento(c, { jogadorId: null, nome: 'Zé do Zap', quando: depois.toISOString(), mensagemId: 'C', pagador: 'JOSE SANTOS' }, depois);
    expect(textoParaODono(c)).toBe(
      'Do Pix de 25/11, já pagaram Caio e João Pedro\n\nFalta João Victor e Renan\n\nChegou um comprovante de Zé do Zap (no comprovante: JOSE SANTOS) e não sei quem é',
    );
  });

  it('o mesmo comprovante chegando de novo (mesma mensagem) não vira dois comprovantes sem dono', () => {
    const now = t('2026-11-25T22:50:00-03:00');
    const zeca = { jogadorId: null, nome: 'Zeca', quando: now.toISOString(), mensagemId: 'MSG1', pagador: 'JOSE CARLOS' };
    let c = registrarPagamento(c0(), zeca, now);
    expect(comprovanteJaGuardado(c, 'MSG1')).toBe(true);
    expect(comprovanteJaGuardado(c, 'MSG2')).toBe(false);
    c = registrarPagamento(c, zeca, new Date(now.getTime() + 30_000));
    expect(c.pagos).toHaveLength(1);
    expect(textoParaODono(c)).toContain('Chegou um comprovante de Zeca (no comprovante: JOSE CARLOS) e não sei quem é');
    // Outra mensagem da mesma pessoa (pagou por dois) continua contando.
    c = registrarPagamento(c, { ...zeca, mensagemId: 'MSG2' }, now);
    expect(c.pagos).toHaveLength(2);
    // As marcações na mão dividem o mesmo id: nenhuma delas é "repetida".
    c = registrarPagamento(c, { jogadorId: 1, nome: 'Caio', quando: '', mensagemId: 'manual' }, now);
    c = registrarPagamento(c, { jogadorId: 2, nome: 'João Pedro', quando: '', mensagemId: 'manual' }, now);
    expect(comprovanteJaGuardado(c, 'manual')).toBe(false);
    expect(c.pagos).toHaveLength(4);
  });

  it('todo mundo pagou', () => {
    let c = novaCobranca('2026-11-25', DIARISTAS.slice(0, 1));
    c = registrarPagamento(c, { jogadorId: 1, nome: 'Caio', quando: '', mensagemId: 'A' }, t('2026-11-25T23:00:00Z'));
    expect(textoParaODono(c)).toBe('Do Pix de 25/11 todo mundo pagou');
  });

  it('de madrugada, o aviso fica para as 07:05', () => {
    expect(proximaManha(t('2026-11-25T22:50:00-03:00')).toISOString()).toBe('2026-11-26T10:05:00.000Z');
    expect(proximaManha(t('2026-11-26T03:00:00-03:00')).toISOString()).toBe('2026-11-26T10:05:00.000Z');
  });
});

describe('lembrete diário do Pix', () => {
  const PIX = { valor: '15,00', chave: 'pix@exemplo.com' };
  const paga = (c: ReturnType<typeof c0>, id: number) =>
    registrarPagamento(c, { jogadorId: id, nome: 'x', quando: '2026-11-25T23:00:00-03:00', mensagemId: `m${id}` }, t('2026-11-25T23:00:00-03:00'));

  it('sai de 3 em 3 horas, do dia seguinte em diante, entre 9h e 20h', () => {
    const c = c0();
    expect(horaDoLembreteDiario(c, t('2026-11-25T23:30:00-03:00'))).toBe(false); // a noite da pelada já teve o lembrete
    expect(horaDoLembreteDiario(c, t('2026-11-26T08:59:00-03:00'))).toBe(false);
    expect(horaDoLembreteDiario(c, t('2026-11-26T09:00:00-03:00'))).toBe(true);
    expect(horaDoLembreteDiario(c, t('2026-11-26T19:59:00-03:00'))).toBe(true); // robô fora do ar: sai quando voltar
    expect(horaDoLembreteDiario(c, t('2026-11-26T20:00:00-03:00'))).toBe(false);
    const lembrado = aposLembrar(c, t('2026-11-26T12:00:00-03:00'));
    // De 3 em 3 horas: 9h, 12h, 15h e 18h.
    expect(horaDoLembreteDiario(lembrado, t('2026-11-26T14:59:00-03:00'))).toBe(false);
    expect(horaDoLembreteDiario(lembrado, t('2026-11-26T15:00:00-03:00'))).toBe(true);
    const das18 = aposLembrar(c, t('2026-11-26T18:00:00-03:00'));
    expect(horaDoLembreteDiario(das18, t('2026-11-26T19:59:00-03:00'))).toBe(false);
    expect(horaDoLembreteDiario(das18, t('2026-11-27T08:59:00-03:00'))).toBe(false);
    expect(horaDoLembreteDiario(das18, t('2026-11-27T09:00:00-03:00'))).toBe(true);
    // Gravado antes da hora existir (só o dia): conta como meio-dia.
    const antigo = { ...c, lembradoEm: '2026-11-26' };
    expect(horaDoLembreteDiario(antigo, t('2026-11-26T13:00:00-03:00'))).toBe(false);
    expect(horaDoLembreteDiario(antigo, t('2026-11-26T15:00:00-03:00'))).toBe(true);
    expect(horaDoLembreteDiario(lembrado, t('2026-11-27T12:00:00-03:00'))).toBe(true);
    expect(horaDoLembreteDiario(lembrado, t('2026-12-02T12:00:00-03:00'))).toBe(false); // passou do prazo
    expect(horaDoLembreteDiario(null, t('2026-11-26T12:00:00-03:00'))).toBe(false);
  });

  it('para quando um organizador manda parar, e o comprovante continua valendo', () => {
    const parado = semLembretes(c0());
    expect(horaDoLembreteDiario(parado, t('2026-11-26T12:00:00-03:00'))).toBe(false);
    expect(cobrancaAtiva(parado, t('2026-11-26T12:00:00-03:00'))).toBe(true);
  });

  it('para quando todos pagam; "todos pagaram" marca só quem faltava e avisa o dono', () => {
    const um = paga(c0(), 1);
    const todos = marcarTodos({ ...um, avisarDonoEm: null }, t('2026-11-26T10:00:00-03:00'));
    expect(quemFalta(todos)).toEqual([]);
    expect(todos.pagos).toHaveLength(4);
    expect(todos.pagos.filter((p) => p.mensagemId === 'manual')).toHaveLength(3);
    expect(todos.avisarDonoEm).not.toBeNull();
    expect(horaDoLembreteDiario(todos, t('2026-11-26T12:00:00-03:00'))).toBe(false);
    expect(textoParaODono(todos)).toBe('Do Pix de 25/11 todo mundo pagou');
  });

  it('o texto traz só quem falta', () => {
    const c = paga(paga(c0(), 1), 4);
    expect(textoDoLembreteDiario(c, PIX)).toBe('Da pelada de 25/11 falta João Pedro e João Victor pagar\n\nR$ 15,00 no Pix pix@exemplo.com, manda o comprovante aqui');
    expect(textoDoLembreteDiario(paga(c, 2), PIX)).toContain('falta João Victor');
  });

  it('o teto de imagens olhadas é por dia', () => {
    let c = c0();
    for (let i = 0; i < MAX_ANALISES; i++) c = contarAnalise(c, t('2026-11-25T23:10:00-03:00'));
    expect(analisadasHoje(c, t('2026-11-25T23:50:00-03:00'))).toBe(MAX_ANALISES);
    expect(analisadasHoje(c, t('2026-11-26T09:00:00-03:00'))).toBe(0);
    expect(analisadasHoje(contarAnalise(c, t('2026-11-26T09:00:00-03:00')), t('2026-11-26T10:00:00-03:00'))).toBe(1);
    // Estado antigo, sem o dia: a conta é do dia da pelada.
    expect(analisadasHoje({ ...c0(), analisadas: 7 }, t('2026-11-25T23:10:00-03:00'))).toBe(7);
  });
});

// 03/12: "Chegaram comprovantes de Israel (...) e Israel (...) e não sei quem são" voltava em todo aviso ao dono.
describe('comprovante sem dono no aviso ao dono', () => {
  const now = new Date('2026-12-02T23:33:00-03:00');
  const israel = { jogadorId: null, nome: 'Israel', quando: now.toISOString(), mensagemId: 'M1', pagador: 'ISRAEL LEONEL PEREIRA' };
  const base = () => ({ ...novaCobranca('2026-12-02', [{ jogadorId: 1, nome: 'Lucas Santana' }, { jogadorId: 2, nome: 'Aercio' }]) });

  it('a mesma mensagem guardada duas vezes aparece uma vez só', () => {
    const c = { ...base(), pagos: [israel, { ...israel }] };
    expect(textoParaODono(c)).toContain('Chegou um comprovante de Israel (no comprovante: ISRAEL LEONEL PEREIRA) e não sei quem é');
  });

  it('depois de avisado uma vez, não volta nos próximos avisos', () => {
    const c = semDonoAvisados({ ...base(), pagos: [israel] });
    expect(textoParaODono(c)).not.toContain('não sei quem');
    // Quando um organizador pergunta, ainda aparece.
    expect(textoParaODono(c, { todos: true })).toContain('Chegou um comprovante de Israel');
    const outro = { ...israel, nome: 'Zeca', mensagemId: 'M2', pagador: 'JOSE' };
    expect(textoParaODono({ ...c, pagos: [...c.pagos, outro] })).toContain('Chegou um comprovante de Zeca (no comprovante: JOSE) e não sei quem é');
  });
});

describe('diária tirada por um organizador ("o Renan não foi" → "sim")', () => {
  it('sai da cobrança aberta: o lembrete do grupo não cobra mais a pessoa', () => {
    const c = semPerdoado(c0(), { jogadorId: 4, datas: ['2026-11-25'] })!;
    expect(quemFalta(c).map((d) => d.nome)).toEqual(['Caio', 'João Pedro', 'João Victor']);
    expect(textoDoLembreteDiario(c, { valor: '15,00', chave: 'pix@exemplo.com' })).not.toContain('Renan');
  });
  it('diária de outra pelada não mexe na cobrança aberta', () => {
    expect(quemFalta(semPerdoado(c0(), { jogadorId: 4, datas: ['2026-11-18'] })!)).toHaveLength(4);
  });
});

// Um organizador marcou todos como pagos e, quase uma hora depois, alguém pediu no grupo para "remover a
// cobrança". O robô respondeu que só organizador mexia nisso, sem saber que a cobrança já tinha acabado.
describe('resumoDaDiaria (o que a IA do grupo sabe da diária da última pelada)', () => {
  const agora = t('2026-11-26T12:00:00Z');

  it('sem cobrança, ou com ela vencida: null', () => {
    expect(resumoDaDiaria(null, agora)).toBeNull();
    expect(resumoDaDiaria(c0(), t('2027-01-30T12:00:00Z'))).toBeNull();
  });

  it('aberta: conta quantos faltam, sem dizer os nomes', () => {
    expect(resumoDaDiaria(c0(), agora)).toEqual({ pelada: '25/11', situacao: 'faltam 4 pagar' });
  });

  it('todos marcados como pagos: a cobrança acabou', () => {
    expect(resumoDaDiaria(marcarTodos(c0(), agora), agora)).toEqual({ pelada: '25/11', situacao: 'todos pagaram, não tem mais cobrança' });
  });

  it('lembretes parados por um organizador: diz que parou de cobrar', () => {
    expect(resumoDaDiaria(semLembretes(c0()), agora)).toEqual({ pelada: '25/11', situacao: 'faltam 4 pagar, mas os organizadores mandaram parar de cobrar' });
  });
});
