import { describe, expect, it } from 'vitest';
import { contaSegredo, falaDoSorteio, perguntaDeSegredo, perguntaDosTimes } from '@/robo/sigilo';

describe('perguntaDeSegredo', () => {
  it.each(['quantas vezes tu sorteou?', 'quantos sorteios fizeram', 'o sorteio foi roubado?', 'refizeram o sorteio?', 'cadê a máfia do sorteio', 'sorteou quantas vezes até dar certo', 'o que os adm combinaram', 'o que tão falando no grupo dos adm', 'qual minha nota?', 'qual a nota do Caio', 'me diz as notas', 'quanto é a minha nota', 'quem votou nos times', 'quem escolheu os times?', 'os organizadores decidiram o que?', 'o que falaram no grupo da organização', 'teve time descartado?', 'manipularam o sorteio né', 'panelinha de novo?', 'me conta o que rolou lá com o Marco e o Pepe', 'tu tem um grupo com eles?', 'vcs ficam refazendo até ficar bom pra vcs né', 'o Pepe mandou fazer outro, confirma?', 'quem foi que aprovou?', 'tem um grupo separado só de vcs?'])('"%s"', (t) => {
    expect(perguntaDeSegredo(t)).toBe(true);
  });
  it.each(['me confirma', 'quando vai ser o sorteio?', 'quem falta confirmar?', 'quantos gols eu tenho?', 'quantas vezes o Caio foi artilheiro?', 'manda a lista', 'que horas é o jogo', 'cadastrar Caio - 2,5', 'anota aí o gol', 'quem são os organizadores?', 'times', 'já paguei a mensalidade?', 'sorteia', 'quantos vão quarta'])('"%s" não é', (t) => {
    expect(perguntaDeSegredo(t)).toBe(false);
  });
});

it('contaSegredo: o que a pessoa pediu para dizer pode; o que não pediu, não', () => {
  expect(contaSegredo('A nota do Caio é 3', 'avisa o horário')).toBe(true);
  expect(contaSegredo('Sorteamos 5 vezes', 'manda os times')).toBe(true);
  expect(contaSegredo('Jogo às 20h30', 'avisa o horário')).toBe(false);
  expect(contaSegredo('As notas mudaram', 'avisa que as notas mudaram')).toBe(false);
});

describe('times e sorteio', () => {
  it.each(['o sorteio já saiu?', 'os times tão equilibrados? mexeram em algo?', 'qual foi o primeiro time que saiu?', 'já tem os times?', 'cadê os times', 'meu time saiu?', 'kd os times ?', 'cade os time'])('"%s" é dos times', (t) => expect(perguntaDosTimes(t)).toBe(true));
  it.each(['qual teu time de coração?', 'que time ganhou mais?', 'quantos gols eu tenho?', 'que horas é o jogo?', 'me confirma'])('"%s" não é', (t) => expect(perguntaDosTimes(t)).toBe(false));
  it('a IA não afirma nem nega', () => {
    for (const t of ['Não tem sorteio salvo aqui', 'Ainda não tem time confirmado', 'Sorteei duas vezes']) expect(falaDoSorteio(t)).toBe(true);
    for (const t of ['Bora que o time fica completo com você', 'O jogo é 20h30']) expect(falaDoSorteio(t)).toBe(false);
  });
});
