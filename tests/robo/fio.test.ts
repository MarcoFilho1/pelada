import { describe, expect, it } from 'vitest';
import { lerAcaoNaPelada, lerNotasQueFaltavam, nomeSugerido } from '@/robo/fio';

describe('o que o organizador quer com a pelada', () => {
  it.each([
    ['cancela a pelada', 'cancelar'],
    ['pode cancelar a pelada de quarta', 'cancelar'],
    ['não vai ter pelada essa semana', 'cancelar'],
    ['a pelada voltou', 'voltar'],
    ['volta a pelada de quarta aí', 'voltar'],
    ['vai ter pelada sim', 'voltar'],
    ['fecha a lista', 'fechar_lista'],
    ['reabre a lista de quarta', 'reabrir_lista'],
  ] as const)('%s', (t, a) => expect(lerAcaoNaPelada(t)).toBe(a));
  it.each(['cancela a pelada?', 'não cancela a pelada', 'vai ter pelada?', 'abre a mensalidade', 'solta a lista', 'cancela o lembrete', 'se chover cancela a pelada'])('"%s" não mexe', (t) => expect(lerAcaoNaPelada(t)).toBeNull());
});

describe('respostas curtas', () => {
  it('nome sugerido', () => {
    expect(nomeSugerido('🤔 Não achei "Cayo". Você quis dizer Caio Lima?')).toBe('Caio Lima');
    expect(nomeSugerido('🤔 Cayo não está na lista.')).toBeNull();
  });
  it('notas que faltavam', () => {
    expect(lerNotasQueFaltavam('2,5', ['Caio'])).toEqual([{ nome: 'Caio', nota: 2.5 }]);
    expect(lerNotasQueFaltavam('3 e 2.5', ['Caio', 'Ana'])).toEqual([{ nome: 'Caio', nota: 3 }, { nome: 'Ana', nota: 2.5 }]);
    expect(lerNotasQueFaltavam('Ana 4, Caio 2', ['Caio', 'Ana'])).toEqual([{ nome: 'Ana', nota: 4 }, { nome: 'Caio', nota: 2 }]);
    for (const t of ['3', 'nove', '9', 'Caio 3']) expect(lerNotasQueFaltavam(t, ['Caio', 'Ana'])).toBeNull();
  });
});
