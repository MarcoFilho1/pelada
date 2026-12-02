import { describe, expect, it } from 'vitest';
import { interpretarMensalistas, lerResposta, simNatural } from '@/robo/mensalistas-comandos';

describe('o sim e o não do jeito da pessoa', () => {
  it.each(['Sim, pode enviar', 'sim pode mandar', 'pode mandar sim', 'pode enviar', 'manda aí', 'manda ai mano', 'isso, manda', 'isso mesmo, pode mandar', 'certo, pode enviar', 'ok pode enviar', 'beleza, manda', 'pode sim, envia', 'fechou, manda', 'claro, pode mandar', 'sim por favor', 'bora', 'SIM!!', 'tranquilo, pode enviar', 'ss manda', 'pode abrir sim', 'claro que sim', 'sim, exatamente', 'Exatamente', 'isso, exatamente', 'correto, pode mandar', 'certinho', 'sim, perfeito', 'agora sim, pode mandar', 'pronto, pode enviar', 'então pode mandar'])('"%s" é sim', (t) => {
    expect(lerResposta(t)).toEqual({ tipo: 'sim' });
  });
  it.each(['não manda não', 'não precisa mandar', 'nao envia', 'não, deixa quieto', 'nn precisa', 'não manda isso'])('"%s" é não', (t) => {
    expect(lerResposta(t)).toEqual({ tipo: 'nao' });
  });
  it.each(['sim, mas muda o final', 'sim, mas tira a parte do Pix', 'pode, só troca o valor', 'manda a lista', 'pode tirar o Caio', 'sim?', 'pode mandar?', 'manda 44', 'pode mandar no grupo', 'vamos organizar os mensalistas', 'boa noite', 'exatamente o que?', 'não exatamente', 'exatamente 44', 'sim, exatamente mas tira o Pix', 'manda', 'show', 'boa mano', 'pode tirar ele', 'sim, tira', 'manda pra ele', 'claro que não', 'sim, agora não', 'não, pode mandar', 'bora jogar quarta', 'certo, e a lista', 'não sei', 'não é isso, muda o nome', 'depois manda', 'agora manda', 'agora vamos organizar', 'então tá', 'fala que é 50'])('"%s" não é resposta clara', (t) => {
    expect(simNatural(t)).toBeNull();
  });
  it('o nome que a pergunta citou pode aparecer', () => {
    expect(simNatural('sim, pode mandar pro Pepe', ['Pepe'])).toBe('sim');
    expect(simNatural('sim, pode mandar pro Caio', ['Pepe'])).toBeNull();
    expect(simNatural('não manda pro Pepe', ['Pepe'])).toBe('nao');
    expect(simNatural('manda pra ele', ['Pepe'])).toBe('sim');
    expect(simNatural('manda', ['Pepe'])).toBe('sim');
  });
  it('não engole comandos', () => {
    for (const t of ['abre a mensalidade', 'Caio pagou a mensalidade', 'lembra quem falta', 'mensalistas']) {
      expect(interpretarMensalistas(t)).not.toBeNull();
      expect(simNatural(t)).toBeNull();
    }
  });
});
