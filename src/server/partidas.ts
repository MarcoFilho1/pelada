import { and, asc, desc, eq, inArray, isNotNull, isNull, ne } from 'drizzle-orm';
import type { DB } from '@/db/client';
import { jogadores, lances, partidaJogadores, partidas, peladas, timeCompletes, timeJogadores, times } from '@/db/schema';
import {
  chanceDoA,
  filaDaNoite,
  moedaDaProxima,
  placar,
  resultadoDoPlacar,
  sugerirEncerrar,
  tempoDeJogoMs,
  type Cronometro,
  type Lado,
  type Placar,
  type Resultado,
  type TipoLance,
} from '@/domain/partida';
import { linhaDoTempo, type EventoDaLinha } from '@/domain/linha-do-tempo';
import type { Cor, JogadorNota } from '@/domain/sorteio';
import { dataDe } from '@/domain/tempo';
import { ErroDeValidacao } from './erros';

type Tx = Parameters<Parameters<DB['transaction']>[0]>[0];
type Partida = typeof partidas.$inferSelect;
type Pelada = typeof peladas.$inferSelect;

export type MotivoPartida =
  | 'pelada_inexistente'
  | 'pelada_nao_e_hoje'
  | 'pelada_cancelada'
  | 'mesmo_time'
  | 'time_vazio'
  | 'time_inexistente'
  | 'partida_em_andamento'
  | 'partida_inexistente'
  | 'ja_encerrada'
  | 'nao_encerrada'
  | 'fora_da_partida'
  | 'lance_inexistente'
  | 'completes_demais'
  | 'completa_invalido'
  | 'ausente_invalido'
  | 'goleiro_invalido'
  | 'sem_empate'
  | 'horario_invalido';

const MENSAGENS: Record<MotivoPartida, string> = {
  pelada_inexistente: 'Essa pelada não existe mais. Recarregue a página.',
  pelada_nao_e_hoje: 'Só dá para iniciar partida no dia da pelada.',
  pelada_cancelada: 'A pelada de hoje foi cancelada. Para jogar, tire o cancelamento em Pelada.',
  mesmo_time: 'Escolha dois times diferentes.',
  time_vazio: 'Os dois times precisam de pelo menos um jogador ativo.',
  time_inexistente: 'Esse time não existe mais nesta pelada. Recarregue a página.',
  partida_em_andamento: 'Já tem uma partida em andamento. Encerre essa antes de começar outra.',
  partida_inexistente: 'Essa partida não existe mais. Recarregue a página.',
  ja_encerrada: 'Essa partida já foi encerrada.',
  nao_encerrada: 'Só dá para corrigir uma partida já encerrada.',
  fora_da_partida: 'Esse jogador não está nesta partida.',
  lance_inexistente: 'Esse lance não é desta partida ou já foi apagado. Recarregue a página.',
  completes_demais: 'Tem mais gente completando do que vagas de COMPLETE no time.',
  completa_invalido: 'Quem completa precisa ser jogador ativo, de fora dos dois times da partida, e não pode repetir.',
  ausente_invalido: 'Quem faltou precisa ser jogador do próprio time, e não pode repetir.',
  sem_empate: 'A moeda só vale para uma partida encerrada empatada.',
  horario_invalido: 'O horário dessa partida não é desta pelada.',
  goleiro_invalido: 'O goleiro precisa ser jogador ativo, de fora dos dois times e de quem completa, e um para cada time.',
};

export class ErroPartida extends ErroDeValidacao {
  constructor(public readonly motivo: MotivoPartida) {
    super(MENSAGENS[motivo]);
    this.name = 'ErroPartida';
  }
}

export type LanceNovo = { jogadorId: number; tipo: TipoLance };
/** Goleiro de cada lado (id do jogador), ou null para jogar sem. */
export type Goleiros = { A: number | null; B: number | null };

/**
 * Trava a linha da pelada. Tudo que mexe em partidas e times da mesma pelada (iniciar, anotar,
 * desfazer, encerrar, corrigir, mover jogador) anda uma operação de cada vez: dois admins no
 * mesmo jogo não se atropelam.
 */
async function travarPelada(tx: Tx, peladaId: number): Promise<{ data: string; estadoManual: Pelada['estadoManual'] }> {
  const [p] = await tx
    .select({ data: peladas.data, estadoManual: peladas.estadoManual })
    .from(peladas)
    .where(eq(peladas.id, peladaId))
    .for('update');
  if (!p) throw new ErroPartida('pelada_inexistente');
  return p;
}

/** Trava a pelada da partida e lê a partida já com a trava (o estado lido antes podia mudar). */
async function travarPartida(tx: Tx, partidaId: number): Promise<Partida> {
  const [antes] = await tx.select({ peladaId: partidas.peladaId }).from(partidas).where(eq(partidas.id, partidaId));
  if (!antes) throw new ErroPartida('partida_inexistente');
  await travarPelada(tx, antes.peladaId);
  const [p] = await tx.select().from(partidas).where(eq(partidas.id, partidaId));
  return p;
}

const cronometroDe = (p: Partida): Cronometro => ({ iniciadaEm: p.iniciadaEm, pausadoMs: p.pausadoMs, pausadaEm: p.pausadaEm });

/** Lado de cada jogador da foto do elenco. */
async function ladosDaPartida(db: DB | Tx, partidaId: number): Promise<Map<number, Lado>> {
  const elenco = await db
    .select({ jogadorId: partidaJogadores.jogadorId, lado: partidaJogadores.lado })
    .from(partidaJogadores)
    .where(eq(partidaJogadores.partidaId, partidaId));
  return new Map(elenco.map((j) => [j.jogadorId, j.lado]));
}

async function placarDaPartida(db: DB | Tx, partidaId: number): Promise<Placar> {
  const ls = await db.select({ jogadorId: lances.jogadorId, tipo: lances.tipo }).from(lances).where(eq(lances.partidaId, partidaId));
  return placar(ls, await ladosDaPartida(db, partidaId));
}

