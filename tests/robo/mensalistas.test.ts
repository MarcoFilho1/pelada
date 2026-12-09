import { beforeEach, describe, expect, it } from 'vitest';
import type { DB } from '@/db/client';
import { jogadores, peladas, presencas } from '@/db/schema';
import { eq } from 'drizzle-orm';
import { APRESENTACAO, partesDasNovidades, Mensalistas, type Gestor } from '@/robo/mensalistas';
import { SEM_DATA } from '@/domain/mensalidade';
import { COMO_FUNCIONA, interpretarMensalistas, lerPrazo, lerRespostaDaLista, pedeParaSairDosMensalistas, querOsComandos, UM_EXEMPLO, valorSolto, valorEPrazoNaFrase } from '@/robo/mensalistas-comandos';
import { rotinaDosMensalistas } from '@/robo/mensalistas-rotina';
import * as M from '@/server/mensalidades';
import { definirMensalistas } from '@/server/mensalistas';
import { obterPeladaDaSemana } from '@/server/pelada';
import { confirmar, fotoDaPresenca } from '@/server/presencas';
import { gravarRecado } from '@/server/ponte-do-robo';
import { agendar, lerAgendados } from '@/robo/agendados';
import { createTestDb } from '../helpers/db';

const em = (s: string) => new Date(`${s}-03:00`);
const MES = '2026-12';
const SEG = em('2026-11-30T12:00:00');
const MARCO: Gestor = { indice: 0, nome: 'Marco' };
const PEPE: Gestor = { indice: 1, nome: 'Pepe' };

let db: DB;
let ids: Record<string, number>;
let grupo: string[];
let privado: { i: number; partes: string[] }[];
let diarias: { data: string; nomes: string[] }[];
let soltas: number[][];
let grupoFora: boolean;
/** O motivo da recusa quando o grupo não recebe (sem dizer, o horário de silêncio). */
let grupoErro: string | null;
let m: Mensalistas;

const novo = () =>
  new Mensalistas({
    db,
    gestores: 2,
    pixChave: 'chave@pix',
    enviarGrupo: async (partes) => {
      if (grupoFora) throw new Error(grupoErro ?? 'silêncio');
      grupo.push(partes.join(' | '));
    },
    enviarGestor: async (i, partes) => void privado.push({ i, partes }),
    cobrarDiaria: (data, ps) => {
      diarias.push({ data, nomes: ps.map((p) => p.nome) });
      return true;
    },
    naoCobrarDiaria: (_d, l) => void soltas.push(l),
    diariaDe: (n) => (n === 'Zeca' ? { nome: 'Zeca', situacao: 'falta' } : null),
    marcarDiaria: (n) => `diária de ${n}`,
    log: () => {},
    rng: () => 0,
  });
const diz = (t: string, g = MARCO, now = SEG) => m.tratar(t, g, now);
const rotina = (now: Date) => rotinaDosMensalistas(now, { db, m, log: () => {} });
/** Já se apresentou: os testes da rotina não veem a apresentação. */
const semApresentacao = async () => {
  for (const i of [0, 1]) await M.anotarAviso(db, 'sempre', `apresentacao:${i}`, new Date(SEG.getTime() - 86_400_000));
};
const sit = async (nome: string) => (await M.lerMes(db, MES))?.itens.find((i) => i.nome === nome)?.situacao;
const membros = async () => (await M.nomesDosMensalistas(db, MES)).map((x) => x.nome);
const para = (i: number) => privado.filter((p) => p.i === i).map((p) => p.partes.join(' | '));

/** Já aprendeu que pode mandar no grupo sem perguntar (as prévias têm testes próprios). */
const semPrevia = () => gravarRecado(db, 'previas-do-grupo', JSON.stringify(Object.fromEntries(['abrir', 'lembrar', 'divulgar', 'aviso'].map((t) => [t, { seguidas: 3 }]))), SEG);

beforeEach(async () => {
  db = await createTestDb();
  await semPrevia();
  ids = {};
  for (const nome of ['Ana', 'Bia', 'Caio', 'Davi', 'Zeca']) ids[nome] = (await db.insert(jogadores).values({ nome }).returning())[0].id;
  await definirMensalistas(db, '2026-11', [ids.Ana, ids.Bia, ids.Caio]);
  [grupo, privado, diarias, soltas, grupoFora, grupoErro] = [[], [], [], [], false, null];
  m = novo();
  await semApresentacao();
});

const abrir = async (now = SEG) => {
  await M.definirValor(db, 4400, now);
  await diz('abre a mensalidade de dezembro', MARCO, now);
  await diz('sim', MARCO, now);
  // A data limite: o dono da pelada fica com a de sempre.
  await diz('pode', PEPE, now);
};

describe('comandos', () => {
  it('sem valor ou sem abrir, explica o que falta', async () => {
    expect((await diz('abre a mensalidade de dezembro'))!.join()).toContain('quanto é a mensalidade');
    const valor = await diz('a mensalidade custa 44');
    expect(valor![0]).toBe('Anotei, R$ 44 por mês');
    expect(valor![1]).toContain('Vou abrir a mensalidade de dezembro');
    expect((await diz('quem falta pagar o mês'))!.join()).toContain('ainda não foi aberta');
  });
  it('abrir só depois do sim; avisa o grupo e o outro organizador', async () => {
    await M.definirValor(db, 4400, SEG);
    expect((await diz('abre a mensalidade de dezembro'))!.join()).toMatch(/R\$ 44[\s\S]*São 3: Ana, Bia e Caio[\s\S]*Confirma/);
    expect(grupo).toEqual([]);
    expect((await diz('pode!'))![0]).toContain('combinar a data limite');
    expect(grupo).toEqual([]);
    expect((await diz('quarta mesmo', PEPE))![1]).toBe('Abri a mensalidade de dezembro');
    expect(grupo[0]).toMatch(/Mensalistas de dezembro - R\$ 44 até quarta, 02\/12\n\n1\. Ana ⏳\n2\. Bia ⏳\n3\. Caio ⏳[\s\S]*chave@pix/);
    expect(para(0).join()).toContain('Pepe');
  });
  it('abrir deixando alguém de fora', async () => {
    await M.definirValor(db, 4400, SEG);
    await diz('abre a mensalidade de dezembro');
    await diz('pode, menos a Bia');
    await diz('sem data', PEPE);
    expect(await membros()).toEqual(['Ana', 'Caio']);
  });
  it('pagou marca na hora; nome errado não marca ninguém', async () => {
    await abrir();
    expect((await diz('Ana e Fulano pagaram a mensalidade'))![0]).toBe('Não achei Fulano nos mensalistas desse mês');
    expect(await sit('Ana')).toBe('aberta');
    expect((await diz('Ana pagou'))!.slice(0, 2)).toEqual(['Marquei, Ana pagou dezembro', 'Faltam Bia e Caio']);
    expect((await diz('Ana pagou a mensalidade'))![0]).toBe('Ana já tava com a mensalidade paga');
    const lista = (await diz('mensalistas'))!;
    expect(lista[0]).toBe(['Mensalistas de dezembro - R$ 44 até quarta, 02/12', '', '1. Ana ✅', '2. Bia ⏳', '3. Caio ⏳', ...Array.from({ length: 13 }, (_, i) => `${i + 4}.`), '', 'Interessados pra mensalista', '1.'].join('\n'));
    expect(lista[1]).toBe('Entrou R$ 44 de R$ 132');
    expect((await diz('quem falta pagar a mensalidade'))!.join()).toContain('Faltam Bia e Caio');
  });
  // 03/12: "bartolomeu pagou mensal" de quem ainda não era mensalista virou "Não achei", e o pagamento se perdeu.
  it('"pagou mensal" de quem não é mensalista: entra no mês atual já pago, depois do sim', async () => {
    await abrir();
    expect(await diz('Davi pagou a mensalidade')).toEqual(['Vou colocar Davi de mensalista em dezembro e marcar como pago', 'Confirma?']);
    expect(await membros()).not.toContain('Davi');
    await diz('sim');
    expect(await membros()).toContain('Davi');
    expect(await sit('Davi')).toBe('paga');
  });
  it('"pagaram a mensal" com um mensalista e um que não é: uma pergunta só, e os dois ficam pagos', async () => {
    await abrir();
    const r = (await diz('a Ana e o Davi pagaram a mensal'))!.join(' | ');
    expect(r).toContain('Ana');
    expect(r).toContain('Vou colocar Davi de mensalista em dezembro e marcar como pago');
    expect(await sit('Ana')).toBe('aberta');
    await diz('sim');
    expect(await sit('Ana')).toBe('paga');
    expect(await sit('Davi')).toBe('paga');
    expect(await membros()).toContain('Davi');
  });
  it('entrando já pago depois da primeira quarta, não deve a diária dela', async () => {
    await abrir();
    const qui = em('2026-12-03T10:00:00');
    await diz('Davi pagou a mensalidade', MARCO, qui);
    await diz('sim', MARCO, qui);
    expect(await sit('Davi')).toBe('paga');
    expect(soltas).toEqual([[ids.Davi]]);
  });
  it('"pagou" sem dizer mensal, de quem não é mensalista nem deve diária: pergunta como antes', async () => {
    await abrir();
    expect((await diz('Davi pagou'))![0]).toBe('Não achei Davi nos mensalistas desse mês');
  });
  it('"pagou" de um diarista vai para a diária', async () => {
    await abrir();
    expect(await diz('Zeca pagou')).toEqual(['diária de Zeca']);
  });
  it('não pagou e dispensa pedem confirmação; não segura', async () => {
    await abrir();
    await diz('Ana pagou');
    await diz('Ana não pagou');
    await diz('não');
    expect(await sit('Ana')).toBe('paga');
    await diz('Ana não pagou');
    await diz('sim');
    expect(await sit('Ana')).toBe('aberta');
    await diz('dispensa a Bia este mês');
    await diz('sim');
    expect(await sit('Bia')).toBe('dispensada');
  });
  it('tirar, botar, trocar e desfazer', async () => {
    await abrir();
    await diz('tira o Caio dos mensalistas');
    expect(await membros()).toContain('Caio');
    await diz('sim');
    expect(await membros()).toEqual(['Ana', 'Bia']);
    await diz('desfaz');
    await diz('sim');
    expect(await membros()).toEqual(['Ana', 'Bia', 'Caio']);
    expect(await sit('Caio')).toBe('aberta');
    await diz('troca a Bia pelo Davi nos mensalistas');
    await diz('sim');
    expect(await membros()).toEqual(['Ana', 'Caio', 'Davi']);
    await diz('bota a Bia de mensalista');
    await diz('sim');
    expect(await membros()).toHaveLength(4);
  });
  it('"desfaz" sozinho é da lista da semana se a última mudança foi nela', async () => {
    await abrir();
    expect(await diz('desfaz')).toBeNull();
    await diz('Ana pagou');
    m.mexeuNaLista(0);
    expect(await diz('desfaz')).toBeNull();
    expect((await diz('desfaz a mensalidade'))!.join()).toContain('marcar Ana');
  });
  it('pausa não lembra até o dia; parar e lembrar', async () => {
    await abrir();
    expect(await diz('não cobra o Caio até sexta')).toContain('Beleza, não cobro Caio até 04/12');
    await diz('lembra quem falta');
    await diz('sim');
    expect(grupo.at(-1)).toMatch(/faltam Ana e Bia/);
    expect((await diz('para de cobrar a mensalidade'))![0]).toContain('Parei de lembrar');
  });
  it('interessados, preço, total e histórico', async () => {
    await abrir();
    expect((await diz('o Davi quer ser mensalista'))![0]).toContain('Davi é o 1º da fila de mensalista');
    // O mês já começou: vai para a fila do próximo.
    expect(await m.interessadoPeloNome('Zeca', em('2026-12-03T10:00:00'))).toContain('Zeca é o 2º da fila de mensalista');
    expect(await m.interessadoPeloNome('Ana', SEG)).toBe('Ana já é mensalista');
    expect((await diz('quem quer ser mensalista'))![0]).toBe('Querem ser mensalista, por ordem: Davi e Zeca');
    expect((await diz('quanto o João paga pra entrar agora', MARCO, em('2026-12-03T10:00:00')))!.join()).toMatch(/R\$ 44.*janeiro/);
    await diz('Ana pagou');
    expect((await diz('quanto entrou este mês'))![0]).toContain('R$ 44 de R$ 132');
    expect(await diz('histórico da Ana')).toEqual(['O histórico de Ana', 'dezembro: pagou em 30/11']);
  });
  it('a confirmação vence em 30 minutos e vale só para quem pediu', async () => {
    await abrir();
    await diz('tira o Caio dos mensalistas');
    expect(await diz('sim', PEPE)).toBeNull();
    expect(await diz('sim', MARCO, em('2026-11-30T12:31:00'))).toBeNull();
    expect(await membros()).toContain('Caio');
  });
  it('a confirmação sobrevive a um reinício', async () => {
    await abrir();
    await diz('tira o Caio dos mensalistas');
    m = novo();
    // Depois de reiniciar, ele mostra de novo do que se trata antes de agir.
    expect((await diz('sim'))!.join()).toContain('É sobre isso? Vou tirar Caio');
    await diz('sim');
    expect(await membros()).not.toContain('Caio');
  });
  it('com times esperando o voto, um "sim" solto pergunta qual é', async () => {
    await abrir();
    await diz('tira o Caio dos mensalistas');
    expect((await m.tratar('sim', MARCO, SEG, { temTimes: true }))!.join()).toContain('sim mensalidade');
    await m.tratar('sim mensalidade', MARCO, SEG, { temTimes: true });
    expect(await membros()).not.toContain('Caio');
  });
  it('numa pergunta, pagamento só com confirmação', async () => {
    await abrir();
    expect((await m.executar({ tipo: 'pagou', nomes: ['Ana'], certo: true }, MARCO, SEG, { confirmar: true })).join()).toContain('Vou marcar Ana como pago');
    expect(await sit('Ana')).toBe('aberta');
  });
  it('resposta que não é sim nem não não faz nada', async () => {
    await abrir();
    await diz('tira o Caio dos mensalistas');
    expect(await diz('sei lá, o que você acha?')).toBeNull();
    expect(await membros()).toContain('Caio');
    expect(await m.textoDaPergunta(0, SEG)).toContain('Caio');
    await m.responderPelaIA('sim', {}, MARCO, SEG);
    expect(await membros()).not.toContain('Caio');
  });
});

