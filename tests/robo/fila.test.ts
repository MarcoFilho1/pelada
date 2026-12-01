import { describe, expect, it } from 'vitest';
import { Fila } from '@/robo/fila';

const espera = () => {
  let ok!: () => void;
  const p = new Promise<void>((r) => (ok = r));
  return { p, ok };
};
const folga = () => new Promise((r) => setTimeout(r, 5));

describe('Fila', () => {
  it('o envio de uma conversa não segura a decisão da outra', async () => {
    const f = new Fila();
    const envio = espera();
    const log: string[] = [];
    void f.naConversa('a', async (fora) => {
      log.push('decide a');
      await fora(() => envio.p);
      log.push('termina a');
    });
    await f.naConversa('b', async () => void log.push('decide b'));
    expect(log).toEqual(['decide a', 'decide b']);
    envio.ok();
    await f.vazia();
    expect(log).toEqual(['decide a', 'decide b', 'termina a']);
  });
  it('na mesma conversa, a seguinte espera a anterior sair', async () => {
    const f = new Fila();
    const envio = espera();
    const log: string[] = [];
    void f.naConversa('a', async (fora) => {
      await fora(() => envio.p);
      log.push('1 saiu');
    });
    const dois = f.naConversa('a', async () => void log.push('2 decide'));
    await folga();
    expect(log).toEqual([]);
    envio.ok();
    await dois;
    expect(log).toEqual(['1 saiu', '2 decide']);
  });
  it('nunca duas decisões ao mesmo tempo, nem com rotina; quem mandou termina antes de outra decisão', async () => {
    const f = new Fila();
    let dentro = 0;
    let maior = 0;
    const decide = async () => {
      dentro++;
      maior = Math.max(maior, dentro);
      await folga();
      dentro--;
    };
    await Promise.all([
      ...['a', 'b', 'c', 'a'].map((c) =>
        f.naConversa(c, async (fora) => {
          await decide();
          await fora(folga);
          await decide();
        }),
      ),
      f.naVez(decide),
      f.naVez(decide),
    ]);
    expect(maior).toBe(1);
    await f.vazia();
  });
  it('erro (no envio ou na decisão) chega a quem pediu e não trava a fila', async () => {
    const f = new Fila();
    const ruim = f.naConversa('a', async (fora) => {
      await fora(async () => {
        throw new Error('rede');
      });
    });
    await expect(ruim).rejects.toThrow('rede');
    await expect(f.naVez(async () => { throw new Error('x'); })).rejects.toThrow('x');
    expect(await f.naConversa('a', async () => 'ok')).toBe('ok');
    await f.vazia();
  });
});
