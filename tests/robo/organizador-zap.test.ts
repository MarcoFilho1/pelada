import { beforeEach, describe, expect, it } from 'vitest';
import type { DB } from '@/db/client';
import { atualizarJogador, criarJogadores, listarJogadores } from '@/server/jogadores';
import { mudarNota, renomearJogador, textoDasNotas, textoDoSite, urlDoSite } from '@/robo/organizador-zap';
import { createTestDb } from '../helpers/db';

let db: DB;

beforeEach(async () => {
  db = await createTestDb();
});

describe('textoDasNotas', () => {
  it('ativos em ordem alfabética com a nota; inativo fica de fora', async () => {
    const { criados } = await criarJogadores(db, ['Bia', 'Ana', 'Velho']);
    await atualizarJogador(db, criados[0].id, { nota: 2.5 });
    await atualizarJogador(db, criados[2].id, { ativo: false });
    expect(await textoDasNotas(db)).toBe('As notas dos 2:\nAna 3,0\nBia 2,5');
  });

  it('sem jogadores', async () => {
    expect(await textoDasNotas(db)).toBe('Não tem ninguém cadastrado ainda');
  });
});

describe('mudarNota', () => {
  beforeEach(async () => {
    await criarJogadores(db, ['Ana Paula', 'Pepe', 'Pedro']);
  });

  it('muda pelo nome (sem acento e pelo começo) e grava', async () => {
    expect(await mudarNota(db, 'ana', 3.5)).toEqual({ texto: 'Ana Paula foi de 3,0 pra 3,5', mudou: true });
    const ana = (await listarJogadores(db, { incluirInativos: false })).find((j) => j.nome === 'Ana Paula');
    expect(ana?.nota).toBe(3.5);
  });

  it('mesma nota, nota inválida, ambíguo, sugestão e não achado', async () => {
    expect(await mudarNota(db, 'Pepe', 3)).toEqual({ texto: 'Pepe já tá com 3,0', mudou: false });
    expect(await mudarNota(db, 'Pepe', 2.3)).toEqual({ texto: 'A nota vai de 0 a 5, de meio em meio. Qual a de Pepe?', mudou: false });
    expect((await mudarNota(db, 'Pe', 4)).texto).toBe('Tem Pedro e Pepe, qual dos dois?');
    expect((await mudarNota(db, 'Pepi', 4)).texto).toBe('Não achei "Pepi". Você quis dizer Pepe?');
    expect((await mudarNota(db, 'Zzzzzz', 4)).texto).toBe('Zzzzzz não tá cadastrado');
  });
});

describe('renomearJogador', () => {
  beforeEach(async () => {
    await criarJogadores(db, ['Zeca', 'Ana']);
  });
  const nomes = async () => (await listarJogadores(db, { incluirInativos: false })).map((j) => j.nome).sort();

  it('conferir não muda nada e devolve a pergunta com o nome achado; depois troca de verdade', async () => {
    const r = await renomearJogador(db, 'zeca', 'Zeca Lima', true);
    expect(r).toEqual({ texto: 'Troco o nome de *Zeca* pra *Zeca Lima* (a nota e o histórico continuam), certo?', mudou: false, nome: 'Zeca' });
    expect(await nomes()).toEqual(['Ana', 'Zeca']);
    expect(await renomearJogador(db, 'Zeca', 'Zeca Lima', false)).toEqual({ texto: 'Pronto, Zeca agora é Zeca Lima', mudou: true });
    expect(await nomes()).toEqual(['Ana', 'Zeca Lima']);
  });

  it('nome já usado por outro e jogador que não existe: não muda', async () => {
    expect((await renomearJogador(db, 'Zeca', 'Ana', false)).texto).toContain('Já existe um jogador chamado Ana');
    expect((await renomearJogador(db, 'Zzzzzz', 'X', true)).nome).toBeUndefined();
    expect(await nomes()).toEqual(['Ana', 'Zeca']);
  });
});

describe('site', () => {
  it('ROBO_URL_SITE sem a barra do fim; sem ele, o site no ar', () => {
    expect(urlDoSite({ ROBO_URL_SITE: 'https://x.dev/' })).toBe('https://x.dev');
    expect(urlDoSite({})).toBe('https://pelada-black.vercel.app');
    expect(textoDoSite('https://x.dev')).toBe('O site é https://x.dev\n\nOrganizador entra por https://x.dev/admin');
  });
});
