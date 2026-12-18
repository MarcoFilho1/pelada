import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import type { DB } from '@/db/client';
import { jogadores, mensalistasMes, peladas } from '@/db/schema';
import { ferramentasDeLeitura, procurarJogador } from '@/robo/ferramentas';
import { createTestDb } from '../helpers/db';

let db: DB;
// terça 10/11/2026 12:00 em Recife; próxima quarta = 2026-11-11
const AGORA = new Date('2026-11-10T15:00:00Z');
const ferramentas = () => ferramentasDeLeitura(db, () => AGORA);
const achar = (nome: string) => ferramentas().find((f) => f.nome === nome)!;

async function contagens() {
  const r = await db.execute(sql`
    select (select count(*) from peladas) p, (select count(*) from presencas) pr,
           (select count(*) from mensalistas_mes) m, (select count(*) from jogadores) j,
           (select count(*) from partidas) pa, (select count(*) from times) t`);
  return JSON.stringify((r as unknown as { rows: unknown[] }).rows);
}

beforeEach(async () => {
  db = await createTestDb();
  const js = await db.insert(jogadores).values([{ nome: 'Ana' }, { nome: 'Beto' }]).returning();
  await db.insert(mensalistasMes).values(js.map((j) => ({ mes: '2026-11', jogadorId: j.id })));
});

