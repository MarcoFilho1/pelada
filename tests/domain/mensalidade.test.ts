import { describe, expect, it } from 'vitest';
import { lerValor, mesDaVez, primeiraQuarta, quartasDoMes, reais, valorProporcional, vencimentoDe } from '@/domain/mensalidade';

const em = (s: string) => new Date(`${s}-03:00`);

describe('mês da mensalidade', () => {
  it('quartas e vencimento', () => {
    expect(quartasDoMes('2026-12')).toEqual(['2026-12-02', '2026-12-09', '2026-12-16', '2026-12-23', '2026-12-30']);
    expect(quartasDoMes('2027-02')).toHaveLength(4);
    expect(primeiraQuarta('2027-01')).toBe('2027-01-06');
    expect(vencimentoDe('2026-12', em('2026-11-30T12:00:00'))).toBe('2026-12-02');
    expect(vencimentoDe('2026-12', em('2026-12-04T12:00:00'))).toBe('2026-12-04');
  });
  it('o mês da vez vira depois da última quarta', () => {
    expect(mesDaVez(em('2026-11-30T12:00:00'))).toBe('2026-12');
    expect(mesDaVez(em('2026-12-30T21:00:00'))).toBe('2026-12');
    expect(mesDaVez(em('2026-12-31T10:00:00'))).toBe('2027-01');
  });
});

describe('valor', () => {
  it('o mês inteiro custa o mesmo com 4 ou 5 quartas', () => {
    expect(valorProporcional(4400, '2026-12', em('2026-12-02T20:00:00'))).toBe(4400);
    expect(valorProporcional(4400, '2027-01', em('2027-01-01T10:00:00'))).toBe(4400);
  });
  it('depois da primeira quarta, só as que faltam', () => {
    expect(valorProporcional(4400, '2026-12', em('2026-12-03T10:00:00'))).toBe(3520);
    expect(valorProporcional(4400, '2027-01', em('2027-01-07T10:00:00'))).toBe(3300);
    expect(valorProporcional(4400, '2026-12', em('2026-12-30T21:00:00'))).toBe(0);
  });
  it('texto', () => {
    expect([4400, 3520, 5, 880].map(reais)).toEqual(['R$ 44', 'R$ 35,20', 'R$ 0,05', 'R$ 8,80']);
    expect(['44', 'R$ 44,00', '44.5', '44 reais', '0', 'abc', '99999'].map(lerValor)).toEqual([4400, 4400, 4450, 4400, null, null, null]);
  });
});
