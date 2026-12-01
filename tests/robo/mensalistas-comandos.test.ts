import { describe, expect, it } from 'vitest';
import { interpretarMensalistas as i, lerData, lerDeQuem, lerNomes, lerResposta, querSerMensalista } from '@/robo/mensalistas-comandos';

describe('os 20 comandos aprovados', () => {
  it.each([
    ['mensalistas', { tipo: 'mensalistas' }],
    ['quem falta pagar o mês?', { tipo: 'quem_falta' }],
    ['Caio pagou a mensalidade', { tipo: 'pagou', nomes: ['Caio'], certo: true }],
    ['Caio e João pagaram a mensalidade', { tipo: 'pagou', nomes: ['Caio', 'João'], certo: true }],
    ['Caio não pagou', { tipo: 'nao_pagou', nomes: ['Caio'], certo: false }],
    ['dispensa o Caio este mês', { tipo: 'dispensa', nomes: ['Caio'] }],
    ['abre a mensalidade de dezembro', { tipo: 'abrir' }],
    ['lembra quem falta', { tipo: 'lembrar' }],
    ['não cobra o Caio até sexta', { tipo: 'pausar', nomes: ['Caio'], ate: 'sexta' }],
    ['para de cobrar a mensalidade', { tipo: 'parar' }],
    ['tira o Caio dos mensalistas', { tipo: 'tirar', nomes: ['Caio'] }],
    ['tira quem não pagou', { tipo: 'tirar_devedores' }],
    ['bota o Caio de mensalista', { tipo: 'botar', nomes: ['Caio'] }],
    ['troca o Caio pelo João nos mensalistas', { tipo: 'trocar', sai: 'Caio', entra: 'João' }],
    ['o João quer ser mensalista', { tipo: 'quer', nome: 'João' }],
    ['quem quer ser mensalista?', { tipo: 'interessados' }],
    ['quanto o João paga pra entrar agora?', { tipo: 'quanto' }],
    ['histórico do Caio', { tipo: 'historico', nome: 'Caio' }],
    ['quanto entrou este mês?', { tipo: 'total' }],
    ['desfaz a mensalidade', { tipo: 'desfazer' }],
  ])('%s', (t, esperado) => expect(i(t)).toEqual(esperado));

  it.each([
    ['a mensalidade custa 44', { tipo: 'valor', valor: '44' }],
    ['O valor da mensalidade é R$ 44,00', { tipo: 'valor', valor: 'R$ 44,00' }],
    ['quem recebe o pix é o Fulano de Tal', { tipo: 'recebedor', nome: 'Fulano de Tal' }],
    ['Caio pagou a mensalidade de novembro', { tipo: 'pagou', nomes: ['Caio'], certo: true, mes: 11 }],
    ['Ana, Bia e Caio já pagaram', { tipo: 'pagou', nomes: ['Ana', 'Bia', 'Caio'], certo: false }],
    ['coloca o João e a Ana como mensalistas', { tipo: 'botar', nomes: ['João', 'Ana'] }],
    ['volta a cobrar a mensalidade', { tipo: 'voltar_lembretes' }],
  ])('variação: %s', (t, esperado) => expect(i(t)).toEqual(esperado));
});

describe('o que não é de mensalista segue o caminho normal', () => {
  it.each([
    'o Caio nunca pagou', 'Ana disse que pagou', 'Bia nem pagou a mensalidade', 'João não e Caio pagou', 'João confirmado\nCaio pagou', 'Caio pagou a diária', 'acho que o Caio pagou', 'Caio só pagou', 'Caio hoje pagou',
    'o Caio pagou?', 'Caio não pagou?', 'tira quem não pagou?', 'abre a mensalidade de dezembro?', 'Caio pagou a mensalidade?',
    'tira o Caio', 'remover Caio', 'confirmar João', 'lista', 'desfaz', 'quem pagou?', 'todo mundo pagou', 'todos pagaram', 'ele pagou', 'sim', 'mandar',
    'troca o Caio pelo João', 'bota o João na lista', 'adicionar Caio', 'nota Caio 3,5', 'sortear', 'parar de cobrar', 'quem falta', 'falta confirmar', 'será que o Caio pagou?', 'você não pagou',
  ])('"%s"', (t) => expect(i(t)).toBeNull());
});

describe('respostas', () => {
  it.each(['sim', 'Pode!', 'pode ser', 'ok', 'beleza', 'concordo', '👍', 'Sim, pode'])('sim: %s', (t) => expect(lerResposta(t)).toEqual({ tipo: 'sim' }));
  it.each(['não', 'Nao', 'deixa quieto', 'cancela'])('não: %s', (t) => expect(lerResposta(t)).toEqual({ tipo: 'nao' }));
  it.each([
    ['pode, mas deixa o João quieto', ['João']],
    ['sim, menos a Ana e o Caio', ['Ana', 'Caio']],
    ['pode mas não tira o Silvio', ['Silvio']],
    ['pode, mas só não tira o Silvio', ['Silvio']],
  ])('exceto: %s', (t, nomes) => expect(lerResposta(t)).toEqual({ tipo: 'sim_menos', nomes }));
  it.each(['agora não', 'espera', 'ainda não'])('depois: %s', (t) => expect(lerResposta(t)).toEqual({ tipo: 'depois' }));
  it.each([
    ['pode, mas só tira o João', ['João']],
    ['sim, mas só o João', ['João']],
    ['sim, mas cobra só o João', ['João']],
    ['pode mas tira só a Ana e o Caio', ['Ana', 'Caio']],
  ])('só: %s', (t, nomes) => expect(lerResposta(t)).toEqual({ tipo: 'sim_so', nomes }));
  it.each(['manda', 'show', 'pode, mas tira o João', 'sim?', 'não sei', 'pode ser que sim', 'sim e não', 'quem?', 'não, tira o João'])('incerto: %s', (t) => expect(lerResposta(t)).toBeNull());
  it('de quem é', () => {
    expect(lerDeQuem('é do João')).toEqual({ nome: 'João' });
    expect(lerDeQuem('João Pedro')).toEqual({ nome: 'João Pedro' });
    expect(lerDeQuem('ignora')).toBe('nenhum');
    expect(lerDeQuem('quem sabe?')).toBeNull();
    expect(lerDeQuem('Caio vai hoje')).toBeNull();
  });
});

it('nomes, datas e pedido no grupo', () => {
  expect(lerNomes('o Caio, a Ana e João Pedro')).toEqual(['Caio', 'Ana', 'João Pedro']);
  const seg = new Date('2026-11-30T12:00:00-03:00');
  expect(['sexta', 'segunda', 'amanhã', 'dia 5', '10/12', '31/02', 'logo'].map((d) => lerData(d, seg))).toEqual(['2026-12-04', '2026-12-07', '2026-12-01', '2026-12-05', '2026-12-10', null, null]);
  for (const t of ['me bota de mensalista', 'Me adiciona nos mensalistas', 'quero entrar nos mensalistas de dezembro', 'me coloca na lista de mensalistas', 'vou ser mensalista esse mês']) expect([t, querSerMensalista(t)]).toEqual([t, true]);
  for (const t of ['me bota na lista', 'bota o Caio de mensalista', 'não quero ser mensalista', 'quem é mensalista']) expect([t, querSerMensalista(t)]).toEqual([t, false]);
  expect(['quero ser mensalista', 'Eu quero virar mensalista!', 'quero ser mensalista do Flamengo'].map(querSerMensalista)).toEqual([true, true, false]);
});