describe('rotina do mês', () => {
  it('desligada sem valor; em silêncio não fala', async () => {
    await rotina(SEG);
    await M.definirValor(db, 4400, SEG);
    await rotina(em('2026-11-30T23:30:00'));
    // Só a pergunta da lista da semana, que não depende do valor.
    expect(privado).toHaveLength(1);
    expect(privado[0].partes.at(-1)).toContain('Solto a lista agora');
  });
  it('pergunta aos dois se abre, uma vez por dia; o primeiro sim vale', async () => {
    await M.definirValor(db, 4400, SEG);
    await rotina(SEG);
    await rotina(em('2026-11-30T12:10:00'));
    expect(privado).toHaveLength(2);
    expect(privado[0].partes.join()).toMatch(/dezembro[\s\S]*Ana, Bia e Caio[\s\S]*R\$ 44[\s\S]*\?/);
    expect((await diz('concordo', PEPE, em('2026-11-30T13:00:00')))![0]).toContain('até quando');
    expect((await diz('isso', PEPE, em('2026-11-30T13:00:30')))!.join()).toContain('Abri');
    expect(await diz('sim', MARCO, em('2026-11-30T13:01:00'))).toBeNull();
    expect(grupo).toHaveLength(1);
  });
  it('um "não" para de perguntar no mês', async () => {
    await M.definirValor(db, 4400, SEG);
    await rotina(SEG);
    await diz('não');
    privado = [];
    await rotina(em('2026-12-01T10:30:00'));
    // Não pergunta mais da mensalidade; a lista ainda espera uma decisão.
    expect(privado).toHaveLength(1);
    expect(privado[0].partes.join()).not.toContain('cobrança');
  });
  it('"agora não" só deixa para o dia seguinte', async () => {
    await M.definirValor(db, 4400, SEG);
    await rotina(SEG);
    await diz('agora não');
    privado = [];
    await rotina(em('2026-12-01T10:30:00'));
    expect(privado).toHaveLength(2);
  });
  it('o aviso de abertura que não saiu sai depois, uma vez só', async () => {
    grupoFora = true;
    await abrir();
    expect(grupo).toEqual([]);
    grupoFora = false;
    await rotina(em('2026-11-30T12:10:00'));
    await rotina(em('2026-11-30T12:20:00'));
    expect(grupo).toHaveLength(1);
  });
  it('terça: pergunta de manhã e lembra às 18h sem resposta; "não" segura; "deixa a Bia" tira só ela', async () => {
    await abrir();
    grupo = [];
    privado = [];
    await rotina(em('2026-12-01T10:05:00'));
    expect(privado[0].partes.at(-1)).toBe('Pensei em lembrar Ana, Bia e Caio no grupo às 18h. Concorda?');
    await rotina(em('2026-12-01T15:00:00'));
    expect(grupo).toEqual([]);
    expect(await diz('pode, mas deixa a Bia quieta', PEPE, em('2026-12-01T16:00:00'))).toEqual(['Fechado, às 18h eu lembro no grupo']);
    await rotina(em('2026-12-01T18:01:00'));
    await rotina(em('2026-12-01T18:06:00'));
    expect(grupo).toHaveLength(1);
    expect(grupo[0]).toContain('faltam Ana e Caio');
    // No dia seguinte a Bia volta.
    await rotina(em('2026-12-02T10:05:00'));
    expect(privado.at(-1)!.partes.at(-1)).toContain('Hoje é o último dia. Pensei em lembrar Ana, Bia e Caio no grupo às 13h');
    await diz('não', MARCO, em('2026-12-02T11:00:00'));
    await rotina(em('2026-12-02T13:05:00'));
    expect(grupo).toHaveLength(1);
  });
  it('quinta: pergunta se tira; quem jogou vira diarista; sem sim ninguém sai; para em 3 dias', async () => {
    await abrir();
    const [p] = await db.insert(peladas).values({ data: '2026-12-02' }).returning();
    await db.insert(presencas).values(['Ana', 'Caio'].map((n) => ({ peladaId: p.id, jogadorId: ids[n], tipo: 'M' as const, status: 'confirmado' as const, entrouEm: SEG })));
    await diz('Ana pagou');
    privado = [];
    await rotina(em('2026-12-02T22:40:00'));
    for (const d of ['03', '04', '05', '06']) await rotina(em(`2026-12-${d}T10:30:00`));
    const perguntas = para(0).filter((t) => t.includes('Tiro da lista'));
    expect(perguntas).toHaveLength(3);
    expect(perguntas[0]).toContain('faltam Bia e Caio');
    expect(await membros()).toHaveLength(3);
    const noGrupo = grupo.length;
    const r = await diz('pode tirar', PEPE, em('2026-12-05T11:00:00'));
    expect(r!.join()).toMatch(/Tirei Bia e Caio[\s\S]*Caio jogou dia 02\/12/);
    expect(diarias).toEqual([{ data: '2026-12-02', nomes: ['Caio'] }]);
    expect(await membros()).toEqual(['Ana']);
    // A saída dos mensalistas fica entre os organizadores: nada vai para o grupo da pelada.
    expect(grupo).toHaveLength(noGrupo);
    // Desfazer devolve a vaga e solta a diária.
    await diz('desfaz', PEPE, em('2026-12-05T11:01:00'));
    await diz('sim', PEPE, em('2026-12-05T11:02:00'));
    expect(await membros()).toEqual(['Ana', 'Bia', 'Caio']);
    expect(soltas).toEqual([[ids.Bia, ids.Caio]]);
  });
  it('quem pagou entre a pergunta e o sim não sai', async () => {
    await abrir();
    await rotina(em('2026-12-03T10:30:00'));
    await M.marcarPagas(db, MES, [ids.Caio], { quem: 'comprovante', descricao: 'x', now: em('2026-12-03T10:40:00'), origem: 'comprovante' });
    await diz('sim', MARCO, em('2026-12-03T10:50:00'));
    expect(await membros()).toEqual(['Caio']);
  });
  it('quem pediu vaga aparece na pergunta de abrir e entra com o sim', async () => {
    await M.definirValor(db, 4400, SEG);
    await diz('o Davi quer ser mensalista');
    await rotina(SEG);
    expect(privado[0].partes).toContain('E entra Davi, que pediu vaga');
    await diz('sim', PEPE);
    await diz('sexta', PEPE);
    expect(await membros()).toEqual(['Ana', 'Bia', 'Caio', 'Davi']);
  });
  it('depois que o mês começou, novo só entra no seguinte e a vaga fica com os diaristas', async () => {
    await abrir();
    const t = em('2026-12-03T12:00:00');
    // A pergunta começa pelo que eu vou fazer: "dezembro já começou, então..." soava como recusa, e o "Confirma?" confundia (03/12).
    expect((await diz('bota o Davi de mensalista', MARCO, t))![0]).toBe('Vou colocar Davi de mensalista a partir de janeiro, porque dezembro já começou. Até lá ele joga como diarista');
    await diz('sim', MARCO, t);
    expect(await membros()).toEqual(['Ana', 'Bia', 'Caio']);
    expect((await diz('troca o Caio pelo Zeca nos mensalistas', MARCO, t))!.join()).toContain('Vou tirar Caio agora, e Zeca entra de mensalista em janeiro');
    await diz('sim', MARCO, t);
    expect(await membros()).toEqual(['Ana', 'Bia']);
    await M.abrirMes(db, '2027-01', em('2026-12-31T10:00:00'), 'x');
    expect((await M.lerMes(db, '2027-01'))!.itens.map((i) => i.nome)).toEqual(['Ana', 'Bia', 'Davi', 'Zeca']);
  });
  it('quem saiu por não pagar volta no mesmo mês', async () => {
    await abrir();
    const t = em('2026-12-03T12:00:00');
    await M.tirarMensalistas(db, MES, [ids.Caio], { quem: 'x', descricao: 'x', now: t, porNaoPagar: true });
    expect((await diz('Caio pagou a mensalidade', MARCO, t))!.join()).toContain('volta pra lista');
    await diz('sim', MARCO, t);
    expect(await membros()).toContain('Caio');
  });
  it('apresentação: uma vez na vida, em mensagens curtas; o sim traz os comandos, e não segura a pergunta do mês', async () => {
    db = await createTestDb();
    await db.insert(jogadores).values({ nome: 'Ana' });
    const [ana] = await db.select().from(jogadores);
    await definirMensalistas(db, '2026-11', [ana.id]);
    m = novo();
    await rotina(em('2026-11-30T08:30:00'));
    expect(privado).toEqual([]);
    await rotina(SEG);
    await rotina(em('2026-11-30T12:10:00'));
    expect(privado).toHaveLength(2);
    expect(privado[0].partes.at(-1)).toBe('Quer que eu te mande os comandos?');
    const ajuda = (await diz('pode', MARCO))!;
    expect(ajuda.length).toBeGreaterThan(5);
    expect(Math.max(...ajuda.map((a) => a.split('\n').length))).toBe(1);
    await M.definirValor(db, 4400, SEG);
    await rotina(em('2026-11-30T12:20:00'));
    expect(para(1).at(-1)).toContain('Posso abrir a cobrança');
  });
  it('novidades da atualização: uma vez para cada um, depois da apresentação e sem atropelar pergunta aberta', async () => {
    const nov = { dia: '2026-12-05', linhas: ['Agora eu faço isso.', 'E aquilo.'] };
    const passa = (now: Date, novidades: typeof nov | null = nov) => rotinaDosMensalistas(now, { db, m, log: () => {}, novidades });
    db = await createTestDb();
    m = novo();
    await passa(em('2026-12-05T10:00:00'));
    expect(privado.map((p) => p.partes[0])).toEqual([APRESENTACAO[0], APRESENTACAO[0]]);
    await passa(em('2026-12-05T10:10:00'));
    expect(privado).toHaveLength(2);
    await passa(em('2026-12-06T10:20:00'));
    expect(privado.slice(2).map((p) => p.partes)).toEqual([
      ['Me atualizei, te conto o que mudou', 'Agora eu faço isso', 'E aquilo'],
      ['Me atualizei, te conto o que mudou', 'Agora eu faço isso', 'E aquilo'],
    ]);
    await passa(em('2026-12-06T10:30:00'));
    await passa(em('2026-12-06T10:40:00'), { ...nov, dia: '2026-11-30' });
    await passa(em('2026-12-06T22:30:00'), { ...nov, dia: '2026-12-06' });
    expect(privado).toHaveLength(4);
    // Quem recebeu a apresentação antiga (sem essa marca) recebe as novidades do dia.
    db = await createTestDb();
    m = novo();
    privado = [];
    await semApresentacao();
    await passa(em('2026-11-30T19:40:00'), { ...nov, dia: '2026-11-30' });
    expect(privado.filter((p) => p.partes[0].startsWith('Me atualizei')).map((p) => p.i)).toEqual([0, 1]);
    expect(partesDasNovidades(['a', 'b', 'c', 'd', 'e'])).toEqual(['Me atualizei, te conto o que mudou', 'a', 'b', 'c', 'O resto tá no app, em Ajustes']);
    expect(partesDasNovidades([])).toEqual([]);
  });
  it('"me manda ai mano" traz a explicação simples, e quem não entendeu ganha um exemplo', async () => {
    db = await createTestDb();
    m = novo();
    await rotina(SEG);
    expect(await diz('me manda ai mano', MARCO)).toEqual(COMO_FUNCIONA);
    expect(COMO_FUNCIONA.join(' ')).toContain('Baldinho');
    expect(await diz('Perai po, nao to entendendo nada, me explica melhor ai kkkkk', MARCO)).toEqual(UM_EXEMPLO);
    expect(await diz('me manda a lista', PEPE)).toBeNull();
    expect(await diz('não precisa', PEPE)).not.toEqual(COMO_FUNCIONA);
    for (const t of ['bora', 'manda ai', 'quero sim', 'pode mandar']) expect(querOsComandos(t)).toBe(true);
    for (const t of ['nao manda', 'depois tu manda', 'manda os times', 'quem vai hoje', 'manda a lista', 'bora sortear', 'pode?']) expect(querOsComandos(t)).toBe(false);
  });
  it('começo do mês: a lista da semana espera os mensalistas, e quem decide é o dono da pelada', async () => {
    db = await createTestDb();
    m = novo();
    await semApresentacao();
    const passa = (now: Date, listaJaSaiu = false) => rotinaDosMensalistas(now, { db, m, log: () => {}, listaJaSaiu });
    expect(await m.listaLiberada(em('2026-11-24T15:00:00'))).toBe(true); // última quarta de novembro
    expect(await m.listaLiberada(SEG)).toBe(false);
    await passa(SEG);
    expect(privado.map((p) => p.i)).toEqual([1]); // só o Pepe
    expect(privado[0].partes.at(-1)).toBe('Solto a lista agora ou espero vocês acertarem?');
    await passa(em('2026-11-30T12:00:00'));
    expect(privado).toHaveLength(1);
    expect((await diz('sim', PEPE))![0]).toContain('Sim pra qual');
    expect((await diz('espera ai pow', PEPE))![0]).toBe('Beleza, seguro a lista');
    expect(await m.listaLiberada(SEG)).toBe(false);
    expect(para(0).at(-1)).toContain('segurar a lista');
    await passa(em('2026-11-30T20:00:00'));
    const antes = privado.length;
    await passa(em('2026-12-01T10:00:00'));
    expect(privado).toHaveLength(antes + 1);
    expect(privado.at(-1)).toMatchObject({ i: 1, partes: ['E a lista de quarta, solto agora ou continuo segurando?'] });
    expect((await diz('pode soltar agora', PEPE, em('2026-12-01T10:05:00')))![0]).toMatch(/lista/);
    expect(await m.listaLiberada(em('2026-12-01T10:06:00'))).toBe(true);
    expect(await diz('segura a lista', MARCO, em('2026-12-01T10:07:00'))).toHaveLength(2);
    expect(await m.listaLiberada(em('2026-12-01T10:08:00'))).toBe(false);
    await diz('solta a lista', MARCO, em('2026-12-01T10:09:00'));
    expect(await m.listaLiberada(em('2026-12-01T10:10:00'))).toBe(true);
  });
  it('lista segurada: sem resposta pergunta aos dois; a mensalidade aberta solta; já tinha saído, pergunta se continua', async () => {
    db = await createTestDb();
    m = novo();
    await semApresentacao();
    const passa = (now: Date) => rotinaDosMensalistas(now, { db, m, log: () => {}, listaJaSaiu: true });
    await passa(SEG);
    expect(privado[0].partes).toEqual(['Já soltei a lista de quarta, mas os mensalistas de dezembro ainda não tão acertados', 'Continuo mandando ou espero vocês acertarem?']);
    await passa(new Date(SEG.getTime() + 4 * 3_600_000 + 60_000));
    expect(privado.map((p) => p.i).sort()).toEqual([0, 1, 1]);
    await db.insert(jogadores).values({ nome: 'Lia' });
    const [lia] = await db.select().from(jogadores);
    await definirMensalistas(db, '2026-11', [lia.id]);
    await M.definirValor(db, 4400, SEG);
    await M.abrirMes(db, MES, SEG, 'Marco', []);
    expect(await m.listaLiberada(SEG)).toBe(true);
    expect((await diz('segura a lista', MARCO))![0]).toContain('já tá liberada');
  });
  it('a resposta da lista', () => {
    for (const t of ['agora', 'pode soltar', 'solta ai', 'manda ve', 'continua', 'pode mandar']) expect(lerRespostaDaLista(t)).toBe('solta');
    for (const t of ['espera', 'depois', 'nao solta ainda', 'segura ai', 'agora nao', 'não manda agora', 'deixa pra depois', 'pode esperar']) expect(lerRespostaDaLista(t)).toBe('segura');
    for (const t of ['sim', 'quem vai hoje', 'blz', '', 'me manda a lista']) expect(lerRespostaDaLista(t)).toBeNull();
  });
  it('a conversa de 30/11: organizar leva até abrir, com os nomes e o Pix no grupo', async () => {
    const lista = await diz('Vamos comecar a organizar os mensalistas de desembro e quero usar a lista de mensalista atual vomo base', PEPE);
    expect(lista!.join('\n')).toMatch(/Mensalistas de dezembro\n\n1\. Ana\n2\. Bia\n3\. Caio\n[\s\S]*quanto é a mensalidade/);
    const valor = await diz('44', PEPE);
    expect(valor![0]).toBe('Anotei, R$ 44 por mês');
    expect(valor!.join(' ')).toContain('com o Pix. São 3');
    expect(grupo).toEqual([]);
    expect((await diz('pode', PEPE))![0]).toContain('até quando');
    expect(grupo).toEqual([]);
    expect((await diz('até sexta', PEPE))!.join()).toMatch(/até dia 04\/12[\s\S]*Abri[\s\S]*corre junto/);
    expect(grupo[0]).toMatch(/1\. Ana ⏳\n2\. Bia ⏳\n3\. Caio ⏳[\s\S]*Pix chave@pix/);
    const de = await diz('Mande a lista atual no grupo e peca pra galera ir confirmando e pagando', PEPE);
    expect(de![0]).toBe('Mandei lá no grupo');
    expect(grupo.at(-1)).toMatch(/Mensalistas de dezembro - R\$ 44 até[\s\S]*1\. Ana ⏳\n2\. Bia ⏳\n3\. Caio ⏳[\s\S]*R\$ 44 no Pix chave@pix/);
    expect(interpretarMensalistas('como organizar os mensalistas?')).toBeNull();
    expect(interpretarMensalistas('manda a lista no grupo')).toBeNull();
    expect(interpretarMensalistas('manda a lista de quarta no grupo e fala pra pagarem a diaria')).toBeNull();
  });
  it('organizar com o valor e a data na mesma frase não pergunta de novo (01/12)', async () => {
    const r = (await diz('Agora vamos organizar os mensalistas de dezembro. O valor é 44 e vai até quarta', PEPE))!;
    expect(r.join()).toContain('Anotei, R$ 44 por mês, até quarta, 02/12');
    expect(r.join()).not.toContain('quanto é a mensalidade');
    expect(r.at(-1)).toContain('posso abrir');
    expect((await M.lerConfig(db))!.valorCentavos).toBe(4400);
    const seguir = (await diz('sim', PEPE))!.join();
    expect(seguir).not.toContain('até quando');
    if (!grupo.length) await diz('certo', PEPE);
    expect(grupo.join()).toContain('Mensalistas de dezembro - R$ 44 até quarta, 02/12');
  });
  it('"pode, menos o Caio": a prévia diz quem fica de fora', async () => {
    await gravarRecado(db, 'previas-do-grupo', '{}', SEG);
    await diz('Agora vamos organizar os mensalistas. O valor é 44 e vai até quarta', PEPE);
    expect((await diz('pode, menos o Caio', PEPE))!.join()).toContain('sem Caio, certo?');
    expect(grupo.join()).toBe('');
  });
  it('o "sim" a quem pede o valor muda de frase e dá o exemplo', async () => {
    await diz('Agora vamos organizar os mensalistas', PEPE);
    expect((await diz('sim', PEPE))![0]).toContain('Só falta o valor');
    expect((await diz('sim', PEPE))![0]).toBe('Me manda só o número, tipo 44');
    expect((await diz('44', PEPE))![0]).toContain('R$ 44');
  });
  it('lê o valor e a data no meio da frase, sem inventar', () => {
    expect(valorEPrazoNaFrase('o valor é 44 e vai até quarta')).toEqual({ valor: '44', ate: 'quarta' });
    expect(valorEPrazoNaFrase('a mensalidade de dezembro fica 50,00, limite dia 10')).toEqual({ valor: '50,00', ate: 'dia 10' });
    expect(valorEPrazoNaFrase('vamos organizar os mensalistas, 44 reais, até quarta')).toEqual({ valor: '44', ate: 'quarta' });
    expect(valorEPrazoNaFrase('por R$ 44 sem data')).toEqual({ valor: '44', ate: 'sem data' });
    for (const t of ['vamos organizar os mensalistas', 'organizar os 16 mensalistas', 'mensalistas do dia 10/12']) expect(valorEPrazoNaFrase(t)).toEqual({});
  });
  it('organizar com o valor já definido pergunta se abre; divulgar antes de abrir vira abrir', async () => {
    await M.definirValor(db, 4400, SEG);
    expect((await diz('bora acertar os mensalistas', PEPE))!.at(-1)).toContain('posso abrir');
    expect((await diz('fechado', PEPE))![0]).toContain('até quando');
    expect((await diz('sem data', PEPE))!.join()).toContain('Abri');
  });
  it('"Me mande os comandos" vale mesmo depois de o robô falar de outra coisa', async () => {
    db = await createTestDb();
    m = novo();
    await rotina(SEG);
    m.falouOutraCoisa();
    expect(await diz('Me mande os comandos', PEPE)).toEqual(COMO_FUNCIONA);
  });
  it('configurar nunca para no meio: abrir sem valor pergunta, e segue até o grupo', async () => {
    expect((await diz('abre a mensalidade', PEPE))!.join()).toContain('quanto é a mensalidade');
    expect((await diz('44 reais', PEPE))!.join()).toMatch(/Anotei, R\$ 44[\s\S]*Vou abrir/);
    expect((await diz('pode', PEPE))!.join()).toContain('até quando');
    expect((await diz('sem data', PEPE))!.join()).toContain('Abri');
    expect(grupo).toHaveLength(1);
  });
  it('mexer em quem é mensalista, com o mês fechado, já oferece abrir', async () => {
    await M.definirValor(db, 4400, SEG);
    await diz('tira o Caio dos mensalistas', PEPE);
    const r = await diz('sim', PEPE);
    expect(r!.at(-1)).toContain('posso abrir a cobrança');
    expect((await diz('bota o Davi de mensalista', PEPE))!.at(-1)).not.toContain('abrir');
    expect((await diz('sim', PEPE))!.at(-1)).toContain('posso abrir a cobrança');
    expect((await diz('pode', PEPE))!.join()).toContain('até quando');
    await diz('dia 10', PEPE);
    expect(await membros()).toEqual(['Ana', 'Bia', 'Davi']);
    expect(grupo.at(-1)).toContain('dia 10/12');
  });
  it('quem recebe o Pix sem o valor: pergunta o valor e guarda os dois; e "quem falta" com o mês fechado oferece abrir', async () => {
    expect((await diz('quem falta pagar o mês', PEPE))!.at(-1)).toContain('Quanto é a mensalidade');
    expect(await diz('e aí tudo bem?', PEPE)).toBeNull();
    expect((await diz('não', PEPE))![0]).toContain('quando quiser');
    await m.executar({ tipo: 'recebedor', nome: 'FULANO DE TAL' }, PEPE, SEG);
    expect((await diz('é 44', PEPE))!.join()).toContain('Vou abrir');
    expect((await M.lerConfig(db))?.recebedor).toBeTruthy();
    expect((await diz('quem falta pagar o mês', PEPE))!.join()).toContain('Posso abrir?');
    expect((await diz('sim', PEPE))!.join()).toContain('até quando');
  });
  it('dois pedidos na mesma mensagem: um "sim" só, e nenhum se perde', async () => {
    await M.definirValor(db, 4400, SEG);
    await m.executar({ tipo: 'tirar', nomes: ['Caio'], presenca: 'joga' }, PEPE, SEG);
    const r2 = await m.executar({ tipo: 'botar', nomes: ['Davi'] }, PEPE, SEG);
    expect(r2[0]).toMatch(/tirar Caio[\s\S]*E também[\s\S]*colocar Davi/);
    const feito = await diz('isso', PEPE);
    expect(feito!.join()).toMatch(/Tirei Caio[\s\S]*Davi é mensalista/);
    expect(await membros()).toEqual(['Ana', 'Bia', 'Davi']);
    // Em outra mensagem, a pergunta nova é outra.
    await m.executar({ tipo: 'botar', nomes: ['Zeca'] }, PEPE, em('2026-11-30T12:30:00'));
    expect((await m.textoDaPergunta(1, em('2026-11-30T12:30:00')))!).not.toContain('E também');
  });
  it('troca com quem sai jogando como diarista; mudar o valor na confirmação; "sim" para quem pediu valor', async () => {
    await diz('abre a mensalidade', PEPE);
    expect((await diz('sim', PEPE))![0]).toContain('Só falta o valor');
    await diz('bota 50', PEPE);
    const r2 = await diz('n, deixa 44', PEPE);
    expect(r2!.join()).toMatch(/R\$ 44 por mês[\s\S]*por R\$ 44/);
    await diz('não', PEPE);
    await m.executar({ tipo: 'trocar', sai: 'Caio', entra: 'Davi', presenca: 'joga' }, PEPE, SEG);
    expect((await diz('sim', PEPE))!.join()).toMatch(/entrou Davi[\s\S]*lista de quarta ainda não abriu/);
    for (const [t, v] of [['44', '44'], ['é 44 msm', '44'], ['44 conto', '44'], ['deixa 44,50', '44,50'], ['o Caio pagou 44', null], ['dia 10', null], ['sim', null]] as const) expect(valorSolto(t)).toBe(v);
  });
  it('tudo numa mensagem: troca, valor e data saem num "sim" só, com a lista certa no grupo', async () => {
    await m.executar({ tipo: 'trocar', sai: 'Caio', entra: 'Davi' }, PEPE, SEG);
    await m.executar({ tipo: 'valor', valor: '44' }, PEPE, SEG);
    const r2 = await m.executar({ tipo: 'prazo', ate: 'sexta' }, PEPE, SEG);
    expect(r2.join()).toMatch(/Juntando tudo[\s\S]*tirar Caio e colocar Davi[\s\S]*R\$ 44, até dia 04\/12/);
    expect((await diz('sim', PEPE))!.join()).toMatch(/entrou Davi[\s\S]*Abri/);
    expect(grupo.join()).toMatch(/até dia 04\/12\n\n1\. Ana ⏳\n2\. Bia ⏳\n3\. Davi ⏳/);
    expect(grupo.join()).not.toContain('Caio');
  });
  it('abrir com valor e data na própria frase', async () => {
    expect((await diz('abre a mensalidade de dezembro por 44 sem data', PEPE))!.join()).toContain('R$ 44');
    expect((await diz('pode', PEPE))!.join()).toContain('Abri');
    expect(grupo.join()).toContain('sem data limite');
    expect(interpretarMensalistas('abre a mensalidade até dia 10')).toEqual({ tipo: 'abrir', ate: 'ate dia 10' });
  });
  it('"não quero mexer agora" larga o assunto; conversa antes do pedido não vira nome', async () => {
    await diz('abre a mensalidade', PEPE);
    expect((await diz('nao quero mexer agora', PEPE))![0]).toBe('Beleza, sem pressa');
    expect(await m.retomar(1, SEG)).toBeNull();
    await abrir();
    await diz('Caio pagou a mensalidade');
    expect((await diz('na vdd o Caio não pagou a mensalidade'))![0]).toContain('tirar o pagamento de Caio');
    expect(interpretarMensalistas('mano, tira o Caio dos mensalistas')).toEqual({ tipo: 'tirar', nomes: ['Caio'] });
    expect(m.perguntouAgora(0, SEG)).toBe(true);
    expect(m.perguntouAgora(0, em('2026-11-30T12:01:00'))).toBe(false);
  });
  it('o pedido pela metade se completa com a resposta, sem repetir a frase inteira', async () => {
    await abrir();
    await diz('Fulano pagou a mensalidade');
    expect((await diz('é o Caio'))!.join()).toContain('Caio pagou dezembro');
    expect(await sit('Caio')).toBe('paga');
    expect((await diz('não cobra a Bia até o dia tal'))?.join() ?? '').toBeDefined();
    await m.executar({ tipo: 'pausar', nomes: ['Bia'], ate: 'logo' }, MARCO, SEG);
    expect((await diz('sexta'))![0]).toContain('não cobro Bia até 04/12');
  });
  it('"mostra a lista" com uma pergunta no ar é a lista, não a prévia', async () => {
    const { querVer } = await import('@/robo/mensalistas-comandos');
    for (const t of ['mostra a lista de mensalistas e quem falta pagar', 'mostra quem falta', 'como fica a lista?']) expect(querVer(t)).toBe(false);
    for (const t of ['mostra como vai ficar', 'mostra', 'qual o texto?', 'como vai sair?']) expect(querVer(t)).toBe(true);
    await abrir();
    await diz('lembra quem falta');
    expect((await diz('mostra a lista de mensalistas'))?.join() ?? '').not.toContain('Envio assim?');
  });
  it('nenhuma resposta sobre o mês termina no vazio', async () => {
    await abrir();
    const so = async (t: string, now = em('2026-11-30T14:00:00')) => (await diz(t, MARCO, now))!.at(-1)!;
    expect(await so('mensalistas')).toBe('Quer que eu lembre no grupo?');
    expect(await so('sim')).toBe('Quando cair algum comprovante eu te aviso');
    expect(await so('Ana pagou a mensalidade')).toContain('já lembrei no grupo');
    for (const n of ['Bia', 'Caio']) await diz(`${n} pagou a mensalidade`);
    await diz('o Zeca quer ser mensalista');
    expect(await so('quanto entrou este mês')).toBe('Tem vaga e Zeca quer entrar. Coloco nos mensalistas?');
    await so('sim');
    expect(await membros()).toContain('Zeca');
  });
  it('outro assunto não faz a pergunta sumir: ela volta uma vez', async () => {
    await M.definirValor(db, 4400, SEG);
    await diz('abre a mensalidade', PEPE);
    m.respondeu(1, m.quantasPerguntas(1));
    expect(await m.retomar(1, SEG)).toBe('E a mensalidade de dezembro, posso abrir?');
    expect(await m.retomar(1, SEG)).toBeNull();
    m.retomou(1);
    expect((await diz('pode', PEPE))!.join()).toContain('até quando');
  });
  it('antes de ir ao grupo o dono vê o resumo; mostra, acrescenta, e aprende depois de 3 "certo"', async () => {
    await abrir();
    await gravarRecado(db, 'previas-do-grupo', '{}', SEG);
    const h = (min: number) => new Date(SEG.getTime() + min * 60_000);
    const pede = async (min: number) => diz('manda os mensalistas no grupo e cobra o pessoal', PEPE, h(min));
    const n = grupo.length;
    const r1 = await pede(1);
    expect(r1).toHaveLength(1);
    expect(r1![0]).toMatch(/^Envio no grupo a lista dos mensalistas de dezembro e quem falta \(Ana, Bia e Caio\) com ⏳, R\$ 44 até quarta, 02\/12, com a chave Pix, pedindo o comprovante e chamando a galera pra garantir o horário, certo\?$/);
    expect((await diz('mostra como vai ficar', PEPE, h(2)))!.join()).toMatch(/1\. Ana ⏳\n2\. Bia ⏳\n3\. Caio ⏳[\s\S]*chave@pix[\s\S]*Envio assim\?$/);
    expect((await diz('acrescenta que é pra mandar até meio dia', PEPE, h(3)))!.join()).toContain('meio dia');
    expect(grupo).toHaveLength(n);
    expect((await diz('certo', PEPE, h(4)))![0]).toBe('Mandei lá no grupo');
    expect(grupo.at(-1)).toContain('meio dia');
    await pede(10);
    await diz('sim', PEPE, h(11));
    await pede(20);
    expect((await diz('sim', PEPE, h(21)))!.join()).toContain('Já peguei o jeito');
    const direto = await pede(30);
    expect(direto![0]).toBe('Mandei lá no grupo');
    await diz('me pergunta antes de mandar no grupo', PEPE, h(31));
    expect((await pede(40))![0]).toContain('certo?');
    expect((await diz('não', PEPE, h(41)))!.join()).toContain('O que eu mudo?');
  });
  it('quem pede não é o dono: a prévia vai para ele, e só depois sai no grupo', async () => {
    await abrir();
    await gravarRecado(db, 'previas-do-grupo', '{}', SEG);
    const n = grupo.length;
    const r = await diz('lembra quem falta', MARCO);
    expect(r!.at(-1)).toMatch(/Confirma|certo|Posso|Pode/);
    expect((await diz('sim', MARCO))![0]).toContain('dar o ok');
    expect(grupo).toHaveLength(n);
    expect(para(1).at(-1)).toMatch(/Marco pediu[\s\S]*certo\?/);
    expect((await diz('pode', PEPE))![0]).toContain('Lembrei no grupo');
    expect(grupo.length).toBe(n + 1);
  });
  it('agenda: lembra amanhã, na hora certa, uma vez; ver e cancelar; fora de hora e atrasado', async () => {
    await abrir();
    await gravarRecado(db, 'previas-do-grupo', '{}', SEG);
    const n = grupo.length;
    expect((await diz('lembra o pessoal amanha', PEPE))![0]).toMatch(/^Amanhã às 10h eu lembro no grupo quem ainda não tiver pago[\s\S]*certo\?$/);
    expect((await diz('sim', PEPE))![0]).toBe('Marquei pra amanhã às 10h');
    expect((await diz('o que tem agendado', PEPE))![0]).toContain('amanhã às 10h');
    await m.fazerAgendados(em('2026-12-01T09:59:00'));
    expect(grupo).toHaveLength(n);
    grupoFora = true;
    await m.fazerAgendados(em('2026-12-01T10:00:00'));
    expect(await lerAgendados(db)).toHaveLength(1);
    grupoFora = false;
    await m.fazerAgendados(em('2026-12-01T10:06:00'));
    await m.fazerAgendados(em('2026-12-01T10:12:00'));
    expect(grupo.slice(n).filter((x) => x.includes('chave@pix'))).toHaveLength(1);
    expect(para(1).at(-1)).toBe('Mandei no grupo o que tu tinha marcado');
    expect((await diz('lembra a galera amanhã às 23h', PEPE))![0]).toContain('só entre 9h e 21h');
    expect((await diz('às 18', PEPE))![0]).toContain('às 18h');
    await diz('sim', PEPE);
    expect((await diz('cancela o lembrete', PEPE))![0]).toContain('Cancelei');
    await agendar(db, { em: em('2026-12-01T10:00:00').toISOString(), oque: 'aviso', partes: ['oi'], quem: 1 }, SEG);
    await m.fazerAgendados(em('2026-12-01T19:00:00'));
    expect(grupo.at(-1)).not.toContain('oi');
    expect(para(1).at(-1)).toContain('fora do ar');
    expect(await lerAgendados(db)).toEqual([]);
  });
  it('aviso escrito: quem manda na pelada vê antes', async () => {
    await gravarRecado(db, 'previas-do-grupo', '{}', SEG);
    const r = await m.executar({ tipo: 'aviso', texto: 'Quarta começa 20h' }, PEPE, SEG);
    expect(r).toEqual(['Envio no grupo: "Quarta começa 20h", certo?']);
    await diz('sim', PEPE);
    expect(grupo.at(-1)).toBe('Quarta começa 20h');
  });
  it('mensagem repetida que o WhatsApp recusa não vira "entre 22h e 8h" às 15h', async () => {
    await abrir();
    grupoFora = true;
    grupoErro = 'zapgate recusou (duplicate_content): o mesmo texto acabou de ir para esta conversa';
    const r = (await m.executar({ tipo: 'aviso', texto: 'Galera, bora pagar' }, MARCO, em('2026-12-02T15:16:00'))).join(' ');
    expect(r).not.toMatch(/22h/);
    expect(r).toMatch(/acabou de ir/);
    grupoErro = 'zapgate recusou (hourly_limit): limite de mensagens por hora';
    expect((await diz('manda os mensalistas no grupo', MARCO, em('2026-12-02T15:20:00')))!.join(' ')).not.toMatch(/22h/);
    grupoErro = null;
    expect((await diz('manda os mensalistas no grupo', MARCO, em('2026-12-02T15:30:00')))!.join(' ')).toMatch(/22h e 8h/);
  });
  it('mensalistas no grupo: a lista com ⏳, o Pix, o comprovante e a chamada pra garantir o horário', async () => {
    await abrir();
    await diz('Ana pagou');
    grupo = [];
    expect((await diz('manda os mensalistas no grupo'))![0]).toBe('Mandei lá no grupo');
    const msg = grupo.at(-1)!.split(' | ');
    expect(msg[0]).toMatch(/1\. Ana ✅\n2\. Bia ⏳\n3\. Caio ⏳/);
    expect(msg.slice(1)).toEqual(['R$ 44 no Pix chave@pix', 'Quando pagar, manda o comprovante aqui', 'Galera, vamos garantir o horário da nossa pelada nesse mês de dezembro']);
  });
  it('a prévia da divulgação conta que vai a lista com quem falta e a chamada', async () => {
    await abrir();
    await diz('Ana pagou');
    await gravarRecado(db, 'previas-do-grupo', '{}', SEG);
    const r = (await diz('manda os mensalistas no grupo'))!.join(' ');
    expect(r).toMatch(/quem falta \(Bia e Caio\)/);
    expect(r).toMatch(/garantir o horário/);
  });
  // 02/12, 15:12: a IA mostrou a lista, o lembrete e o aviso, um de cada vez; cada prévia apagava a anterior,
  // o "certo" mandou só o aviso, e o segundo "certo" mandou o aviso de novo (recusado como repetido).
  it('lista, lembrete e aviso pedidos juntos viram uma prévia só, e o "certo" manda tudo numa vez', async () => {
    await abrir();
    await diz('Ana pagou');
    await gravarRecado(db, 'previas-do-grupo', '{}', SEG);
    grupo = [];
    const t = em('2026-12-02T15:12:00');
    await m.executar({ tipo: 'divulgar' }, PEPE, t);
    await m.executar({ tipo: 'lembrar' }, PEPE, t);
    const r = (await m.executar({ tipo: 'aviso', texto: 'Galera, vamos garantir o horário da nossa pelada nesse mês de dezembro\n\nQuem pagar me manda o comprovante' }, PEPE, t)).join(' ');
    expect(r).toMatch(/lista dos mensalistas/);
    expect(r).toMatch(/Quem pagar me manda o comprovante/);
    expect((await diz('certo', PEPE, em('2026-12-02T15:13:00')))![0]).toBe('Mandei lá no grupo');
    expect(grupo).toHaveLength(1);
    const msg = grupo[0].split(' | ');
    expect(msg[0]).toMatch(/1\. Ana ✅\n2\. Bia ⏳\n3\. Caio ⏳/);
    // A chamada já vai na cobrança: o aviso igual não sai duas vezes.
    expect(msg.filter((x) => /vamos garantir o horário/.test(x))).toHaveLength(1);
    expect(msg).toContain('Quem pagar me manda o comprovante');
  });
  it('dois avisos pedidos juntos viram um só', async () => {
    await gravarRecado(db, 'previas-do-grupo', '{}', SEG);
    await m.executar({ tipo: 'aviso', texto: 'Quarta começa 20h' }, PEPE, SEG);
    const r = await m.executar({ tipo: 'aviso', texto: 'Tragam colete' }, PEPE, SEG);
    expect(r.join(' ')).toMatch(/Quarta começa 20h[\s\S]*Tragam colete/);
    await diz('sim', PEPE);
    expect(grupo.at(-1)).toBe('Quarta começa 20h | Tragam colete');
  });
  it('pedidos separados (outra mensagem) não se juntam', async () => {
    await gravarRecado(db, 'previas-do-grupo', '{}', SEG);
    await m.executar({ tipo: 'aviso', texto: 'Quarta começa 20h' }, PEPE, SEG);
    const r = await m.executar({ tipo: 'aviso', texto: 'Tragam colete' }, PEPE, em('2026-11-30T12:05:00'));
    expect(r).toEqual(['Envio no grupo: "Tragam colete", certo?']);
  });
  it('a data limite se combina com o dono antes de abrir: data, sem data, e muda depois', async () => {
    await M.definirValor(db, 4400, SEG);
    await diz('abre a mensalidade', PEPE);
    const q = await diz('sim', PEPE);
    expect(q!.join()).toMatch(/até quando[\s\S]*quarta, 02\/12[\s\S]*sem data/);
    expect(grupo).toEqual([]);
    expect((await diz('bota pro dia 10', PEPE))![0]).toBe('Fechado, até dia 10/12');
    expect(grupo[0]).toContain('até dia 10/12');
    expect((await M.lerMes(db, MES))!.vencimento).toBe('2026-12-10');
    expect((await diz('sem data limite', PEPE))![0]).toContain('sem data');
    expect((await M.lerMes(db, MES))!.itens.every((i) => i.vencimento === SEM_DATA)).toBe(true);
    // Sem data, nunca pergunta se tira quem não pagou.
    await rotina(em('2026-12-10T11:00:00'));
    expect(para(0).join()).not.toContain('Tiro da lista');
  });
  it('quem confirma não é o dono: a data vai para o dono, e a resposta dele abre com as exceções', async () => {
    await M.definirValor(db, 4400, SEG);
    await diz('abre a mensalidade', MARCO);
    expect((await diz('sim, menos o Caio', MARCO))![0]).toContain('combinar a data limite');
    expect(para(1).at(-1)).toContain('até quando');
    expect((await diz('pode ser sem data', PEPE))![0]).toBe('Fechado, sem data limite');
    expect(grupo[0]).toMatch(/sem data limite\n\n1\. Ana ⏳\n2\. Bia ⏳\n3\.\n/);
    expect(await membros()).toEqual(['Ana', 'Bia']);
  });
  it('a data limite aceita o padrão, e o que não é data pergunta de novo', async () => {
    await M.definirValor(db, 4400, SEG);
    await diz('abre a mensalidade', PEPE);
    await diz('sim', PEPE);
    expect(await diz('oi', PEPE)).toBeNull();
    expect((await diz('pode', PEPE))![0]).toBe('Fechado, até quarta, 02/12');
    for (const [t, d] of [['sexta', '2026-12-04'], ['até dia 10', '2026-12-10'], ['pode ser 15/12', '2026-12-15'], ['sem data', SEM_DATA], ['não precisa de data', SEM_DATA]] as const) expect(lerPrazo(t, SEG)).toBe(d);
    for (const t of ['beleza', 'o Caio pagou', '']) expect(lerPrazo(t, SEG)).toBeNull();
    // O que se disse em 01/12 e ele não entendeu.
    for (const t of ['Sim mensalidade\nAté quarta 02/12', 'Quarta dia 02/12', 'Sim, o pagamento deve ser feito ate quarta dia 02/12', 'A data limite é 02/12', 'até quarta', 'pode ser na quarta, dia 2']) expect([t, lerPrazo(t, SEG)]).toEqual([t, '2026-12-02']);
    for (const t of ['não é quarta', 'quarta ou sexta', 'é dia 02/12 ou 05/12?', 'tem jogo quarta?', 'na segundo tempo']) expect([t, lerPrazo(t, SEG)]).toEqual([t, null]);
  });
  it('sai dos mensalistas e joga a mesma pelada como diarista, ou sai das duas listas', async () => {
    await abrir();
    const pelada = await obterPeladaDaSemana(db, SEG);
    const presenca = async (nome: string) => fotoDaPresenca(db as never, pelada.id, ids[nome]);
    expect((await presenca('Caio'))?.tipo).toBe('M');
    await confirmar(db, ids.Caio, SEG);
    await m.executar({ tipo: 'tirar', nomes: ['Caio'], presenca: 'joga' }, MARCO, SEG);
    expect((await diz('sim'))!.join()).toContain('na lista de quarta como diarista');
    expect(await presenca('Caio')).toMatchObject({ tipo: 'D', status: 'confirmado' });
    expect(await membros()).not.toContain('Caio');
    await m.executar({ tipo: 'tirar', nomes: ['Bia'], presenca: 'nao_joga' }, MARCO, SEG);
    await diz('sim');
    expect((await presenca('Bia'))?.status).toBe('removido');
    expect(await m.querSairPeloNome('Ana', 'joga', SEG)).toContain('segue na lista');
    expect(para(0).at(-1)).toMatch(/Ana disse no grupo[\s\S]*diarista/);
    expect(await membros()).toContain('Ana');
  });
  it('comprovante em dúvida: pergunta de quem é e a resposta marca', async () => {
    await abrir();
    await M.guardarDuvida(db, MES, { codigo: 'E1', mensagemId: 'x', pagador: 'MARIA', valorCentavos: 4400, quando: SEG });
    privado = [];
    await rotina(em('2026-11-30T12:10:00'));
    expect(privado[0].partes[0]).toContain('R$ 44 de MARIA');
    expect((await diz('é do Caio', PEPE, em('2026-11-30T12:20:00')))![0]).toContain('Caio pagou');
    expect(await M.duvidasAbertas(db, MES)).toEqual([]);
  });
  it('comprovante aceito: conta aos dois, juntando, uma vez', async () => {
    await abrir();
    const t = em('2026-12-01T09:00:00');
    await M.marcarPagas(db, MES, [ids.Ana], { quem: 'comprovante', descricao: 'x', now: t, origem: 'comprovante' });
    await M.anotarAviso(db, MES, 'novidade', t);
    privado = [];
    // Outro comprovante no meio não empurra o aviso para depois.
    await M.marcarPagas(db, MES, [ids.Bia], { quem: 'comprovante', descricao: 'y', now: em('2026-12-01T09:25:00'), origem: 'comprovante' });
    await M.anotarAviso(db, MES, 'novidade', em('2026-12-01T09:25:00'));
    await rotina(em('2026-12-01T09:29:00'));
    expect(privado).toEqual([]);
    await rotina(em('2026-12-01T09:31:00'));
    await rotina(em('2026-12-01T09:40:00'));
    expect(para(0)).toHaveLength(1);
    expect(para(0)[0]).toMatch(/Caiu a mensalidade de Ana e Bia[\s\S]*Quer que eu lembre/);
    // O próximo só meia hora depois do aviso anterior, e sem repetir a pergunta no mesmo dia.
    await M.marcarPagas(db, MES, [ids.Caio], { quem: 'comprovante', descricao: 'z', now: em('2026-12-01T09:35:00'), origem: 'comprovante' });
    await M.anotarAviso(db, MES, 'novidade', em('2026-12-01T09:35:00'));
    await rotina(em('2026-12-01T09:58:00'));
    expect(para(0)).toHaveLength(1);
    await rotina(em('2026-12-01T10:06:00'));
    expect(para(0).filter((x) => x.includes('Caiu a mensalidade de Caio'))).toHaveLength(1);
    expect(para(0)[1]).not.toContain('Quer que eu lembre');
  });
  it('a lista do site manda: quem o admin tirou por lá não é cobrado', async () => {
    await abrir();
    await definirMensalistas(db, MES, [ids.Ana]);
    await rotina(em('2026-12-03T10:30:00'));
    expect(privado.at(-1)!.partes[0]).toContain('falta Ana');
    expect(await db.select().from(jogadores).where(eq(jogadores.id, ids.Bia))).toHaveLength(1);
  });
});

