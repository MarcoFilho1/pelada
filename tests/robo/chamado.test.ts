import { describe, expect, it } from 'vitest';
import { APELIDOS_PADRAO, apelidosDoRobo, chamouPeloApelido } from '@/robo/chamado';
import { interpretar } from '@/robo/comandos';

describe('chamar pelo apelido', () => {
  it.each([
    ['Bald, me confirma na pelada', 'me confirma na pelada'],
    ['bald lista', 'lista'],
    ['BALD: quem falta confirmar?', 'quem falta confirmar?'],
    ['ei Bald, confirmar eu', 'confirmar eu'],
    ['Fala, bald! times', 'times'],
    ['@Bald ranking', 'ranking'],
    ['Bald Ball, quero ser mensalista', 'quero ser mensalista'],
    ['Bald\nconfirmar Ana', 'confirmar Ana'],
    ['Baldinho, me confirma na pelada', 'me confirma na pelada'],
    ['ei baldinho lista', 'lista'],
    ['Baldinho', 'Baldinho'],
    ['Bald?', 'Bald?'],
    ['Pode me confirmar baldinho', 'Pode me confirmar'],
    ['me confirma, Bald', 'me confirma'],
    ['quem falta confirmar, baldinho?', 'quem falta confirmar?'],
    ['Tira o Caio aí Baldinho!!', 'Tira o Caio aí'],
    ['lista bald por favor', 'lista'],
    // Uma aspa ou um ponto que escapou antes do apelido não tira o chamado (03/12: o pedido ficou sem resposta).
    ['"bald, carlos pagou a mensal', 'carlos pagou a mensal'],
    ["'Bald lista", 'lista'],
    ['. baldinho, times', 'times'],
  ])('"%s"', (t, esperado) => expect(chamouPeloApelido(t, APELIDOS_PADRAO)).toBe(esperado));

  it.each(['o gol do Bald foi lindo', 'balde de água', 'cadê o Baldinho', 'Baldinhos, lista', 'baldear', 'calvinho, confirma', 'acho que o Bald sabe', 'pede pro Bald', 'quem é esse baldinho', 'boa noite pro Bald e baldinho', 'kkkk culpa do baldinho', 'eu e o Bald', 'tô com o Bald', '', 'Balde, lista'])('"%s" não chama', (t) => expect(chamouPeloApelido(t, APELIDOS_PADRAO)).toBeNull());

  it('só o apelido não manda a lista; o comando depois dele vale', () => {
    expect(interpretar(chamouPeloApelido('Bald', APELIDOS_PADRAO)!).tipo).toBe('pergunta');
    expect(interpretar(chamouPeloApelido('Bald, lista', APELIDOS_PADRAO)!)).toEqual({ tipo: 'lista' });
    expect(interpretar(chamouPeloApelido('Bald, confirmar Ana', APELIDOS_PADRAO)!)).toMatchObject({ tipo: 'confirmar', nome: 'Ana' });
  });

  it('apelido configurável e desligável', () => {
    expect([{}, { ROBO_CHAMADO: ' Zé (o robô) ' }, { ROBO_CHAMADO: '0' }].map(apelidosDoRobo)).toEqual([['Bald', 'Baldinho'], ['Zé (o robô)'], []]);
    expect(chamouPeloApelido('Bald, lista', [])).toBeNull();
    expect(chamouPeloApelido('Zé (o robô) lista', ['Zé (o robô)'])).toBe('lista');
  });
});
