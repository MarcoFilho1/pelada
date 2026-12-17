import { describe, expect, it } from 'vitest';
import { citacaoPedeResposta } from '@/robo/citacao';

// O robô perguntou algo ("Tirar o Beto de novo?") e a pessoa respondeu citando, com uma palavra só.
describe('resposta curta a uma pergunta do robô', () => {
  const PERGUNTAS = ['Tirar o Beto de novo, Dudu?', 'Ou é outro nome? Fala qual que eu tiro.', 'Quer que eu ponha você na lista?'];
  it.each(['Isso', 'isso mesmo', 'sim', 'Pode', 'pode sim', 's', 'ss', 'não', 'nao, deixa', 'exato', 'esse mesmo'])('"%s" responde à pergunta', (t) => {
    for (const citou of PERGUNTAS) expect(citacaoPedeResposta(t, citou)).toBe(true);
  });
  it.each(['Sim boy', 'pode, boy', 'não cara', 'isso Baldinho', 'sim por favor'])('"%s": chamar o robô de algum jeito não apaga a resposta', (t) => {
    for (const citou of PERGUNTAS) expect(citacaoPedeResposta(t, citou)).toBe(true);
  });
  it.each(['kkkk','valeu', '👍', 'boa'])('"%s" é só reação: fica quieto', (t) => {
    for (const citou of PERGUNTAS) expect(citacaoPedeResposta(t, citou)).toBe(false);
  });
  it('sem pergunta na mensagem citada, "isso" continua sendo só reação', () => {
    expect(citacaoPedeResposta('isso', 'Beto tá fora (pedido por Beto)')).toBe(false);
  });
  it('citando a lista, "isso" continua quieto', () => {
    expect(citacaoPedeResposta('isso', 'Pelada 09/12 - 20:30-22:30\n\n1. Beto (M) ✅\n2.\n\nQuem falta?')).toBe(false);
  });
});