/** Violação (23505) do índice `partidas_uma_aberta_por_pelada`; os drivers põem o erro do Postgres em `cause`. */
export function violouUmaAberta(e: unknown): boolean {
  const pg = (e as { cause?: unknown })?.cause ?? e;
  const { code, constraint } = (pg ?? {}) as { code?: string; constraint?: string };
  return code === '23505' && constraint === 'partidas_uma_aberta_por_pelada';
}

type LinhaDoElenco = { jogadorId: number; lado: Lado; completando?: boolean; goleiro?: boolean };

/**
 * A foto do elenco de uma partida entre dois times da pelada, já conferida: os dois times (só os
 * ativos), quem completa cada lado e os goleiros. Lança `ErroPartida` com o motivo. Usada ao
 * iniciar uma partida pelo site e ao gravar uma partida anotada no app.
 */
async function elencoConferido(
  tx: Tx,
  peladaId: number,
  timeAId: number,
  timeBId: number,
  completam: { A: number[]; B: number[] },
  goleiros: Goleiros,
  /** Quem é do time mas não veio (só nas partidas anotadas no app): fica fora da foto e abre uma vaga. */
  ausentes: { A: number[]; B: number[] } = { A: [], B: [] },
): Promise<LinhaDoElenco[]> {
  if (timeAId === timeBId) throw new ErroPartida('mesmo_time');
  const daPelada = await tx
    .select({ id: times.id })
    .from(times)
    .where(and(eq(times.peladaId, peladaId), inArray(times.id, [timeAId, timeBId]), isNull(times.arquivadoEm)));
  if (daPelada.length !== 2) throw new ErroPartida('time_inexistente');

  const elenco = await tx
    .select({ timeId: timeJogadores.timeId, jogadorId: timeJogadores.jogadorId })
    .from(timeJogadores)
    .innerJoin(jogadores, eq(jogadores.id, timeJogadores.jogadorId))
    .where(and(inArray(timeJogadores.timeId, [timeAId, timeBId]), eq(jogadores.ativo, true)));
  const doTime = (timeId: number) => elenco.filter((j) => j.timeId === timeId);
  // Quem faltou tem de ser do próprio time (e uma vez só); cada falta abre uma vaga para quem completa.
  for (const [faltam, timeId] of [[ausentes.A, timeAId], [ausentes.B, timeBId]] as const) {
    const ids = new Set(doTime(timeId).map((j) => j.jogadorId));
    if (new Set(faltam).size !== faltam.length || faltam.some((id) => !ids.has(id))) throw new ErroPartida('ausente_invalido');
  }
  const ladoA = doTime(timeAId).filter((j) => !ausentes.A.includes(j.jogadorId));
  const ladoB = doTime(timeBId).filter((j) => !ausentes.B.includes(j.jogadorId));
  // Um time inteiro de fora ainda joga se alguém completa; sem ninguém em campo, não.
  if (!doTime(timeAId).length || !doTime(timeBId).length) throw new ErroPartida('time_vazio');
  if (!(ladoA.length + completam.A.length) || !(ladoB.length + completam.B.length)) throw new ErroPartida('time_vazio');

  const completes = await tx
    .select({ timeId: timeCompletes.timeId })
    .from(timeCompletes)
    .where(inArray(timeCompletes.timeId, [timeAId, timeBId]));
  const vagas = (timeId: number) => completes.filter((c) => c.timeId === timeId).length;
  if (completam.A.length > vagas(timeAId) + ausentes.A.length || completam.B.length > vagas(timeBId) + ausentes.B.length) {
    throw new ErroPartida('completes_demais');
  }
  const escolhidos = [...completam.A, ...completam.B];
  if (escolhidos.length) {
    const noElenco = new Set(elenco.map((j) => j.jogadorId));
    const donosDosTimes = await tx
      .select({ jogadorId: timeJogadores.jogadorId })
      .from(timeJogadores)
      .where(inArray(timeJogadores.timeId, [timeAId, timeBId]));
    const dosDoisTimes = new Set([...noElenco, ...donosDosTimes.map((j) => j.jogadorId)]);
    const ativos = await tx
      .select({ id: jogadores.id })
      .from(jogadores)
      .where(and(inArray(jogadores.id, escolhidos), eq(jogadores.ativo, true)));
    const repetido = new Set(escolhidos).size !== escolhidos.length;
    if (repetido || ativos.length !== escolhidos.length || escolhidos.some((id) => dosDoisTimes.has(id))) {
      throw new ErroPartida('completa_invalido');
    }
  }

  const gks = [goleiros.A, goleiros.B].filter((g): g is number => g !== null);
  if (gks.length) {
    const donos = await tx
      .select({ jogadorId: timeJogadores.jogadorId })
      .from(timeJogadores)
      .where(inArray(timeJogadores.timeId, [timeAId, timeBId]));
    const ocupados = new Set([...elenco.map((j) => j.jogadorId), ...donos.map((j) => j.jogadorId), ...escolhidos]);
    const ativos = await tx
      .select({ id: jogadores.id })
      .from(jogadores)
      .where(and(inArray(jogadores.id, gks), eq(jogadores.ativo, true)));
    if (new Set(gks).size !== gks.length || ativos.length !== gks.length || gks.some((id) => ocupados.has(id))) {
      throw new ErroPartida('goleiro_invalido');
    }
  }

  return [
    ...ladoA.map((j) => ({ jogadorId: j.jogadorId, lado: 'A' as const })),
    ...ladoB.map((j) => ({ jogadorId: j.jogadorId, lado: 'B' as const })),
    ...completam.A.map((jogadorId) => ({ jogadorId, lado: 'A' as const, completando: true })),
    ...completam.B.map((jogadorId) => ({ jogadorId, lado: 'B' as const, completando: true })),
    ...(goleiros.A === null ? [] : [{ jogadorId: goleiros.A, lado: 'A' as const, goleiro: true }]),
    ...(goleiros.B === null ? [] : [{ jogadorId: goleiros.B, lado: 'B' as const, goleiro: true }]),
  ];
}