describe('achados da revisão', () => {
  const pergunta = async () => {
    await abrir();
    await rotina(em('2026-12-03T10:30:00'));
  };
  const dez = em('2026-12-03T11:00:00');
  it.each(['o Caio nunca pagou', 'Ana disse que pagou', 'Bia nem pagou a mensalidade', 'João não e Caio pagou'])('"%s" não marca ninguém', async (t) => {
    await abrir();
    await diz(t);
    expect((await M.lerMes(db, MES))!.itens.filter((i) => i.situacao === 'paga')).toEqual([]);
  });
  it('sem cobrança aberta, "Caio pagou" segue o caminho da diária', async () => {
    expect(await diz('Caio pagou')).toBeNull();
  });
  it('"só tira o Caio" tira só o Caio, e mostra antes', async () => {
    await pergunta();
    expect((await diz('pode, mas só tira o Caio', MARCO, dez))!.join()).toContain('Vou tirar Caio da lista');
    expect(await membros()).toHaveLength(3);
    await diz('sim', MARCO, dez);
    expect(await membros()).toEqual(['Ana', 'Bia']);
  });
  it('"menos o Caio" mostra quem sai antes de tirar, e fecha a pergunta do outro', async () => {
    await pergunta();
    expect((await diz('pode, menos o Caio', MARCO, dez))!.join()).toContain('Vou tirar Ana e Bia');
    await diz('sim', MARCO, dez);
    expect(await membros()).toEqual(['Caio']);
    expect(await m.textoDaPergunta(1, dez)).toBeNull();
  });
  it('"sim" depois de outro assunto confirma do que se trata; "beleza" e "pode mandar" não fazem nada', async () => {
    await pergunta();
    m.respondeu(0, m.quantasPerguntas(0)); // respondeu sobre o ranking
    for (const t of ['beleza', 'pode mandar', 'show', 'ok']) expect(await diz(t, MARCO, dez)).toBeNull();
    expect(await membros()).toHaveLength(3);
    expect((await diz('sim', MARCO, dez))!.join()).toContain('É sobre isso?');
    expect(await membros()).toHaveLength(3);
    // Todos de uma vez não dá (o mês voltaria copiado do anterior): nada muda.
    expect((await diz('sim mensalidade', MARCO, dez))!.join()).toContain('pelo menos 1');
    expect(await membros()).toHaveLength(3);
  });
  it('a IA também confirma de novo fora da hora', async () => {
    await pergunta();
    m.falouOutraCoisa();
    expect((await m.responderPelaIA('sim', {}, MARCO, dez)).join()).toContain('tirar dos mensalistas');
    expect(await membros()).toHaveLength(3);
  });
  it('comprovante em dúvida: frase com o nome não marca; fora da hora, só "é do Caio"', async () => {
    await abrir();
    await M.guardarDuvida(db, MES, { codigo: null, mensagemId: 'x', pagador: 'MARIA', valorCentavos: 4400, quando: SEG });
    await rotina(em('2026-11-30T12:10:00'));
    const t = em('2026-11-30T12:20:00');
    for (const f of ['Caio machucou', 'Caio vai hoje', 'Caio pagou a diária']) await diz(f, MARCO, t);
    expect(await sit('Caio')).toBe('aberta');
    m.falouOutraCoisa();
    expect(await diz('Caio', MARCO, t)).toBeNull();
    expect(await diz('não', MARCO, t)).toBeNull();
    expect(await M.duvidasAbertas(db, MES)).toHaveLength(1);
    await diz('é do Caio', MARCO, t);
    expect(await sit('Caio')).toBe('paga');
  });
  it('dúvida de dezembro não volta em janeiro', async () => {
    await abrir();
    await M.guardarDuvida(db, MES, { codigo: null, mensagemId: 'x', pagador: 'MARIA', valorCentavos: 4400, quando: SEG });
    await M.abrirMes(db, '2027-01', em('2026-12-31T10:00:00'), 'x');
    privado = [];
    await rotina(em('2026-12-31T10:30:00'));
    expect(para(0).join()).not.toContain('MARIA');
  });
  it('dívida do mês anterior: pergunta qual mês, e o mês dito vale', async () => {
    await abrir();
    const jan = em('2026-12-31T10:00:00');
    await M.abrirMes(db, '2027-01', jan, 'x');
    expect((await diz('Caio pagou a mensalidade', MARCO, jan))!.join()).toContain('Caio deve janeiro e dezembro');
    await diz('Caio pagou a mensalidade de dezembro', MARCO, jan);
    await diz('sim', MARCO, jan);
    expect(await sit('Caio')).toBe('paga');
    expect((await M.lerMes(db, '2027-01'))!.itens.find((i) => i.nome === 'Caio')!.situacao).toBe('aberta');
  });
  it('recado que não sai (silêncio) é entregue depois, uma vez', async () => {
    await abrir();
    const real = privado;
    const fora = novo();
    (fora as unknown as { d: { enviarGestor: () => Promise<void> } }).d.enviarGestor = async () => {
      throw new Error('silêncio');
    };
    await fora.recado(['Chegou um comprovante e não marquei'], SEG);
    real.length = 0;
    await rotina(em('2026-12-01T08:30:00'));
    await rotina(em('2026-12-01T08:40:00'));
    expect(para(0)).toEqual(['Chegou um comprovante e não marquei']);
  });
});

