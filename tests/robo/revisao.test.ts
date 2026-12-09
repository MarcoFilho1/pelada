import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { avisoDaRevisao, avisoDoMerge, CaixaDaRevisao, ehPodeMergear, lerDecisao, type ResultadoDaRevisao } from '@/robo/revisao';

const AGORA = new Date('2026-11-24T23:30:00-03:00');
const pasta = () => mkdtempSync(join(tmpdir(), 'revisao-'));
const gravar = (p: string, nome: string, v: unknown) => writeFileSync(join(p, nome), typeof v === 'string' ? v : JSON.stringify(v));
const COM_PR: ResultadoDaRevisao = {
  quando: '2026-11-24T23:20:00-03:00',
  status: 'pr',
  pr: 70,
  url: 'https://github.com/x/y/pull/70',
  problemas: [
    { vi: 'O aviso saiu em bloco.', corrigi: 'Agora sai em partes.' },
    { vi: 'Ignorou o Silvio.', corrigi: 'Acha pelo começo do nome.' },
  ],
};

describe('problema que espera decisão', () => {
  it('não diz que já arrumou e conta como decidir', () => {
    const [texto] = avisoDaRevisao({ ...COM_PR, problemas: [COM_PR.problemas![0], { vi: 'ignorei quem me citou', corrigi: 'isso precisa da tua decisão: quer que eu responda?' }] }, AGORA);
    expect(texto).toBe(
      'Revisei as conversas de hoje e arrumei 1 coisa:\n• Agora sai em partes\n\nPrecisa da tua decisão (responde *decisão:* e o que tu quer):\n• quer que eu responda?\n\nPra pôr no ar, responde *pode mergear* (https://github.com/x/y/pull/70)',
    );
    expect(avisoDaRevisao(COM_PR, AGORA).join()).not.toContain('decisão');
  });
  it('lê a decisão do dono', () => {
    expect(lerDecisao('Decisão: sim, mas sem spam')).toBe('sim, mas sem spam');
    expect(lerDecisao('decisao - não')).toBe('não');
    expect(lerDecisao('decisão do jogo')).toBeNull();
    expect(lerDecisao('decisão:')).toBeNull();
  });
});

describe('ehPodeMergear', () => {
  it.each(['pode mergear', 'Pode mergear', 'pode   mergear!', ' PODE MERGEAR. '])('"%s" → sim', (t) => expect(ehPodeMergear(t)).toBe(true));
  it.each(['pode mergear o 3?', 'mergear', 'não pode mergear', ''])('"%s" → não', (t) => expect(ehPodeMergear(t)).toBe(false));
});

describe('avisoDaRevisao', () => {
  const MANHA = new Date('2026-11-25T08:05:00-03:00');
  const Q = '2026-11-24T23:20:00-03:00';
  it('nada a melhorar, e diz o dia certo mesmo quando a revisão virou a noite', () => {
    expect(avisoDaRevisao({ quando: Q, status: 'nada' }, MANHA)).toEqual(['Revisei as conversas de ontem: nada pra arrumar']);
    expect(avisoDaRevisao({ quando: '2026-11-25T00:31:00-03:00', status: 'nada' }, MANHA)[0]).toContain('de ontem');
    expect(avisoDaRevisao({ quando: Q, status: 'nada' }, AGORA)[0]).toContain('de hoje');
    expect(avisoDaRevisao({ quando: Q, status: 'nada' }, new Date('2026-11-28T09:00:00-03:00'))[0]).toContain('do dia 24/11');
    expect(avisoDaRevisao({ quando: '', status: 'nada' }, MANHA)[0]).toContain('de hoje');
  });
  it('falhou: uma mensagem com o motivo', () => {
    expect(avisoDaRevisao({ quando: Q, status: 'falhou', motivo: 'passou de 45 min.' }, MANHA)).toEqual(['Não consegui revisar as conversas de ontem: passou de 45 min']);
  });
  it('com PR: uma mensagem só, uma linha por correção, e o que fazer no fim', () => {
    expect(avisoDaRevisao(COM_PR, MANHA)).toEqual([
      'Revisei as conversas de ontem e arrumei 2 coisas:\n• Agora sai em partes\n• Acha pelo começo do nome\n\nPra pôr no ar, responde *pode mergear* (https://github.com/x/y/pull/70)',
    ]);
  });
  it('com PR de um problema só', () => {
    expect(avisoDaRevisao({ ...COM_PR, problemas: COM_PR.problemas!.slice(0, 1) }, MANHA)).toEqual([
      'Revisei as conversas de ontem e arrumei 1 coisa:\n• Agora sai em partes\n\nPra pôr no ar, responde *pode mergear* (https://github.com/x/y/pull/70)',
    ]);
  });
});

