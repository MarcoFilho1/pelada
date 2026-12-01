import { describe, expect, it } from 'vitest';
import { textoMensalistas } from '@/domain/copiarMensalistas';

describe('textoMensalistas', () => {
  it('a mesma forma da lista de presença: cabeçalho, 16 vagas e quem quer entrar', () => {
    const t = textoMensalistas({ mes: 'dezembro', complemento: 'R$ 44 até quarta, 02/12', linhas: [{ nome: 'Ana', situacao: 'paga' }, { nome: 'Bia', situacao: 'aberta' }, { nome: 'Caio', situacao: 'dispensada' }], interessados: ['Davi', 'Zeca'] }).split('\n');
    expect(t.slice(0, 6)).toEqual(['Mensalistas de dezembro - R$ 44 até quarta, 02/12', '', '1. Ana ✅', '2. Bia ⏳', '3. Caio (não paga)', '4.']);
    expect(t.slice(-5)).toEqual(['16.', '', 'Interessados pra mensalista', '1. Davi', '2. Zeca']);
  });
  it('sem a mensalidade aberta, só os nomes; mais gente que vagas, ninguém some', () => {
    const t = textoMensalistas({ mes: 'janeiro', linhas: Array.from({ length: 17 }, (_, i) => ({ nome: `J${i + 1}`, situacao: null })), interessados: [] });
    expect(t.startsWith('Mensalistas de janeiro\n\n1. J1\n')).toBe(true);
    expect(t).toContain('\n17. J17\n\nInteressados pra mensalista\n1.');
  });
});