it('nenhuma mensagem de mensalistas sai em bloco', async () => {
  await abrir();
  await rotina(em('2026-12-01T10:05:00'));
  await diz('lembra quem falta');
  const tudo = [...privado.flatMap((p) => p.partes), ...grupo.flatMap((g) => g.split(' | ')), ...(await diz('ajuda mensalistas'))!, ...(await diz('mensalistas'))!];
  expect(tudo.length).toBeGreaterThan(15);
  // A lista dos mensalistas sai inteira, como a de presença; o resto é conversa.
  for (const t of tudo.filter((x) => !/^Mensalistas de /u.test(x))) expect(t).not.toMatch(/\n|^[•\-]/);
});

describe('grupo de organização: uma pergunta só, e vale onde foi feita', () => {
  const ORG = 'organizacao';
  const avisos: { i: number; partes: string[] }[] = [];
  const comOrg = () => {
    avisos.length = 0;
    return new Mensalistas({ db, gestores: 1, dono: 0, org: () => ORG, pixChave: 'chave@pix', enviarGrupo: async (p: string[]) => void grupo.push(...p), enviarGestor: async (i: number, partes: string[]) => void avisos.push({ i, partes }), cobrarDiaria: () => true, naoCobrarDiaria: () => {}, diariaDe: () => null, marcarDiaria: (n: string) => n, log: () => {}, rng: () => 0 } as never);
  };
  const ana: Gestor = { indice: 0, nome: 'Ana', local: ORG };
  const bia: Gestor = { indice: 0, nome: 'Bia', local: ORG };
  const biaPriv: Gestor = { indice: 0, nome: 'Bia', local: 'privado:1' };
  it('um pergunta, o outro responde, e ninguém recebe no privado', async () => {
    const k = comOrg();
    await k.tratar('Agora vamos organizar os mensalistas. O valor é 44 e vai até quarta', ana, SEG);
    const r = (await k.tratar('sim, pode abrir', bia, SEG))!.join();
    expect(r).toContain('Abri a mensalidade de dezembro');
    expect(grupo.join()).toContain('Mensalistas de dezembro');
    expect(avisos).toEqual([]);
  });
  it('um "sim" no privado não responde à pergunta do grupo: mostra do que se trata e espera', async () => {
    const k = comOrg();
    await k.tratar('Agora vamos organizar os mensalistas. O valor é 44 e vai até quarta', ana, SEG);
    const r = (await k.tratar('sim', biaPriv, SEG))!;
    expect(r[0]).toBe('Tenho uma pergunta aberta lá no grupo');
    expect(r.at(-1)).toBe('É sobre isso?');
    expect(await M.lerMes(db, MES)).toBeNull();
    // Agora a pergunta é do privado: um "sim" no grupo não age sozinho.
    expect((await k.tratar('sim', ana, SEG))!.at(-1)).toBe('É sobre isso?');
    expect(await M.lerMes(db, MES)).toBeNull();
    expect((await k.tratar('sim', ana, SEG))!.join()).toContain('Abri a mensalidade');
  });
  it('o que se muda no privado é contado no grupo, uma vez; no grupo, não se repete', async () => {
    const k = comOrg();
    await k.tratar('a mensalidade custa 50', biaPriv, SEG);
    expect(avisos.map((a) => a.partes.join())).toEqual(['Bia botou a mensalidade de dezembro por R$ 50']);
    avisos.length = 0;
    await k.tratar('bota o Davi de mensalista', biaPriv, SEG);
    await k.tratar('sim', biaPriv, SEG);
    expect(avisos.filter((a) => a.partes.join().startsWith('Bia:'))).toHaveLength(1);
    avisos.length = 0;
    await k.tratar('tira o Davi dos mensalistas', ana, SEG);
    await k.tratar('sim', ana, SEG);
    expect(avisos).toEqual([]);
  });
  it('um "não" no privado que encerra a pergunta do grupo é contado lá', async () => {
    const k = comOrg();
    await k.tratar('Agora vamos organizar os mensalistas. O valor é 44 e vai até quarta', ana, SEG);
    await k.tratar('sim', biaPriv, SEG);
    avisos.length = 0;
    await k.tratar('não', biaPriv, SEG);
    expect(avisos.map((a) => a.partes[0])[0]).toMatch(/^Bia respondeu que não/);
  });
  it('"sim" no privado com o valor esperando no grupo: diz qual é a pergunta', async () => {
    const k = comOrg();
    await k.tratar('Agora vamos organizar os mensalistas', ana, SEG);
    expect((await k.tratar('sim', biaPriv, SEG))![0]).toBe('Tenho uma pergunta aberta lá no grupo');
  });
  it('no grupo, responder outro organizador sem perguntar não tira a vez da pergunta de quem pediu (03/12)', async () => {
    const k = comOrg();
    const antes = k.quantasPerguntas(0);
    await k.tratar('bota o Davi de mensalista', ana, SEG);
    k.respondeu(0, antes, ORG, 'Ana');
    // A Bia falou de outra coisa e eu respondi sem perguntar nada.
    k.respondeu(0, k.quantasPerguntas(0), ORG, 'Bia');
    const r = (await k.responderPelaIA('sim', {}, ana, SEG)).join();
    expect(r).not.toContain('Vou colocar');
    expect((await M.nomesDosMensalistas(db, MES)).map((x) => x.nome)).toContain('Davi');
  });
  it('no grupo, quem pediu mudar de assunto ainda tira a vez da pergunta', async () => {
    const k = comOrg();
    const antes = k.quantasPerguntas(0);
    await k.tratar('bota o Davi de mensalista', ana, SEG);
    k.respondeu(0, antes, ORG, 'Ana');
    k.respondeu(0, k.quantasPerguntas(0), ORG, 'Ana');
    expect((await k.responderPelaIA('sim', {}, ana, SEG)).join()).toContain('Vou colocar');
  });
  it('a pergunta do grupo não é retomada no privado', async () => {
    const k = comOrg();
    await k.tratar('Agora vamos organizar os mensalistas. O valor é 44', ana, SEG);
    k.respondeu(0, k.quantasPerguntas(0), ORG);
    expect(await k.retomar(0, SEG, 'privado:1')).toBeNull();
    expect(await k.retomar(0, SEG, ORG)).toContain('mensalidade');
  });
});

