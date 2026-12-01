import { describe, expect, it } from 'vitest';
import { Calma } from '@/robo/calma';

const T = new Date('2026-11-30T19:02:00-03:00');
const mais = (min: number) => new Date(T.getTime() + min * 60_000);

describe('Calma', () => {
  it('depois de conectar, fica de 3 a 8 minutos quieto', () => {
    for (const [r, min] of [[0, 3], [1, 8], [0.4, 5]] as const) {
      const c = new Calma(() => r);
      c.ligou(T, T);
      expect(c.falta(T)).toBe(min * 60_000);
      expect(c.podeAvisar(mais(min - 0.1))).toBe(false);
      expect(c.podeAvisar(mais(min))).toBe(true);
    }
  });
  it('o robô só reiniciou (o WhatsApp está conectado há tempo): fala na hora', () => {
    const c = new Calma(() => 1);
    c.ligou(mais(-60), T);
    expect(c.falta(T)).toBe(0);
  });
  it('não sabe desde quando está conectado, ou o relógio veio do futuro: espera', () => {
    const c = new Calma(() => 0);
    c.ligou(null, T);
    expect(c.falta(T)).toBe(180_000);
    const d = new Calma(() => 0);
    d.ligou(mais(60), T);
    expect(d.falta(T)).toBe(180_000);
  });
  it('queda curta não conta; fora por 10 minutos ou mais, espera de novo', () => {
    const c = new Calma(() => 0);
    c.mudou(false, T);
    c.mudou(false, mais(3));
    c.mudou(true, mais(9));
    expect(c.falta(mais(9))).toBe(0);
    c.mudou(false, mais(20));
    c.mudou(false, mais(25));
    c.mudou(true, mais(30));
    expect(c.falta(mais(30))).toBe(180_000);
    c.mudou(true, mais(31));
    expect(c.falta(mais(33))).toBe(0);
  });
  it('entre um aviso e outro passam de 2 a 5 minutos', () => {
    const c = new Calma(() => 0);
    expect(c.podeAvisar(T)).toBe(true);
    c.avisou(T);
    expect(c.podeAvisar(mais(1.9))).toBe(false);
    expect(c.podeAvisar(mais(2))).toBe(true);
  });
  it('o programa reiniciou há pouco: continua a calma de antes, sem recomeçar', () => {
    const c = new Calma(() => 1);
    c.voltou({ ultimaVez: mais(-2).getTime(), quietoAte: 0 }, T);
    c.ligou(T, T);
    expect(c.falta(T)).toBe(0);
    const d = new Calma(() => 1);
    d.voltou({ ultimaVez: mais(-1).getTime(), quietoAte: mais(4).getTime() }, T);
    d.ligou(T, T);
    expect(d.falta(T)).toBe(4 * 60_000);
    // Só vale uma vez: conectar de novo depois de muito tempo fora volta a esperar.
    d.ligou(mais(60), mais(60));
    expect(d.falta(mais(60))).toBe(8 * 60_000);
  });
  it('fora por 10 minutos ou mais, ou sem saber: a calma inteira', () => {
    for (const antes of [null, { ultimaVez: mais(-10).getTime(), quietoAte: 0 }, { ultimaVez: mais(5).getTime(), quietoAte: 0 }, { ultimaVez: NaN, quietoAte: 0 }]) {
      const c = new Calma(() => 0);
      c.voltou(antes, T);
      c.ligou(T, T);
      expect(c.falta(T)).toBe(180_000);
    }
    const c = new Calma(() => 0);
    expect(c.guardar(T)).toEqual({ ultimaVez: T.getTime(), quietoAte: 0 });
    c.mudou(false, T);
    expect(c.guardar(mais(1))).toBeNull();
  });
});
