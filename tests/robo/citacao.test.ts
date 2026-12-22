import { describe, expect, it } from 'vitest';
import { citacaoPedeResposta, Ditas, ehPerguntaOuPedido, ehSoReacao, respondeSeVai } from '@/robo/citacao';

const LISTA = 'Tá assim pra quarta, 11/11\n\nPelada 11/11\n\n1. Ana (M)\n2. Bia (D)';
const PIX = 'R$ 12,00 no Pix chave@exemplo.com';
const FALA = 'Hoje o Caio tá inspirado';

describe('quem cita o robô', () => {
  it.each(['kkkk', 'KKKKKK 😂', '👍', 'valeu', 'vlw mano', 'ok', 'boa!', 'hahaha', 'rsrs', 'beleza, valeu', ''])('"%s" é só reação', (t) => {
    expect(ehSoReacao(t)).toBe(true);
    for (const citou of [LISTA, PIX, FALA, undefined]) expect(citacaoPedeResposta(t, citou)).toBe(false);
  });
  it.each(['tu errou feio', 'esse cara joga nada', 'e o Jonas ali?'])('"%s" citando uma fala dele: responde', (t) => {
    expect(citacaoPedeResposta(t, FALA)).toBe(true);
  });
  it.each(['tá cheio hein', 'essa pelada promete', 'paguei em dinheiro', 'me tira do sério esse robô', 'eu não pedi pra me tirar', 'não me confirma'])('"%s" citando a lista, o Pix ou algo que ele não lembra: fica quieto', (t) => {
    for (const citou of [LISTA, PIX, undefined]) expect(citacaoPedeResposta(t, citou)).toBe(false);
  });
  it.each(['quem falta?', 'quanto é a diária', 'vou', 'não vou', 'eu vou sim', 'me confirma', 'confirma o Caio', 'lista', 'manda a lista de novo', 'tira o Caio'])('"%s" é pergunta ou pedido: responde sempre', (t) => {
    expect(ehPerguntaOuPedido(t)).toBe(true);
    for (const citou of [LISTA, PIX, undefined]) expect(citacaoPedeResposta(t, citou)).toBe(true);
  });
  it.each(['Adicione o Caio na lista', 'coloque o Caio', 'bote o Caio na lista', 'ponha o Caio', 'tire o Caio', 'remova o Caio', 'confirme o Caio', 'mande a lista'])('"%s" (pedido do jeito formal) citando a lista: responde', (t) => {
    expect(ehPerguntaOuPedido(t)).toBe(true);
    for (const citou of [LISTA, PIX, undefined]) expect(citacaoPedeResposta(t, citou)).toBe(true);
  });
  it.each(['Retira Caio', 'retire o Caio da lista', 'retirar o Caio'])('"%s" (retirar alguém) citando a lista: responde', (t) => {
    expect(ehPerguntaOuPedido(t)).toBe(true);
    for (const citou of [LISTA, PIX, undefined]) expect(citacaoPedeResposta(t, citou)).toBe(true);
  });
  it.each(['Beto nao vai, remove ele', 'o Caio desistiu. tira ele', 'Dudu vai sim, confirma ele aí', 'Confirms o Caio na lista', 'confirmaa o Caio'])('"%s" (pedido depois do aviso ou com erro de digitação) citando a lista: responde', (t) => {
    expect(ehPerguntaOuPedido(t)).toBe(true);
    for (const citou of [LISTA, PIX, undefined]) expect(citacaoPedeResposta(t, citou)).toBe(true);
  });
  it.each(['o Caio confirmou, show', 'ele tirou onda ontem', 'cara, isso me tira do sério'])('"%s" citando a lista: comentário, fica quieto', (t) => {
    for (const citou of [LISTA, PIX, undefined]) expect(citacaoPedeResposta(t, citou)).toBe(false);
  });
  it.each(['Essa semana to out', 'tô out', 'nessa quarta tô fora', 'essa semana não vou', 'to out essa semana'])('"%s" (diz que não vai) citando a lista: responde', (t) => {
    expect(ehPerguntaOuPedido(t)).toBe(true);
    for (const citou of [LISTA, `Bia, vc vai quarta?\n\n${LISTA}`, undefined]) expect(citacaoPedeResposta(t, citou)).toBe(true);
  });
  it.each(['essa semana tá corrida', 'to out de grana kkk'])('"%s" citando a lista: comentário, fica quieto', (t) => {
    expect(citacaoPedeResposta(t, LISTA)).toBe(false);
  });
  it('"sim" e "vou" só valem como presença se ele perguntou se a pessoa vai', () => {
    const pendentes = `Bia, vc vai quarta?\n\n${LISTA}`;
    for (const t of ['sim', 'Vou!', 'não', 'to dentro']) expect(respondeSeVai(t, pendentes)).toBe(true);
    expect(respondeSeVai('sim', LISTA)).toBe(false);
    expect(respondeSeVai('sim', undefined)).toBe(false);
    expect(citacaoPedeResposta('sim', pendentes)).toBe(true);
    expect(citacaoPedeResposta('sim', LISTA)).toBe(false);
    for (const v of ['Falta só Bia dizer se vai', 'Cadê Bia? Vai ou não vai', 'Bia, vc tem 2 horas pra confirmar e não perder a vaga']) expect(respondeSeVai('vou', `${v}\n\n${LISTA}`)).toBe(true);
  });
});

describe('Ditas', () => {
  it('guarda cada parte com o seu texto e esquece as mais velhas', () => {
    const d = new Ditas(2);
    d.guardar(['a', 'b'], ['um', 'dois']);
    expect(d.texto('b')).toBe('dois');
    d.guardar(['c'], ['três']);
    expect(d.texto('a')).toBeUndefined();
    expect(d.texto('c')).toBe('três');
    d.guardar(['x', 'y'], ['um texto que o gateway partiu']);
    expect(d.texto('y')).toBe('um texto que o gateway partiu');
    expect(d.texto(undefined)).toBeUndefined();
  });
});