describe('revisão parada esperando o "pode mergear"', () => {
  const ESPERANDO: ResultadoDaRevisao = { quando: '2026-12-09T08:00:00-03:00', status: 'esperando', pr: 183, url: 'https://github.com/x/y/pull/183', desde: '2026-12-04T08:09:00-03:00' };
  it('lembra o dono de quando está parada e de onde está o PR', () => {
    expect(avisoDaRevisao(ESPERANDO, new Date('2026-12-09T08:01:00-03:00'))).toEqual(['Revisão parada desde 04/12: a correção https://github.com/x/y/pull/183 espera o teu *pode mergear*']);
  });
  it('é aceito na caixa e não troca o PR pendente', () => {
    const p = pasta();
    gravar(p, 'pendente.json', COM_PR);
    gravar(p, 'resultado.json', ESPERANDO);
    const c = new CaixaDaRevisao(p, () => AGORA);
    expect(c.novoResultado()).toEqual(ESPERANDO);
    expect(JSON.parse(readFileSync(join(p, 'pendente.json'), 'utf8'))).toEqual(COM_PR);
  });
  it('sem número do PR é ilegível', () => {
    const p = pasta();
    gravar(p, 'resultado.json', { quando: 'x', status: 'esperando' });
    expect(new CaixaDaRevisao(p, () => AGORA).novoResultado()?.status).toBe('falhou');
  });
});

describe('avisoDoMerge', () => {
  it('ok e falhou', () => {
    expect(avisoDoMerge({ quando: '', status: 'ok', pr: 70 })).toEqual(['Correção no ar, já tô usando']);
    expect(avisoDoMerge({ quando: '', status: 'falhou', pr: 70, motivo: 'os testes falharam' })).toEqual(['Não consegui pôr a correção no ar (os testes falharam). Pra tentar de novo, responde *pode mergear*']);
  });
});

