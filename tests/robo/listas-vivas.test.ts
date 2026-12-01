import { describe, expect, it, vi } from 'vitest';
import { EnvioIncerto } from '@/robo/limite';
import { ListasVivas, listaNoTexto, PODE_EDITAR_MS } from '@/robo/listas-vivas';

const T = new Date('2026-12-01T15:00:00-03:00');
const mais = (min: number) => new Date(T.getTime() + min * 60_000);
const presenca = (...nomes: string[]) => ['Pelada 02/12 - 20:30-22:30', '', ...nomes.map((n, i) => `${i + 1}. ${n} (M) ✅`), '', 'Interessados pra diarista', '1.'].join('\n');
const mensal = (n: string) => `Mensalistas de dezembro - R$ 44 até quarta, 02/12\n\n1. ${n}\n2.\n\nInteressados pra mensalista\n1.`;

function nova(editar = vi.fn(async () => undefined)) {
  let v: unknown;
  const guardado = { ler: <X,>() => v as X, gravar: (_n: string, x: unknown) => void (v = JSON.parse(JSON.stringify(x))) };
  const criar = () => new ListasVivas(guardado, editar, () => {});
  return { l: criar(), criar, editar };
}

describe('listaNoTexto', () => {
  it('acha a lista sozinha ou depois de uma frase; conversa não é lista', () => {
    expect(listaNoTexto(presenca('Ana'))).toEqual({ tipo: 'presenca:02/12', lista: presenca('Ana') });
    expect(listaNoTexto(`Tá assim pra quarta, 02/12\n\n${presenca('Ana')}`)).toEqual({ tipo: 'presenca:02/12', lista: presenca('Ana') });
    expect(listaNoTexto(mensal('Ana'))!.tipo).toBe('mensalistas:dezembro');
    for (const t of ['Ana confirmada', 'Os mensalistas de dezembro são 13', 'Mensalistas de dezembro - R$ 44', 'a Pelada 02/12 - vai ter']) expect(listaNoTexto(t)).toBeNull();
  });
});

describe('ListasVivas', () => {
  it('edita a mesma mensagem, várias vezes, pelo id da original, mesmo depois de reiniciar', async () => {
    const { l, criar, editar } = nova();
    l.saiu('g', ['Ana confirmada', presenca('Ana')], ['m1', 'm2'], T);
    expect(await l.trocar('g', presenca('Ana', 'Bia'), mais(1))).toBe(true);
    expect(await criar().trocar('g', presenca('Ana', 'Bia', 'Caio'), mais(2))).toBe(true);
    expect(editar.mock.calls.map((c) => (c as unknown as string[]).slice(0, 2))).toEqual([['g', 'm2'], ['g', 'm2']]);
  });
  it('lista igual não gasta edição; a mais nova é a que se edita', async () => {
    const { l, editar } = nova();
    l.saiu('g', [presenca('Ana')], ['m1'], T);
    expect(await l.trocar('g', presenca('Ana'), mais(1))).toBe(true);
    expect(editar).not.toHaveBeenCalled();
    l.saiu('g', [`Bora\n\n${presenca('Ana')}`], ['m9'], mais(2));
    await l.trocar('g', presenca('Bia'), mais(3));
    expect((editar.mock.calls as unknown as string[][])[0][1]).toBe('m9');
  });
  it('passou do prazo, outra conversa, outra semana ou outro tipo: manda nova', async () => {
    const { l, editar } = nova();
    l.saiu('g', [presenca('Ana'), mensal('Ana')], ['m1', 'm2'], T);
    expect(await l.trocar('g', presenca('Bia'), new Date(T.getTime() + PODE_EDITAR_MS))).toBe(false);
    expect(await l.trocar('outro', presenca('Bia'), mais(1))).toBe(false);
    expect(await l.trocar('g', presenca('Bia').replace('02/12', '09/12'), mais(1))).toBe(false);
    expect(await l.trocar('g', 'Bia entrou', mais(1))).toBe(false);
    expect(editar).not.toHaveBeenCalled();
    expect(await l.trocar('g', mensal('Bia'), mais(1))).toBe(true);
    expect(l.abertas(mais(1)).map((x) => [x.conversa, x.tipo])).toEqual([['g', 'presenca:02/12'], ['g', 'mensalistas:dezembro']]);
  });
  it('ZapGate que não sabe editar: não tenta de novo; limite passageiro: tenta depois; sem confirmação: conta como editada', async () => {
    const a = nova(vi.fn(async () => Promise.reject(new Error('zapgate recusou (invalid_request): unknown variant `edit`'))));
    a.l.saiu('g', [presenca('Ana')], ['m1'], T);
    expect(await a.l.trocar('g', presenca('Bia'), mais(1))).toBe(false);
    expect(await a.l.trocar('g', presenca('Bia'), mais(2))).toBe(false);
    expect(a.editar).toHaveBeenCalledTimes(1);
    const b = nova(vi.fn(async () => Promise.reject(new Error('zapgate recusou (rate_limited): x'))));
    b.l.saiu('g', [presenca('Ana')], ['m1'], T);
    await b.l.trocar('g', presenca('Bia'), mais(1));
    await b.l.trocar('g', presenca('Bia'), mais(2));
    expect(b.editar).toHaveBeenCalledTimes(2);
    const c = nova(vi.fn(async () => Promise.reject(new EnvioIncerto('x'))));
    c.l.saiu('g', [presenca('Ana')], ['m1'], T);
    expect(await c.l.trocar('g', presenca('Bia'), mais(1))).toBe(true);
  });
});
