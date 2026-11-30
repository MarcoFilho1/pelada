import { describe, expect, it } from 'vitest';
import { apelidoDoEnv, chamouPeloApelido } from '@/robo/chamado';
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
    ['Bald?', 'Bald?'],
  ])('"%s"', (t, esperado) => expect(chamouPeloApelido(t, 'Bald')).toBe(esperado));

  it.each(['o gol do Bald foi lindo', 'balde de água', 'Baldinho chegou', 'baldear', 'calvinho, confirma', 'acho que o Bald sabe', 'pede pro Bald', '', 'Balde, lista'])('"%s" não chama', (t) => expect(chamouPeloApelido(t, 'Bald')).toBeNull());

  it('só o apelido não manda a lista; o comando depois dele vale', () => {
    expect(interpretar(chamouPeloApelido('Bald', 'Bald')!).tipo).toBe('pergunta');
    expect(interpretar(chamouPeloApelido('Bald, lista', 'Bald')!)).toEqual({ tipo: 'lista' });
    expect(interpretar(chamouPeloApelido('Bald, confirmar Ana', 'Bald')!)).toMatchObject({ tipo: 'confirmar', nome: 'Ana' });
  });

  it('apelido configurável e desligável', () => {
    expect([{}, { ROBO_CHAMADO: ' Zé (o robô) ' }, { ROBO_CHAMADO: '0' }].map(apelidoDoEnv)).toEqual(['Bald', 'Zé (o robô)', null]);
    expect(chamouPeloApelido('Bald, lista', null)).toBeNull();
    expect(chamouPeloApelido('Zé (o robô) lista', 'Zé (o robô)')).toBe('lista');
  });
});
