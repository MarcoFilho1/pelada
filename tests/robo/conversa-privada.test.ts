import { describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ConversasPrivadas, MAX_DESFAZER, MAX_FALAS, MAX_TEXTO_FALA, VALIDADE_CONVERSA_MS, VALIDADE_DESFAZER_MS } from '@/robo/conversa-privada';

const T0 = new Date('2026-11-16T18:00:00-03:00');
const depois = (ms: number) => new Date(T0.getTime() + ms);
const mudanca = (nome: string) => ({ peladaId: 1, jogadorId: 1, nome, antes: null });

describe('ConversasPrivadas', () => {
  it('guarda pergunta e resposta, separado por organizador', () => {
    const m = new ConversasPrivadas();
    m.registrar('a', 'oi', 'fala!', T0);
    expect(m.historico('a', T0)).toEqual([
      { papel: 'user', texto: '[18:00] oi' },
      { papel: 'assistant', texto: 'fala!' },
    ]);
    expect(m.historico('b', T0)).toEqual([]);
  });

  it('só as últimas falas, cada uma cortada', () => {
    const m = new ConversasPrivadas();
    for (let i = 0; i < 20; i++) m.registrar('a', `p${i}`, `r${i}`, T0);
    const h = m.historico('a', T0);
    expect(h).toHaveLength(MAX_FALAS);
    expect(h[0]).toEqual({ papel: 'user', texto: `[18:00] p${20 - MAX_FALAS / 2}` });
    m.registrar('a', 'x'.repeat(MAX_TEXTO_FALA + 50), 'ok', T0);
    expect(m.historico('a', T0).at(-2)!.texto).toHaveLength(MAX_TEXTO_FALA + '[18:00] '.length);
  });

  it('as falas valem 24 horas; o desfazer, 30 minutos', () => {
    const m = new ConversasPrivadas();
    m.registrar('a', 'oi', 'fala!', T0);
    m.guardarDesfazer('a', [mudanca('Caio')], T0);
    expect(m.historico('a', depois(VALIDADE_CONVERSA_MS - 1))[0].texto).toBe('[16/11 18:00] oi');
    expect(m.historico('a', depois(VALIDADE_CONVERSA_MS))).toEqual([]);
    expect(m.tirarDesfazer('a', depois(VALIDADE_DESFAZER_MS))).toBeNull();
  });

  it('o que o robô mandou sozinho entra; o mesmo número com e sem 55 e 9 é a mesma pessoa', () => {
    const m = new ConversasPrivadas();
    m.registrarRobo('83999990000', ['Posso abrir?', 'Os mensalistas são 3'], T0);
    m.registrar('558399990000', 'pode', 'Abri', T0);
    expect(m.historico('5583999990000', T0).map((f) => f.texto)).toEqual(['Posso abrir?\nOs mensalistas são 3', '[18:00] pode', 'Abri']);
  });

  it('o grupo tem a sua memória: 12 horas, com o nome de quem falou, sem misturar com o privado', () => {
    const m = new ConversasPrivadas();
    m.registrarGrupo('Jonas', 'quem vai?', 'Ana e Bia', T0);
    m.registrar('5583999990000', 'oi', 'fala', T0);
    expect(m.historicoDoGrupo(depois(60_000)).map((f) => f.texto)).toEqual(['[18:00] Jonas: quem vai?', 'Ana e Bia']);
    expect(m.historico('5583999990000', T0)).toHaveLength(2);
    expect(m.historicoDoGrupo(depois(2 * 60 * 60_000))).toHaveLength(2);
    expect(m.historicoDoGrupo(depois(12 * 60 * 60_000))).toEqual([]);
  });

  it('sobrevive ao reinício, sem o telefone inteiro no arquivo; arquivo estragado começa vazio', () => {
    const arquivo = join(mkdtempSync(join(tmpdir(), 'privado-')), 'c.json');
    new ConversasPrivadas(arquivo).registrar('5583999990000', 'oi', 'fala', T0);
    expect(readFileSync(arquivo, 'utf8')).not.toContain('5583');
    expect(new ConversasPrivadas(arquivo).historico('5583999990000', T0)).toHaveLength(2);
    writeFileSync(arquivo, '{');
    expect(new ConversasPrivadas(arquivo).historico('5583999990000', T0)).toEqual([]);
  });

  it('desfazer: da mensagem mais nova para a mais velha, até o limite', () => {
    const m = new ConversasPrivadas();
    for (let i = 0; i < MAX_DESFAZER + 2; i++) m.guardarDesfazer('a', [mudanca(`J${i}`)], T0);
    m.guardarDesfazer('a', [], T0);
    expect(m.tirarDesfazer('a', T0)).toEqual([mudanca(`J${MAX_DESFAZER + 1}`)]);
    let resto = 0;
    while (m.tirarDesfazer('a', T0)) resto++;
    expect(resto).toBe(MAX_DESFAZER - 1);
  });
});
