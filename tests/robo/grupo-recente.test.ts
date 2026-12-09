import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CONTEXTO_MAX, CONTEXTO_MIN, GrupoRecente } from '@/robo/grupo-recente';

const T = new Date('2026-12-01T10:00:00-03:00');
const mais = (min: number) => new Date(T.getTime() + min * 60_000);
const fala = (id: string, texto: string, comEle = true, quando = T) => ({ id, quem: 'Gabriel', texto, quando, comEle });

describe('GrupoRecente', () => {
  it('guarda o que ficou sem resposta, sem repetir, e some depois de 24 horas', () => {
    const g = new GrupoRecente();
    g.ouviu(fala('A', 'Bald, quem falta?'), T);
    g.ouviu(fala('A', 'Bald, quem falta?'), T);
    g.ouviu(fala('B', 'boa galera', false), T);
    expect(g.semResposta(T).map((f) => f.texto)).toEqual(['Bald, quem falta?']);
    expect(g.ultimas(T)).toHaveLength(2);
    g.respondeu('A', mais(1));
    expect(g.semResposta(T)).toEqual([]);
    g.ouviu(fala('C', 'Bald?'), T);
    expect(g.semResposta(mais(24 * 60 + 1))).toEqual([]);
  });
  it('a conversa desde a última resposta: sem a mensagem atual, com mínimo, máximo e 12 horas', () => {
    const g = new GrupoRecente();
    g.ouviu(fala('velha', 'isso foi ontem', false, mais(-13 * 60)), T);
    for (let i = 0; i < 30; i++) g.ouviu(fala(`a${i}`, `antes ${i}`, false, mais(i)), mais(i));
    g.ouviu(fala('p', 'Bald, quem vai?', true, mais(31)), mais(31));
    g.respondeu('p', mais(31));
    for (let i = 0; i < 20; i++) g.ouviu(fala(`d${i}`, `depois ${i}`, false, mais(32 + i)), mais(32 + i));
    g.ouviu(fala('agora', 'Bald, e o Pepe?', true, mais(60)), mais(60));
    const desde = g.conversaDesdeAUltimaResposta(mais(60), 'agora').map((f) => f.texto);
    expect(desde).toHaveLength(20);
    expect(desde[0]).toBe('depois 0');
    expect(desde).not.toContain('Bald, e o Pepe?');
    // Respondeu agora há pouco: ainda vê as últimas falas, para não ficar sem contexto.
    g.respondeu('agora', mais(60));
    const logo = g.conversaDesdeAUltimaResposta(mais(61));
    expect(logo).toHaveLength(CONTEXTO_MIN);
    // Conversa enorme: só as últimas, e nada de mais de 12 horas.
    const cheio = new GrupoRecente();
    for (let i = 0; i < 150; i++) cheio.ouviu(fala(`x${i}`, `fala ${i}`, false, mais(i)), mais(i));
    const muitas = cheio.conversaDesdeAUltimaResposta(mais(150));
    expect(muitas).toHaveLength(CONTEXTO_MAX);
    expect(muitas.at(-1)!.texto).toBe('fala 149');
    expect(g.conversaDesdeAUltimaResposta(mais(60)).map((f) => f.texto)).not.toContain('isso foi ontem');
  });

  it('a resposta oferecida só conta quando sai no grupo; se não sair, volta', () => {
    const g = new GrupoRecente();
    g.ouviu(fala('A', 'Bald, quem falta?'), T);
    const n = g.semResposta(T)[0].n;
    g.ofereceu('Gabriel, falta só o Caio\n\nAna, tu tá dentro', [n], T);
    expect(g.semResposta(mais(1))).toEqual([]);
    expect(g.semResposta(mais(1), true)).toHaveLength(1);
    expect(g.semResposta(mais(121))).toHaveLength(1);
    g.saiu('Lista de quarta tá aberta', mais(2));
    expect(g.semResposta(mais(2), true)).toHaveLength(1);
    g.saiu('Gabriel, falta só o Caio Ana, tu tá dentro', mais(3));
    expect(g.semResposta(mais(3), true)).toEqual([]);
  });
  it('sobrevive a reiniciar, e arquivo ruim começa vazio', () => {
    const p = join(mkdtempSync(join(tmpdir(), 'grupo-')), 'g.json');
    new GrupoRecente(p).ouviu(fala('A', 'Bald?'), T);
    expect(new GrupoRecente(p).semResposta(T)).toHaveLength(1);
    writeFileSync(p, 'xx');
    expect(new GrupoRecente(p).semResposta(T)).toEqual([]);
  });
});
