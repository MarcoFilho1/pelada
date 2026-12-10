import { beforeEach, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import type { DB } from '@/db/client';
import { jogadores } from '@/db/schema';
import type { SessaoJogador } from '@/server/auth';
import { createTestDb } from '../helpers/db';

let db: DB;
let sessao: SessaoJogador | null;
vi.mock('@/db/client', () => ({ getDb: () => db }));
vi.mock('@/server/sessao', () => ({
  lerSessaoJogador: async () => sessao,
  criarSessaoJogador: async () => {},
  sair: async () => {},
}));
vi.mock('next/navigation', () => ({
  redirect: (url: string) => {
    throw new Error(`redirect:${url}`);
  },
}));
const { salvarPin } = await import('@/app/trocar-pin/actions');

let id: number;
const pinHash = async () => (await db.select({ h: jogadores.pinHash }).from(jogadores).where(eq(jogadores.id, id)))[0].h;

beforeEach(async () => {
  db = await createTestDb();
  id = (await db.insert(jogadores).values({ nome: 'Ana' }).returning())[0].id;
});

describe('criar PIN (/trocar-pin)', () => {
  it('quem ainda está no PIN padrão cria o PIN e vai para a lista', async () => {
    sessao = { jogadorId: id, nome: 'Ana', precisaTrocar: true };
    await expect(salvarPin('4321')).rejects.toThrow('redirect:/lista');
    expect(await pinHash()).not.toBeNull();
  });

  it('quem já tem PIN não troca sem o atual: vai para o perfil e nada muda', async () => {
    sessao = { jogadorId: id, nome: 'Ana', precisaTrocar: true };
    await expect(salvarPin('4321')).rejects.toThrow('redirect:/lista');
    const antes = await pinHash();
    sessao = { jogadorId: id, nome: 'Ana', precisaTrocar: false };
    await expect(salvarPin('9999')).rejects.toThrow('redirect:/perfil/pin');
    expect(await pinHash()).toBe(antes);
  });
});