describe('sair dos mensalistas pelo grupo da pelada (01/12)', () => {
  it('lê o pedido, e o que não é', () => {
    for (const t of ['me tira dos mensalistas', 'Me remove da lista de mensalistas, por favor', 'não quero mais ser mensalista', 'sai da mensalidade', 'quero sair dos mensalistas', 'vou sair da mensalidade', 'cancela minha mensalidade', 'não vou ser mensalista esse mês']) expect([t, pedeParaSairDosMensalistas(t)?.nome]).toEqual([t, null]);
    for (const t of ['remove Rodrigo dos mensalistas', 'tira o rodrigo da mensalidade', 'Pode tirar o Rodrigo da lista de mensalistas']) expect([t, pedeParaSairDosMensalistas(t)?.nome]).toEqual([t, 'rodrigo']);
    for (const t of ['me tira da lista', 'não me tira dos mensalistas', 'remove Rodrigo', 'quem são os mensalistas?', 'me tira dos mensalistas?', 'quero ser mensalista', 'Tira Rodrigo dessa lista']) expect([t, pedeParaSairDosMensalistas(t)]).toEqual([t, null]);
    expect(pedeParaSairDosMensalistas('me tira dos mensalistas mas vou jogar quarta')).toEqual({ nome: null, presenca: 'joga' });
  });
  it('pedido por organizador vira a mesma pergunta, com o nome de quem pediu', async () => {
    privado = [];
    expect(await m.querSairPeloNome('Caio', null, SEG, 'Ana')).toBe('Beleza, perguntei pro pessoal da organização');
    expect(privado[0].partes[0]).toContain('Ana pediu no grupo pra tirar Caio');
    const antes = privado.length;
    expect(await m.querSairPeloNome('Caio', null, SEG, 'Bia')).toContain('tô esperando');
    expect(privado.length).toBe(antes);
    // A própria pessoa não precisa esperar.
    expect(await m.querSairPeloNome('Caio', null, SEG)).toContain('te tirei dos mensalistas');
    expect(await m.querSairPeloNome('Zeca', null, SEG, 'Ana')).toContain('Não achei Zeca');
  });
});

