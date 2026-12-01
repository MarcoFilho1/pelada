import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { GrupoRecente } from '@/robo/grupo-recente';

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
