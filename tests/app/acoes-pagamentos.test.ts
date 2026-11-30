import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DB } from '@/db/client';
import { jogadores } from '@/db/schema';
import { mesDaVez } from '@/domain/mensalidade';
import * as M from '@/server/mensalidades';
import { definirMensalistas } from '@/server/mensalistas';
import { createTestDb } from '../helpers/db';

let db: DB;
let sessao: { adminId: number } | null;
vi.mock('@/db/client', () => ({ getDb: () => db }));
vi.mock('@/server/sessao', () => ({ lerSessaoAdmin: async () => sessao }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('next/navigation', () => ({
  redirect: (url: string) => {
    throw new Error(`redirect:${url}`);
  },
}));
const { mudarPagamento } = await import('@/app/admin/(area)/mensalistas/pagamentos/actions');

const mes = mesDaVez(new Date());
let id: number;
const sit = async () => (await M.lerMes(db, mes))!.itens[0].situacao;

beforeEach(async () => {
  sessao = { adminId: 1 };
  db = await createTestDb();
  id = (await db.insert(jogadores).values({ nome: 'Ana' }).returning())[0].id;
  await definirMensalistas(db, mes, [id]);
  await M.definirValor(db, 4400, new Date());
  await M.abrirMes(db, mes, new Date(), 'x');
});

describe('pagamentos no site', () => {
  it('sem sessão, manda entrar e não muda nada', async () => {
    sessao = null;
    await expect(mudarPagamento(mes, id, 'pagar')).rejects.toThrow('redirect:/admin/entrar');
    expect(await sit()).toBe('aberta');
  });
  it('paga, desfaz, dispensa e volta a cobrar', async () => {
    for (const [acao, depois] of [['pagar', 'paga'], ['desfazer', 'aberta'], ['dispensar', 'dispensada'], ['cobrar', 'aberta']] as const) {
      expect(await mudarPagamento(mes, id, acao)).toEqual({ ok: true });
      expect(await sit()).toBe(depois);
    }
  });
  it('tela velha ou pedido inválido não muda nada', async () => {
    await mudarPagamento(mes, id, 'pagar');
    expect((await mudarPagamento(mes, id, 'dispensar')).ok).toBe(false);
    expect((await mudarPagamento('2026-99', id, 'pagar')).ok).toBe(false);
    expect((await mudarPagamento(mes, id, 'toString' as never)).ok).toBe(false);
    expect(await sit()).toBe('paga');
  });
});
