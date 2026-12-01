import { afterEach, describe, expect, it } from 'vitest';
import { alternarFrases, emMensagensCurtas, variar } from '@/robo/persona';
import { textosDoResumo } from '@/robo/resumo-da-noite';

afterEach(() => alternarFrases(false));

describe('variar', () => {
  it('alterna entre as versões, sem repetir a anterior, e cada frase tem a sua vez', () => {
    alternarFrases(true);
    const vistas = Array.from({ length: 6 }, (_, i) => variar('x', [`a${i}`, `b${i}`, `c${i}`])[0]);
    expect(new Set(vistas.slice(0, 3)).size).toBe(3);
    expect(vistas.slice(3)).toEqual(vistas.slice(0, 3));
    for (let i = 1; i < vistas.length; i++) expect(vistas[i]).not.toBe(vistas[i - 1]);
    expect(variar('y', ['só esta'])).toBe('só esta');
  });
});

describe('emMensagensCurtas', () => {
  it('conversa sai uma mensagem por parágrafo', () => {
    expect(emMensagensCurtas('Um\n\nDois')).toEqual(['Um', 'Dois']);
    expect(emMensagensCurtas('Um')).toEqual(['Um']);
  });
  it('lista ou times no meio: uma mensagem só', () => {
    const lista = 'Fechou, Caio tá confirmado\n\nPelada 11/11\n\n1. Caio\n2. Ana';
    expect(emMensagensCurtas(lista)).toEqual([lista]);
  });
  it('o fecho fixo sai separado do bloco dos times', () => {
    expect(emMensagensCurtas('Sorteei\n\nBranco\n- Ana\n\nGostou?\n\nSe não\n\nAna e Bia\nSó vocês', 'Gostou?\n\nSe não')).toEqual(['Sorteei\n\nBranco\n- Ana', 'Gostou?', 'Se não', 'Ana e Bia\nSó vocês']);
  });
  it('o resumo da noite sai em frases curtas e as tabelas ficam inteiras', () => {
    const l = { jogadorId: 1, nome: 'Ana', gols: 1, assistencias: 0, vitorias: 0, empates: 0, derrotas: 0, pontos: 0, jogos: 1 } as unknown as Parameters<typeof textosDoResumo>[0][number];
    const [noite, tabela] = textosDoResumo([l], [l]);
    expect(emMensagensCurtas(noite)).toEqual(['Acabou, os destaques de hoje', 'Ana fez 1 gol']);
    expect(emMensagensCurtas(tabela)).toEqual([tabela]);
  });
});