describe('ferramentasDeLeitura', () => {
  it('expõe as ferramentas com schema', () => {
    const fs = ferramentas();
    expect(fs.map((f) => f.nome)).toEqual(['procurar_jogador', 'lista_da_semana', 'ver_lista_de_mensalistas', 'mensalistas_do_mes', 'ficha_do_jogador', 'situacao_de_pagamento', 'partidas_de_uma_data', 'ranking_detalhado', 'artilharia_detalhada', 'partidas_da_noite', 'times_da_noite']);
    for (const f of fs) expect(f.parametros).toMatchObject({ type: 'object' });
  });

  it('só lêem: nenhuma tabela muda, nem a pelada da semana é criada', async () => {
    const antes = await contagens();
    for (const f of ferramentas()) await f.executar(f.nome === 'partidas_de_uma_data' ? { data: '2026-11-04' } : {});
    await achar('ranking_detalhado').executar({ periodo: 'geral' });
    expect(await contagens()).toBe(antes);
  });

  it('lista da semana mostra a prévia dos mensalistas', async () => {
    const r = (await achar('lista_da_semana').executar({})) as { data: string; lista: { nome: string }[] };
    expect(r.data).toBe('2026-11-11');
    expect(r.lista.map((i) => i.nome)).toEqual(['Ana', 'Beto']);
  });

  it('mensalistas do mês', async () => {
    expect(await achar('mensalistas_do_mes').executar({})).toMatchObject({ mes: '2026-11', mensalistas: ['Ana', 'Beto'] });
  });

  it('ficha, situação de pagamento e partidas de uma data', async () => {
    expect(await achar('ficha_do_jogador').executar({ nome: 'Ana', periodo: '' })).toMatchObject({ aviso: expect.stringContaining('Ana') });
    const lista = (await achar('ver_lista_de_mensalistas').executar({})) as { texto: string; semFala: boolean; partes: string[] };
    expect(lista.texto).toMatch(/^Mensalistas de novembro\n\n1\. Ana\n2\. Beto\n3\.\n/);
    expect(lista).toMatchObject({ semFala: true, partes: [lista.texto] });
    expect(await achar('situacao_de_pagamento').executar({ nome: 'Ana' })).toMatchObject({ aberta: false, mensalista: true, pessoa: 'Ana' });
    expect(await achar('situacao_de_pagamento').executar({ nome: 'Ninguém' })).toMatchObject({ mensalista: false });
    expect(await achar('partidas_de_uma_data').executar({ data: '2020-01-01' })).toMatchObject({ aviso: expect.any(String) });
    await expect(achar('partidas_de_uma_data').executar({ data: 'ontem' })).rejects.toThrow('AAAA-MM-DD');
  });

  it('situação de pagamento traz a diária da última pelada, quando o robô sabe dela', async () => {
    expect(await achar('situacao_de_pagamento').executar({ nome: '' })).toMatchObject({ diariaDaUltimaPelada: 'nenhuma cobrança de diária aberta' });
    const comDiaria = ferramentasDeLeitura(db, () => AGORA, { diaria: () => ({ pelada: '04/11', situacao: 'todos pagaram, não tem mais cobrança' }) });
    const r = await comDiaria.find((f) => f.nome === 'situacao_de_pagamento')!.executar({ nome: 'Ana' });
    expect(r).toMatchObject({ pessoa: 'Ana', diariaDaUltimaPelada: { pelada: '04/11', situacao: 'todos pagaram, não tem mais cobrança' } });
  });

  it('ranking e artilharia sem partidas ficam vazios; período inválido não quebra', async () => {
    expect(await achar('ranking_detalhado').executar({ periodo: 'lixo' })).toMatchObject({ total: 0, jogadores: [] });
    expect(await achar('artilharia_detalhada').executar({})).toMatchObject({ artilheiros: [] });
  });

  it('argumentos inválidos lançam erro', async () => {
    await expect(achar('ranking_detalhado').executar({ periodo: 5 })).rejects.toThrow();
    await expect(achar('ranking_detalhado').executar('x')).rejects.toThrow();
  });

  it('partidas e times da noite usam a última pelada sem criar nada', async () => {
    expect(await achar('partidas_da_noite').executar({})).toEqual({ data: null, ehHoje: false, partidas: [] });
    await db.insert(peladas).values({ data: '2026-11-04' });
    expect(await achar('times_da_noite').executar({})).toEqual({ data: '2026-11-04', ehHoje: false, times: [] });
    expect(await achar('partidas_da_noite').executar({})).toEqual({ data: '2026-11-04', ehHoje: false, partidas: [] });
  });

  it('ehHoje é true quando a pelada é a de hoje (quarta em Recife)', async () => {
    await db.insert(peladas).values({ data: '2026-11-11' });
    const quarta = ferramentasDeLeitura(db, () => new Date('2026-11-11T23:00:00Z'));
    const f = (n: string) => quarta.find((x) => x.nome === n)!;
    expect(await f('times_da_noite').executar({})).toMatchObject({ data: '2026-11-11', ehHoje: true });
    expect(await f('partidas_da_noite').executar({})).toMatchObject({ data: '2026-11-11', ehHoje: true });
  });

  it('com times propostos esperando votos, times_da_noite de hoje não mostra time nenhum', async () => {
    await db.insert(peladas).values({ data: '2026-11-11' });
    const pendente = ferramentasDeLeitura(db, () => new Date('2026-11-11T23:00:00Z'), { timesPendentes: () => true });
    expect(await pendente.find((x) => x.nome === 'times_da_noite')!.executar({})).toEqual({
      data: '2026-11-11',
      ehHoje: true,
      times: [],
      aviso: 'Os times de hoje saem quando os organizadores mandarem; não diga se já houve sorteio.',
    });
  });
});

describe('procurarJogador', () => {
  const nomes = ['Silvio', 'Sil', 'Pedro Silva', 'Caio'];
  it('o nome igual é o jogador; os que começam assim são outros', () => {
    const r = procurarJogador('sil', nomes);
    expect(r.mesmoNome).toBe('Sil');
    expect(r.comecamAssim).toEqual(['Pedro Silva', 'Silvio']);
    expect(r.aviso).toContain('pessoas diferentes');
  });
  it('sem nome igual: um só que começa assim, vários (pergunta) ou um parecido', () => {
    expect(procurarJogador('cai', nomes).aviso).toBe('Só "Caio" começa assim.');
    expect(procurarJogador('si', ['Silvio', 'Simone']).aviso).toContain('pergunte qual');
    expect(procurarJogador('Kaio', nomes)).toMatchObject({ mesmoNome: null, comecamAssim: [], parecido: 'Caio' });
    expect(procurarJogador('Zé', nomes).aviso).toBe('Ninguém cadastrado com esse nome.');
  });
});