/**
 * Começa uma partida entre dois times da pelada de hoje e grava a foto do elenco (só os jogadores
 * ativos de cada time, com o lado). A foto não muda se os times forem editados depois.
 * Uma partida de cada vez por pelada.
 *
 * `completam` diz quem completa cada lado só nesta partida (entra na foto com `completando`): no
 * máximo um jogador por COMPLETE do time, ativo, de fora dos dois times que jogam, sem repetir.
 * Menos ids que COMPLETEs = jogar com um a menos.
 *
 * `goleiros` (opcional, um por lado): alguém ativo de fora dos dois times e de quem completa. Entra
 * na foto com `goleiro`: os gols dele contam para o lado, mas a partida não conta como jogo dele.
 */
export async function iniciarPartida(
  db: DB,
  peladaId: number,
  timeAId: number,
  timeBId: number,
  now: Date,
  completam: { A: number[]; B: number[] } = { A: [], B: [] },
  goleiros: Goleiros = { A: null, B: null },
): Promise<number> {
  if (timeAId === timeBId) throw new ErroPartida('mesmo_time');
  return db.transaction(async (tx) => {
    const pelada = await travarPelada(tx, peladaId);
    if (pelada.data !== dataDe(now)) throw new ErroPartida('pelada_nao_e_hoje');
    if (pelada.estadoManual === 'cancelada') throw new ErroPartida('pelada_cancelada');

    const [rolando] = await tx
      .select({ id: partidas.id })
      .from(partidas)
      .where(and(eq(partidas.peladaId, peladaId), isNull(partidas.encerradaEm)))
      .limit(1);
    if (rolando) throw new ErroPartida('partida_em_andamento');

    const elenco = await elencoConferido(tx, peladaId, timeAId, timeBId, completam, goleiros);

    // A conferência acima já cobre quase tudo (a pelada está travada); o índice único é a rede de segurança.
    const [partida] = await tx
      .insert(partidas)
      .values({ peladaId, timeAId, timeBId, iniciadaEm: now })
      .returning({ id: partidas.id })
      .catch((e: unknown) => {
        throw violouUmaAberta(e) ? new ErroPartida('partida_em_andamento') : e;
      });
    await tx.insert(partidaJogadores).values(elenco.map((l) => ({ partidaId: partida.id, ...l })));
    return partida.id;
  });
}

/** Uma partida inteira, anotada no app do celular sem internet e enviada depois. */
export type PartidaDoApp = {
  /** A identificação que o app criou: reenviar a mesma não grava de novo. */
  origem: string;
  timeAId: number;
  timeBId: number;
  iniciadaEm: Date;
  encerradaEm: Date;
  /** O tempo que o cronômetro ficou parado. */
  pausadoMs: number;
  /** No empate, o lado que ganhou na moeda (null: moeda não jogada). */
  desempate: Lado | null;
  completam: { A: number[]; B: number[] };
  /** Quem é do time e não veio nesta noite: fora da foto, e a vaga dele pode ser completada. */
  ausentes?: { A: number[]; B: number[] };
  goleiros: Goleiros;
  /** Na ordem em que aconteceram. `tempoMs`: o tempo de jogo na hora do toque (null: posto depois, na correção). */
  lances: { jogadorId: number; tipo: TipoLance; tempoMs: number | null }[];
  /** A partida foi corrigida no app depois de enviada: os lances que vêm aqui ficam no lugar dos gravados. */
  substituir?: boolean;
};

/** Os lances do app prontos para o banco. O `criadoEm` segue a ordem dos toques (a linha do tempo e o Desfazer do site ordenam por ele). */
function lancesDoApp(partidaId: number, iniciadaEm: Date, encerradaEm: Date, ls: PartidaDoApp['lances']) {
  return ls.map((l, i) => ({
    partidaId,
    jogadorId: l.jogadorId,
    tipo: l.tipo,
    tempoMs: l.tempoMs,
    criadoEm: new Date((l.tempoMs === null ? encerradaEm.getTime() : Math.min(iniciadaEm.getTime() + l.tempoMs, encerradaEm.getTime())) + i),
  }));
}

