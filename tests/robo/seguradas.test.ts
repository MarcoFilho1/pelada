import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { MensagemRecebida } from '@/robo/responder';
import { Contadores } from '@/robo/contadores';
import { Seguradas, VALIDADE_DA_SEGURADA_MS } from '@/robo/seguradas';

const T = new Date('2026-12-01T11:37:00-03:00');
const mais = (s: number) => new Date(T.getTime() + s * 1000);
const msg = (id: string, quando: Date, over: Partial<MensagemRecebida> = {}): MensagemRecebida => ({ id, grupoId: 'g@g.us', remetenteTelefone: '5583911110000', remetenteNome: 'Ana', texto: id, mencionaORobo: true, respondeAoRobo: false, quando, ...over });
const arquivo = () => join(mkdtempSync(join(tmpdir(), 'seguradas-')), 's.json');

describe('Seguradas', () => {
  it('saem na ordem em que chegaram, uma do grupo por vez e o privado todo junto', () => {
    const s = new Seguradas();
    s.guardar(msg('tira', mais(5)));
    s.guardar(msg('antes', mais(1)));
    s.guardar(msg('p1', mais(2), { privado: true, grupoId: 'p@s' }));
    s.guardar(msg('p2', mais(9), { privado: true, grupoId: 'p@s' }));
    s.guardar(msg('antes', mais(1)));
    const vezes: string[][] = [];
    for (let v = s.proximas(mais(60)); v.length; v = s.proximas(mais(60))) vezes.push(v.map((m) => m.texto));
    expect(vezes).toEqual([['antes'], ['p1', 'p2'], ['tira']]);
    expect(s.tem).toBe(false);
  });
  it('um reinício não as perde; as velhas não saem; arquivo ruim começa vazio', () => {
    const p = arquivo();
    new Seguradas(p).guardar(msg('oi', T));
    const depois = new Seguradas(p);
    expect(depois.proximas(mais(120)).map((m) => [m.texto, m.quando.getTime()])).toEqual([['oi', T.getTime()]]);
    expect(new Seguradas(p).tem).toBe(false);
    const q = arquivo();
    new Seguradas(q).guardar(msg('velha', T));
    expect(new Seguradas(q).proximas(new Date(T.getTime() + VALIDADE_DA_SEGURADA_MS))).toEqual([]);
    writeFileSync(q, 'xx');
    expect(new Seguradas(q).tem).toBe(false);
  });
});

describe('Contadores', () => {
  it('guardam entre reinícios e aguentam arquivo ruim', () => {
    const p = arquivo();
    new Contadores(p).gravar('bateria', { '15': 1 });
    expect(new Contadores(p).ler('bateria')).toEqual({ '15': 1 });
    writeFileSync(p, '[1');
    expect(new Contadores(p).ler('bateria')).toBeUndefined();
  });
});