describe('entrar e sair dos mensalistas por conta própria (01/12)', () => {
  it('sai na hora, avisa a organização e dá para desfazer; a presença não muda de lugar sozinha', async () => {
    await abrir();
    privado = [];
    expect(await m.querSairPeloNome('Caio', null, SEG)).toContain('Beleza Caio, te tirei dos mensalistas de dezembro');
    expect(await membros()).toEqual(['Ana', 'Bia']);
    expect(privado.map((p) => p.partes.join()).join()).toContain('Caio saiu dos mensalistas de dezembro, pediu lá no grupo');
    expect(await m.querSairPeloNome('Caio', null, SEG)).toContain('não tá na lista de mensalistas');
  });
  it('quem já pagou não sai sozinho: a organização decide', async () => {
    await abrir();
    await M.marcarPagas(db, MES, [ids.Caio], { quem: 'x', descricao: 'y', now: SEG, origem: 'manual' });
    privado = [];
    expect(await m.querSairPeloNome('Caio', null, SEG)).toContain('vou falar com o pessoal da mensalidade');
    expect(await membros()).toContain('Caio');
    expect(privado[0].partes.join()).toContain('Posso tirar?');
  });
  it('entra na hora se há vaga, mas só vale quando paga; volta depois de ter saído', async () => {
    await abrir();
    privado = [];
    const r = await m.interessadoPeloNome('Zeca', SEG);
    expect(r).toContain('Te botei nos mensalistas de dezembro, Zeca');
    expect(r).toContain('Só vale quando pagar, R$ 44 no Pix chave@pix');
    expect(await membros()).toContain('Zeca');
    expect(await sit('Zeca')).toBe('aberta');
    expect(privado.map((p) => p.partes.join()).join()).toContain('Zeca entrou nos mensalistas');
    await m.querSairPeloNome('Zeca', null, SEG);
    expect(await membros()).not.toContain('Zeca');
    expect(await m.interessadoPeloNome('Zeca', SEG)).toContain('Te botei');
  });
  it('a vaga é de quem pediu antes, e nome desconhecido não entra', async () => {
    await abrir();
    const extra = await Promise.all(Array.from({ length: 12 }, async (_, i) => (await db.insert(jogadores).values({ nome: `Extra${i}` }).returning())[0].id));
    await definirMensalistas(db, MES, [ids.Ana, ids.Bia, ids.Caio, ...extra]);
    await diz('o Davi quer ser mensalista');
    expect(await m.interessadoPeloNome('Zeca', SEG)).toContain('fila de mensalista');
    expect(await membros()).not.toContain('Zeca');
    expect(await m.interessadoPeloNome('Fulano', SEG)).toContain('Não sei quem você é');
  });
});