/** Até quando depois da pelada uma partida do app ainda é dela: 6h da manhã seguinte (Recife). */
function limiteDaNoite(dataPelada: string): Date {
  const d = new Date(`${dataPelada}T06:00:00-03:00`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d;
}

/**
 * Grava uma partida já encerrada, anotada no app: a partida, a foto do elenco e os lances, tudo ou
 * nada. As conferências do elenco são as mesmas de iniciar pelo site. O resultado sai do placar.
 * Devolve `gravada` com o id, ou `repetida` se essa `origem` já estava no banco (o app reenviou
 * depois de uma resposta que se perdeu).
 */
export async function gravarPartidaDoApp(
  db: DB,
  peladaId: number,
  p: PartidaDoApp,
): Promise<{ id: number; situacao: 'gravada' | 'repetida' | 'corrigida' }> {
  return db.transaction(async (tx) => {
    const pelada = await travarPelada(tx, peladaId);
    const [ja] = await tx
      .select({ id: partidas.id, iniciadaEm: partidas.iniciadaEm, encerradaEm: partidas.encerradaEm })
      .from(partidas)
      .where(eq(partidas.origem, p.origem));
    if (ja && p.substituir && ja.encerradaEm) {
      // Corrigida no app: o elenco é o da foto já gravada; só os lances e o resultado mudam.
      await travarPartida(tx, ja.id);
      const lados = await ladosDaPartida(tx, ja.id);
      if (p.lances.some((l) => !lados.has(l.jogadorId))) throw new ErroPartida('fora_da_partida');
      await tx.delete(lances).where(eq(lances.partidaId, ja.id));
      if (p.lances.length) await tx.insert(lances).values(lancesDoApp(ja.id, ja.iniciadaEm, ja.encerradaEm, p.lances));
      const resultado = resultadoDoPlacar(placar(p.lances, lados));
      await tx
        .update(partidas)
        .set({ resultado, desempate: resultado === 'empate' ? p.desempate : null })
        .where(eq(partidas.id, ja.id));
      return { id: ja.id, situacao: 'corrigida' as const };
    }
    if (ja) return { id: ja.id, situacao: 'repetida' as const };
    if (pelada.estadoManual === 'cancelada') throw new ErroPartida('pelada_cancelada');
    const duracao = p.encerradaEm.getTime() - p.iniciadaEm.getTime();
    if (dataDe(p.iniciadaEm) !== pelada.data || p.encerradaEm > limiteDaNoite(pelada.data) || duracao < 0 || p.pausadoMs > duracao) {
      throw new ErroPartida('horario_invalido');
    }
    const elenco = await elencoConferido(tx, peladaId, p.timeAId, p.timeBId, p.completam, p.goleiros, p.ausentes);
    const lados = new Map(elenco.map((l) => [l.jogadorId, l.lado]));
    if (p.lances.some((l) => !lados.has(l.jogadorId))) throw new ErroPartida('fora_da_partida');
    const resultado = resultadoDoPlacar(placar(p.lances, lados));
    const [partida] = await tx
      .insert(partidas)
      .values({
        peladaId,
        timeAId: p.timeAId,
        timeBId: p.timeBId,
        iniciadaEm: p.iniciadaEm,
        encerradaEm: p.encerradaEm,
        resultado,
        pausadoMs: p.pausadoMs,
        desempate: resultado === 'empate' ? p.desempate : null,
        origem: p.origem,
      })
      .returning({ id: partidas.id });
    await tx.insert(partidaJogadores).values(elenco.map((l) => ({ partidaId: partida.id, ...l })));
    if (p.lances.length) await tx.insert(lances).values(lancesDoApp(partida.id, p.iniciadaEm, p.encerradaEm, p.lances));
    return { id: partida.id, situacao: 'gravada' as const };
  });
}

/**
 * Um toque = um lance (dois toques rápidos são dois gols). Só em partida em andamento, de quem está
 * nela (goleiro incluído). Guarda o tempo de jogo da hora do toque, para a linha do tempo. Devolve o id do lance.
 */
export async function registrarLance(db: DB, partidaId: number, jogadorId: number, tipo: TipoLance, now = new Date()): Promise<number> {
  return db.transaction(async (tx) => {
    const partida = await travarPartida(tx, partidaId);
    if (partida.encerradaEm) throw new ErroPartida('ja_encerrada');
    if (!(await ladosDaPartida(tx, partidaId)).has(jogadorId)) throw new ErroPartida('fora_da_partida');
    // Partida esquecida aberta por semanas: o tempo não cabe no campo (int de 32 bits); vale como lance sem tempo.
    const tempo = tempoDeJogoMs(cronometroDe(partida), now);
    const tempoMs = tempo > 2_147_483_647 ? null : tempo;
    const [lance] = await tx.insert(lances).values({ partidaId, jogadorId, tipo, criadoEm: now, tempoMs }).returning({ id: lances.id });
    return lance.id;
  });
}

/** Para o cronômetro. Já pausada: não faz nada. Só em partida em andamento. */
export async function pausarPartida(db: DB, partidaId: number, now: Date): Promise<void> {
  await db.transaction(async (tx) => {
    const partida = await travarPartida(tx, partidaId);
    if (partida.encerradaEm) throw new ErroPartida('ja_encerrada');
    if (partida.pausadaEm) return;
    await tx.update(partidas).set({ pausadaEm: now }).where(eq(partidas.id, partidaId));
  });
}

/** Tempo parado da pausa em curso, somado no que já estava pausado (0 se a pausa veio "depois" de agora). */
const pausadoAte = (p: Partida, now: Date) => p.pausadoMs + (p.pausadaEm ? Math.max(0, now.getTime() - p.pausadaEm.getTime()) : 0);

/** Solta o cronômetro: o tempo parado entra no `pausadoMs`. Rodando: não faz nada. */
export async function continuarPartida(db: DB, partidaId: number, now: Date): Promise<void> {
  await db.transaction(async (tx) => {
    const partida = await travarPartida(tx, partidaId);
    if (partida.encerradaEm) throw new ErroPartida('ja_encerrada');
    if (!partida.pausadaEm) return;
    await tx.update(partidas).set({ pausadoMs: pausadoAte(partida, now), pausadaEm: null }).where(eq(partidas.id, partidaId));
  });
}

/**
 * Apaga o último lance (maior `id`) desta partida e devolve o id dele; sem lances, não faz nada
 * (null). Com `esperadoId` (o último lance que a tela do admin mostrava), só apaga se ele ainda
 * for o último: dois admins tocando Desfazer no mesmo lance tiram um lance só, e um lance que
 * entrou depois não some por engano. Partida encerrada se corrige com `corrigirPartida`.
 */
export async function desfazerUltimo(db: DB, partidaId: number, esperadoId?: number): Promise<number | null> {
  return db.transaction(async (tx) => {
    const partida = await travarPartida(tx, partidaId);
    if (partida.encerradaEm) throw new ErroPartida('ja_encerrada');
    const [ultimo] = await tx
      .select({ id: lances.id })
      .from(lances)
      .where(eq(lances.partidaId, partidaId))
      .orderBy(desc(lances.id))
      .limit(1);
    if (!ultimo || (esperadoId !== undefined && ultimo.id !== esperadoId)) return null;
    await tx.delete(lances).where(eq(lances.id, ultimo.id));
    return ultimo.id;
  });
}

/** Encerra com o resultado do placar (A, B ou empate) e a hora. Devolve o resultado. */
export async function encerrarPartida(db: DB, partidaId: number, now: Date): Promise<Resultado> {
  return db.transaction(async (tx) => {
    const partida = await travarPartida(tx, partidaId);
    if (partida.encerradaEm) throw new ErroPartida('ja_encerrada');
    const resultado = resultadoDoPlacar(await placarDaPartida(tx, partidaId));
    // Encerrada pausada: a pausa fecha junto, e o tempo final é o da pausa.
    await tx
      .update(partidas)
      .set({ resultado, encerradaEm: now, pausadoMs: pausadoAte(partida, now), pausadaEm: null })
      .where(eq(partidas.id, partidaId));
    return resultado;
  });
}

/** Aplica a correção já com a trava (tudo ou nada) e grava o resultado recalculado pelo placar. */
async function aplicarCorrecao(tx: Tx, partidaId: number, adicionar: LanceNovo[], remover: number[]): Promise<Resultado> {
  if (remover.length) {
    const apagados = await tx
      .delete(lances)
      .where(and(eq(lances.partidaId, partidaId), inArray(lances.id, remover)))
      .returning({ id: lances.id });
    if (apagados.length !== remover.length) throw new ErroPartida('lance_inexistente');
  }
  if (adicionar.length) {
    const lados = await ladosDaPartida(tx, partidaId);
    if (adicionar.some((l) => !lados.has(l.jogadorId))) throw new ErroPartida('fora_da_partida');
    await tx.insert(lances).values(adicionar.map((l) => ({ partidaId, jogadorId: l.jogadorId, tipo: l.tipo })));
  }
  const resultado = resultadoDoPlacar(await placarDaPartida(tx, partidaId));
  await tx.update(partidas).set({ resultado }).where(eq(partidas.id, partidaId));
  return resultado;
}

/** Trava a partida e confere que ela já foi encerrada (só essas se corrigem). */
async function travarEncerrada(tx: Tx, partidaId: number): Promise<void> {
  const partida = await travarPartida(tx, partidaId);
  if (!partida.encerradaEm) throw new ErroPartida('nao_encerrada');
}

/**
 * Admin corrige uma partida já encerrada: tira lances dela e/ou põe lances novos (de jogadores
 * da foto do elenco) e o resultado é recalculado pelo placar. Tudo ou nada. Devolve o resultado.
 */
export async function corrigirPartida(
  db: DB,
  partidaId: number,
  correcao: { adicionar?: LanceNovo[]; removerLanceIds?: number[] },
): Promise<Resultado> {
  const adicionar = correcao.adicionar ?? [];
  const remover = [...new Set(correcao.removerLanceIds ?? [])];
  return db.transaction(async (tx) => {
    await travarEncerrada(tx, partidaId);
    return aplicarCorrecao(tx, partidaId, adicionar, remover);
  });
}

/**
 * A correção da tela "Corrigir": +1 põe um lance do jogador; −1 tira o mais recente dele daquele
 * tipo. Só em partida encerrada; o resultado é recalculado. Devolve o resultado.
 */
export async function corrigirContagem(
  db: DB,
  partidaId: number,
  jogadorId: number,
  tipo: TipoLance,
  delta: 1 | -1,
): Promise<Resultado> {
  return db.transaction(async (tx) => {
    await travarEncerrada(tx, partidaId);
    if (delta === 1) return aplicarCorrecao(tx, partidaId, [{ jogadorId, tipo }], []);
    const [maisRecente] = await tx
      .select({ id: lances.id })
      .from(lances)
      .where(and(eq(lances.partidaId, partidaId), eq(lances.jogadorId, jogadorId), eq(lances.tipo, tipo)))
      .orderBy(desc(lances.id))
      .limit(1);
    if (!maisRecente) throw new ErroPartida('lance_inexistente');
    return aplicarCorrecao(tx, partidaId, [], [maisRecente.id]);
  });
}

export type LanceDaPartida = { id: number; jogadorId: number; tipo: TipoLance };
export type JogadorNaPartida = { id: number; nome: string; gols: number; assistencias: number; completando: boolean; goleiro: boolean };
export type LadoAoVivo = { timeId: number; cor: Cor; jogadores: JogadorNaPartida[] };
export type PartidaAoVivo = {
  id: number;
  peladaId: number;
  iniciadaEm: Date;
  encerrada: boolean;
  resultado: Resultado | null;
  placar: Placar;
  /** Tempo de jogo na hora da leitura (encerrada: o da hora do encerramento). */
  tempoDeJogoMs: number;
  /** O tempo já pausado e, se está pausada agora, desde quando (a tela anda o cronômetro com isso). */
  pausadoMs: number;
  pausadaEm: Date | null;
  /** Só para partida em andamento. */
  sugerirEncerrar: null | 'tres_gols' | 'tempo';
  /**
   * Os lances em ordem (id crescente). O anotador refaz a conta com eles e os toques ainda em voo,
   * e o último é o que o Desfazer tira ("Desfazer: gol de Pepe", com o id como `esperadoId`).
   */
  lances: LanceDaPartida[];
  lados: Record<Lado, LadoAoVivo>;
};

/** Tudo o que o anotador mostra, numa chamada. Partida que não existe: null. */
export async function partidaAoVivo(db: DB, partidaId: number, now: Date): Promise<PartidaAoVivo | null> {
  const [p] = await db.select().from(partidas).where(eq(partidas.id, partidaId));
  if (!p) return null;
  const [cores, elenco, ls] = await Promise.all([
    db.select({ id: times.id, cor: times.cor }).from(times).where(inArray(times.id, [p.timeAId, p.timeBId])),
    db
      .select({
        id: jogadores.id,
        nome: jogadores.nome,
        lado: partidaJogadores.lado,
        completando: partidaJogadores.completando,
        goleiro: partidaJogadores.goleiro,
      })
      .from(partidaJogadores)
      .innerJoin(jogadores, eq(jogadores.id, partidaJogadores.jogadorId))
      .where(eq(partidaJogadores.partidaId, partidaId)),
    db
      .select({ id: lances.id, jogadorId: lances.jogadorId, tipo: lances.tipo })
      .from(lances)
      .where(eq(lances.partidaId, partidaId))
      .orderBy(asc(lances.id)),
  ]);

  const corDe = new Map(cores.map((t) => [t.id, t.cor]));
  const conta = (jogadorId: number, tipo: TipoLance) => ls.filter((l) => l.jogadorId === jogadorId && l.tipo === tipo).length;
  const lado = (l: Lado, timeId: number): LadoAoVivo => ({
    timeId,
    cor: corDe.get(timeId)!,
    jogadores: elenco
      .filter((j) => j.lado === l)
      // O goleiro vem primeiro; os outros por nome.
      .sort((a, b) => Number(b.goleiro) - Number(a.goleiro) || a.nome.localeCompare(b.nome, 'pt-BR'))
      .map((j) => ({
        id: j.id,
        nome: j.nome,
        gols: conta(j.id, 'gol'),
        assistencias: conta(j.id, 'assistencia'),
        completando: j.completando,
        goleiro: j.goleiro,
      })),
  });
  const pl = placar(ls, new Map(elenco.map((j) => [j.id, j.lado])));
  const relogio = p.encerradaEm ?? now;
  const tempo = tempoDeJogoMs(cronometroDe(p), relogio);

  return {
    id: p.id,
    peladaId: p.peladaId,
    iniciadaEm: p.iniciadaEm,
    encerrada: p.encerradaEm !== null,
    resultado: p.resultado,
    placar: pl,
    tempoDeJogoMs: tempo,
    pausadoMs: p.pausadoMs,
    pausadaEm: p.pausadaEm,
    sugerirEncerrar: p.encerradaEm ? null : sugerirEncerrar(pl, tempo),
    lances: ls,
    lados: { A: lado('A', p.timeAId), B: lado('B', p.timeBId) },
  };
}

/**
 * Quem pode completar uma partida entre A e B: `deFora` = jogadores dos outros times atuais da
 * pelada; `semTime` = ativos que não estão em nenhum time atual. Ordem por nome. Só ativos.
 */
export async function quemPodeCompletar(
  db: DB,
  peladaId: number,
  timeAId: number,
  timeBId: number,
): Promise<{ deFora: JogadorNota[]; semTime: JogadorNota[] }> {
  const [atuais, ativos] = await Promise.all([
    db
      .select({ timeId: timeJogadores.timeId, jogadorId: timeJogadores.jogadorId })
      .from(timeJogadores)
      .innerJoin(times, eq(times.id, timeJogadores.timeId))
      .where(and(eq(times.peladaId, peladaId), isNull(times.arquivadoEm))),
    db
      .select({ id: jogadores.id, nome: jogadores.nome, nota: jogadores.nota })
      .from(jogadores)
      .where(eq(jogadores.ativo, true))
      .orderBy(asc(jogadores.nome)),
  ]);
  const timeDe = new Map(atuais.map((a) => [a.jogadorId, a.timeId]));
  const ordenar = (js: JogadorNota[]) => js.sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
  const todos = ativos.map((j) => ({ id: j.id, nome: j.nome, nota: Number(j.nota) }));
  return {
    deFora: ordenar(todos.filter((j) => timeDe.has(j.id) && timeDe.get(j.id) !== timeAId && timeDe.get(j.id) !== timeBId)),
    semTime: ordenar(todos.filter((j) => !timeDe.has(j.id))),
  };
}

export type GoleiroPossivel = { id: number; nome: string; agarra: boolean };

/**
 * Para a escolha de goleiro na tela da noite: todos os jogadores ativos (quem costuma agarrar
 * primeiro, depois por nome; a tela tira os dos dois times escolhidos) e os goleiros da última
 * partida da pelada, com o time em que agarraram (para sugerir de novo).
 */
export async function goleirosDaNoite(
  db: DB,
  peladaId: number,
): Promise<{ jogadores: GoleiroPossivel[]; anteriores: { jogadorId: number; timeId: number }[] }> {
  const [ativos, [ultima]] = await Promise.all([
    db.select({ id: jogadores.id, nome: jogadores.nome, agarra: jogadores.agarra }).from(jogadores).where(eq(jogadores.ativo, true)),
    db
      .select({ id: partidas.id, timeA: partidas.timeAId, timeB: partidas.timeBId })
      .from(partidas)
      .where(eq(partidas.peladaId, peladaId))
      .orderBy(desc(partidas.id))
      .limit(1),
  ]);
  const anteriores = ultima
    ? (
        await db
          .select({ jogadorId: partidaJogadores.jogadorId, lado: partidaJogadores.lado })
          .from(partidaJogadores)
          .where(and(eq(partidaJogadores.partidaId, ultima.id), eq(partidaJogadores.goleiro, true)))
      )
        .sort((a, b) => a.lado.localeCompare(b.lado))
        .map((g) => ({ jogadorId: g.jogadorId, timeId: g.lado === 'A' ? ultima.timeA : ultima.timeB }))
    : [];
  return {
    jogadores: ativos.sort((a, b) => Number(b.agarra) - Number(a.agarra) || a.nome.localeCompare(b.nome, 'pt-BR')),
    anteriores,
  };
}

/** A partida rolando agora nesta pelada (id), ou null. */
export async function partidaEmAndamento(db: DB, peladaId: number): Promise<number | null> {
  const [p] = await db
    .select({ id: partidas.id })
    .from(partidas)
    .where(and(eq(partidas.peladaId, peladaId), isNull(partidas.encerradaEm)))
    .limit(1);
  return p?.id ?? null;
}

export type PartidaEsquecida = { id: number; data: string; corA: Cor; corB: Cor; placar: Placar };

/**
 * Partidas que ficaram abertas em outras peladas (ninguém encerrou na noite delas). A tela da
 * noite mostra essas para o admin abrir o anotador e encerrar; senão sumiriam e nunca contariam.
 * `peladaAtualId` null (não há pelada até hoje): todas as abertas.
 */
export async function partidasAbertasDeOutrasPeladas(db: DB, peladaAtualId: number | null): Promise<PartidaEsquecida[]> {
  const abertas = await db
    .select({ id: partidas.id, data: peladas.data, timeA: partidas.timeAId, timeB: partidas.timeBId })
    .from(partidas)
    .innerJoin(peladas, eq(peladas.id, partidas.peladaId))
    .where(and(isNull(partidas.encerradaEm), peladaAtualId === null ? undefined : ne(partidas.peladaId, peladaAtualId)))
    .orderBy(asc(peladas.data), asc(partidas.id));
  if (!abertas.length) return [];
  const ids = abertas.map((p) => p.id);
  const [cores, elenco, ls] = await Promise.all([
    db
      .select({ id: times.id, cor: times.cor })
      .from(times)
      .where(inArray(times.id, abertas.flatMap((p) => [p.timeA, p.timeB]))),
    db.select().from(partidaJogadores).where(inArray(partidaJogadores.partidaId, ids)),
    db
      .select({ partidaId: lances.partidaId, jogadorId: lances.jogadorId, tipo: lances.tipo })
      .from(lances)
      .where(inArray(lances.partidaId, ids)),
  ]);
  const corDe = new Map(cores.map((t) => [t.id, t.cor]));
  return abertas.map((p) => ({
    id: p.id,
    data: p.data,
    corA: corDe.get(p.timeA)!,
    corB: corDe.get(p.timeB)!,
    placar: placar(
      ls.filter((l) => l.partidaId === p.id),
      new Map(elenco.filter((j) => j.partidaId === p.id).map((j) => [j.jogadorId, j.lado])),
    ),
  }));
}

export type DetalhesDaPartida = {
  id: number;
  /** Posição na noite (1 = a primeira partida da pelada). */
  numero: number;
  peladaData: string;
  iniciadaEm: Date;
  encerrada: boolean;
  /** Tempo de jogo total (sem as pausas). */
  tempoDeJogoMs: number;
  placar: Placar;
  resultado: Resultado | null;
  lados: Record<Lado, { cor: Cor; goleiro: string | null; jogadores: { id: number; nome: string; gols: number; assistencias: number; goleiro: boolean }[] }>;
  eventos: EventoDaLinha[];
  /** Nome de cada jogador que aparece nos eventos. */
  nomes: Record<number, string>;
};

/**
 * Tudo da tela de detalhes de uma partida: placar, goleiros, a linha do tempo e os números de cada
 * um. Lance antigo sem `tempo_ms` usa a hora em que foi tocado (antes da pausa existir, o relógio
 * corria direto); lance posto depois do encerramento (Corrigir) fica sem minuto.
 */
export async function detalhesDaPartida(db: DB, partidaId: number, now: Date): Promise<DetalhesDaPartida | null> {
  const vivo = await partidaAoVivo(db, partidaId, now);
  if (!vivo) return null;
  const [p] = await db.select().from(partidas).where(eq(partidas.id, partidaId));
  const [ids, [pelada], ls] = await Promise.all([
    db.select({ id: partidas.id }).from(partidas).where(eq(partidas.peladaId, p.peladaId)).orderBy(asc(partidas.id)),
    db.select({ data: peladas.data }).from(peladas).where(eq(peladas.id, p.peladaId)),
    db
      .select({ id: lances.id, jogadorId: lances.jogadorId, tipo: lances.tipo, tempoMs: lances.tempoMs, criadoEm: lances.criadoEm })
      .from(lances)
      .where(eq(lances.partidaId, partidaId)),
  ]);
  const ladoDe = new Map<number, Lado>();
  const nomes: Record<number, string> = {};
  for (const l of ['A', 'B'] as const) {
    for (const j of vivo.lados[l].jogadores) {
      ladoDe.set(j.id, l);
      nomes[j.id] = j.nome;
    }
  }
  const tempoDo = (l: (typeof ls)[number]): number | null => {
    if (l.tempoMs !== null) return l.tempoMs;
    if (p.encerradaEm && l.criadoEm > p.encerradaEm) return null;
    return Math.max(0, l.criadoEm.getTime() - p.iniciadaEm.getTime());
  };
  const eventos = linhaDoTempo(
    ls.flatMap((l) => {
      const lado = ladoDe.get(l.jogadorId);
      return lado ? [{ id: l.id, jogadorId: l.jogadorId, tipo: l.tipo, lado, tempoMs: tempoDo(l) }] : [];
    }),
  );
  const lado = (l: Lado) => ({
    cor: vivo.lados[l].cor,
    goleiro: vivo.lados[l].jogadores.find((j) => j.goleiro)?.nome ?? null,
    jogadores: vivo.lados[l].jogadores.map(({ id, nome, gols, assistencias, goleiro }) => ({ id, nome, gols, assistencias, goleiro })),
  });
  return {
    id: vivo.id,
    numero: ids.findIndex((x) => x.id === partidaId) + 1,
    peladaData: pelada.data,
    iniciadaEm: vivo.iniciadaEm,
    encerrada: vivo.encerrada,
    tempoDeJogoMs: vivo.tempoDeJogoMs,
    placar: vivo.placar,
    resultado: vivo.resultado,
    lados: { A: lado('A'), B: lado('B') },
    eventos,
    nomes,
  };
}

export type PartidaDoHistorico = {
  id: number;
  timeA: { id: number; cor: Cor };
  timeB: { id: number; cor: Cor };
  placar: Placar;
  resultado: Resultado;
  iniciadaEm: Date;
  encerradaEm: Date;
};

/** As partidas encerradas da pelada, na ordem em que foram jogadas, com placar, cores e resultado. */
export async function historicoDaPelada(db: DB, peladaId: number): Promise<PartidaDoHistorico[]> {
  const ps = await db
    .select()
    .from(partidas)
    .where(and(eq(partidas.peladaId, peladaId), isNotNull(partidas.encerradaEm)))
    .orderBy(asc(partidas.id));
  if (!ps.length) return [];
  const ids = ps.map((p) => p.id);
  const [cores, elenco, ls] = await Promise.all([
    db.select({ id: times.id, cor: times.cor }).from(times).where(eq(times.peladaId, peladaId)),
    db.select().from(partidaJogadores).where(inArray(partidaJogadores.partidaId, ids)),
    db
      .select({ partidaId: lances.partidaId, jogadorId: lances.jogadorId, tipo: lances.tipo })
      .from(lances)
      .where(inArray(lances.partidaId, ids)),
  ]);
  const corDe = new Map(cores.map((t) => [t.id, t.cor]));

  return ps.map((p) => {
    const lados = new Map(elenco.filter((j) => j.partidaId === p.id).map((j) => [j.jogadorId, j.lado]));
    return {
      id: p.id,
      timeA: { id: p.timeAId, cor: corDe.get(p.timeAId)! },
      timeB: { id: p.timeBId, cor: corDe.get(p.timeBId)! },
      placar: placar(
        ls.filter((l) => l.partidaId === p.id),
        lados,
      ),
      resultado: p.resultado!,
      iniciadaEm: p.iniciadaEm,
      encerradaEm: p.encerradaEm!,
    };
  });
}

/** A fila da noite e os empates que ainda importam (ver `filaDaNoite`). */
async function noiteDaFila(db: DB, peladaId: number) {
  const [ts, jogadas] = await Promise.all([
    db
      .select({ id: times.id, cor: times.cor })
      .from(times)
      .where(and(eq(times.peladaId, peladaId), isNull(times.arquivadoEm)))
      .orderBy(asc(times.ordem)),
    db
      .select({ id: partidas.id, timeA: partidas.timeAId, timeB: partidas.timeBId, resultado: partidas.resultado, desempate: partidas.desempate })
      .from(partidas)
      .where(and(eq(partidas.peladaId, peladaId), isNotNull(partidas.encerradaEm)))
      .orderBy(asc(partidas.id)),
  ]);
  const atuais = new Set(ts.map((t) => t.id));
  const validas = jogadas
    .filter((p) => atuais.has(p.timeA) && atuais.has(p.timeB))
    .map((p) => ({ id: p.id, timeA: p.timeA, timeB: p.timeB, resultado: p.resultado!, desempate: p.desempate }));
  return { ...filaDaNoite(ts.map((t) => t.id), validas), cores: new Map(ts.map((t) => [t.id, t.cor])) };
}

/**
 * Os times da pelada na ordem da fila de espera: começa na ordem do sorteio e cada partida
 * encerrada aplica a regra (quem perde sai; empate, saem os dois, e a moeda decide a ordem). Os
 * dois primeiros são a próxima partida sugerida. A partida em andamento ainda não conta.
 */
export async function filaDeTimes(db: DB, peladaId: number): Promise<number[]> {
  return (await noiteDaFila(db, peladaId)).fila;
}

/**
 * Joga a moeda de uma partida empatada: o lado que ganhar volta primeiro para a fila. Na tela é
 * cara (A) ou coroa (B), mas quem jogou menos partidas na noite tem mais chance (`chanceDoA`).
 * Já jogada: devolve o resultado guardado, sem jogar de novo.
 */
export async function jogarMoeda(db: DB, partidaId: number, sortear: () => number = Math.random): Promise<Lado> {
  return db.transaction(async (tx) => {
    const p = await travarPartida(tx, partidaId);
    if (!p.encerradaEm || p.resultado !== 'empate') throw new ErroPartida('sem_empate');
    if (p.desempate) return p.desempate;
    const jogadas = await tx
      .select({ timeA: partidas.timeAId, timeB: partidas.timeBId })
      .from(partidas)
      .where(and(eq(partidas.peladaId, p.peladaId), isNotNull(partidas.encerradaEm)));
    const jogos = (timeId: number) => jogadas.filter((j) => j.timeA === timeId || j.timeB === timeId).length;
    const lado: Lado = sortear() < chanceDoA(jogos(p.timeAId), jogos(p.timeBId)) ? 'A' : 'B';
    await tx.update(partidas).set({ desempate: lado }).where(eq(partidas.id, partidaId));
    return lado;
  });
}

export type MoedaDaNoite = {
  partidaId: number;
  /** Os dois times do empate: o A é cara, o B é coroa. */
  timeA: { id: number; cor: Cor };
  timeB: { id: number; cor: Cor };
  /** Quem já está na próxima partida, esperando o adversário da moeda. */
  fixo: { id: number; cor: Cor };
  /** Null: falta jogar (o Iniciar espera); com lado, a moeda já caiu. */
  resultado: Lado | null;
};

/**
 * A moeda da próxima partida: aparece quando um dos dois times de um empate vai entrar e o outro
 * espera (com 3 times, logo depois do empate; com 4, uma partida depois). Null: a próxima partida
 * não depende de moeda.
 */
export async function moedaDaNoite(db: DB, peladaId: number): Promise<MoedaDaNoite | null> {
  const { fila, empates, cores } = await noiteDaFila(db, peladaId);
  const m = moedaDaProxima(fila, empates);
  if (!m) return null;
  const time = (id: number) => ({ id, cor: cores.get(id)! });
  return { partidaId: m.partidaId, timeA: time(m.x), timeB: time(m.y), fixo: time(m.fixo), resultado: m.desempate };
}