describe('CaixaDaRevisao', () => {
  it('sem arquivo, nada novo', () => {
    expect(new CaixaDaRevisao(pasta(), () => AGORA).novoResultado()).toBeNull();
  });

  it('resultado "nada" é consumido e não deixa pendente', () => {
    const p = pasta();
    gravar(p, 'resultado.json', { quando: 'x', status: 'nada' });
    const c = new CaixaDaRevisao(p, () => AGORA);
    expect(c.novoResultado()).toEqual({ quando: 'x', status: 'nada' });
    expect(existsSync(join(p, 'resultado.json'))).toBe(false);
    expect(c.comecarMerge()).toBeNull();
  });

  it('resultado com PR vira pendente', () => {
    const p = pasta();
    gravar(p, 'resultado.json', COM_PR);
    const c = new CaixaDaRevisao(p, () => AGORA);
    expect(c.novoResultado()).toEqual(COM_PR);
    expect(existsSync(join(p, 'resultado.json'))).toBe(false);
    expect(JSON.parse(readFileSync(join(p, 'pendente.json'), 'utf8'))).toEqual(COM_PR);
  });

  it('resultado ilegível ou sem status vira "falhou"', () => {
    for (const lixo of ['{quebrado', { status: 'talvez' }, { status: 'pr' }]) {
      const p = pasta();
      gravar(p, 'resultado.json', lixo);
      const r = new CaixaDaRevisao(p, () => AGORA).novoResultado();
      expect(r?.status).toBe('falhou');
      expect(r?.motivo).toBe('o resultado da revisão veio ilegível');
      expect(existsSync(join(p, 'pendente.json'))).toBe(false);
    }
  });

  it('confirmar devolve o resultado ao arquivo se o aviso não saiu', () => {
    const p = pasta();
    gravar(p, 'resultado.json', { quando: 'x', status: 'nada' });
    const c = new CaixaDaRevisao(p, () => AGORA);
    c.devolverResultado(c.novoResultado()!);
    expect(c.novoResultado()).toEqual({ quando: 'x', status: 'nada' });
  });

  it('comecarMerge: com pendente devolve o PR e passa a "mergeando"', () => {
    const p = pasta();
    gravar(p, 'pendente.json', COM_PR);
    const c = new CaixaDaRevisao(p, () => AGORA);
    expect(c.comecarMerge()).toBe(70);
    expect(existsSync(join(p, 'pendente.json'))).toBe(false);
    expect(existsSync(join(p, 'mergeando.json'))).toBe(true);
    expect(c.comecarMerge()).toBeNull();
  });

  it('resultadoDoMerge: consome merge.json e apaga mergeando', () => {
    const p = pasta();
    gravar(p, 'mergeando.json', { pr: 70, desde: AGORA.toISOString() });
    gravar(p, 'merge.json', { quando: 'y', status: 'ok', pr: 70 });
    const c = new CaixaDaRevisao(p, () => AGORA);
    expect(c.resultadoDoMerge()).toEqual({ quando: 'y', status: 'ok', pr: 70 });
    expect(existsSync(join(p, 'merge.json'))).toBe(false);
    expect(existsSync(join(p, 'mergeando.json'))).toBe(false);
    expect(c.resultadoDoMerge()).toBeNull();
  });

  it('devolverMerge: o aviso do merge que não saiu volta para a próxima volta', () => {
    const p = pasta();
    gravar(p, 'merge.json', { quando: 'y', status: 'ok', pr: 70 });
    const c = new CaixaDaRevisao(p, () => AGORA);
    c.devolverMerge(c.resultadoDoMerge()!);
    expect(c.resultadoDoMerge()).toEqual({ quando: 'y', status: 'ok', pr: 70 });
  });

  it('merge sem resposta: depois de 45 min avisa; antes, espera', () => {
    const p = pasta();
    gravar(p, 'mergeando.json', { pr: 70, desde: new Date(AGORA.getTime() - 10 * 60_000).toISOString() });
    expect(new CaixaDaRevisao(p, () => AGORA).resultadoDoMerge()).toBeNull();
    gravar(p, 'mergeando.json', { pr: 70, desde: new Date(AGORA.getTime() - 46 * 60_000).toISOString() });
    const r = new CaixaDaRevisao(p, () => AGORA).resultadoDoMerge();
    expect(r).toMatchObject({ status: 'falhou', pr: 70, motivo: 'o merge não respondeu em 45 min' });
    expect(existsSync(join(p, 'mergeando.json'))).toBe(false);
  });
});

describe('resumo do dia', () => {
  const r = (vezes: number, achou: number, noAr: number) => avisoDaRevisao({ quando: '2026-12-02T00:00:00Z', status: 'resumo', vezes, achou, noAr }, new Date('2026-12-01T21:01:00-03:00'));
  it('conta as vezes, o que achou e o que está no ar', () => {
    expect(r(6, 2, 1)).toEqual(['Hoje olhei as conversas 6 vezes, achei 2 coisas, 1 já tá no ar e 1 espera o teu *pode mergear*']);
    expect(r(1, 1, 1)).toEqual(['Hoje olhei as conversas 1 vez, achei 1 coisa, 1 já tá no ar']);
    expect(r(3, 2, 0)).toEqual(['Hoje olhei as conversas 3 vezes, achei 2 coisas, 2 esperam o teu *pode mergear*']);
    expect(r(4, 0, 0)).toEqual(['Hoje olhei as conversas 4 vezes e não achei nada pra arrumar']);
    expect(r(0, 0, 0)).toEqual(['Hoje não teve conversa nova pra eu olhar']);
  });
});
