// As mensalidades no banco: abrir o mês, pagar, dispensar, tirar e pôr mensalistas, interessados e o
// "desfaz". O WhatsApp e o site usam as mesmas funções. Dinheiro sempre em centavos.
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import type { DB } from '@/db/client';
import {
  jogadores,
  mensalidadeAvisos,
  mensalidadeComprovantes,
  mensalidadeConfig,
  mensalidadeInteressados,
  mensalidadeMeses,
  mensalidadeMudancas,
  mensalidadePerguntas,
  mensalidadeRecados,
  mensalidades,
  mensalistasMes,
} from '@/db/schema';
import { mesDaVez, primeiraQuarta, vencimentoDe } from '@/domain/mensalidade';
import { dataDe, inicioJogo, MAX_MENSALISTAS, mesDaQuarta, prazoMensalista } from '@/domain/tempo';
import { mensalistasDoMes, previaMensalistasDoMes } from './mensalistas';
import { ErroLista, peladaExistenteDaSemana } from './pelada';
import { adminAdicionar, adminRemover, estadoDaPelada, fotoDaPresenca, restaurarPresenca, type FotoDaPresenca } from './presencas';

export type Situacao = (typeof mensalidades.$inferSelect)['situacao'];
export type ItemDoMes = {
  jogadorId: number;
  nome: string;
  situacao: Situacao;
  valorCentavos: number;
  vencimento: string;
  pausadaAte: string | null;
  pagaEm: Date | null;
  origem: string | null;
};
export type MesAberto = { mes: string; valorCentavos: number; vencimento: string; semLembrete: boolean; abertaEm: Date; itens: ItemDoMes[] };

/** Recusa esperada: o texto vai direto para quem pediu. */
export class ErroMensalidade extends Error {}

const DIA_MS = 24 * 60 * 60 * 1000;

// ---- Configuração ----------------------------------------------------------------

export async function lerConfig(db: DB): Promise<{ valorCentavos: number; recebedor: string | null } | null> {
  const [c] = await db.select().from(mensalidadeConfig).where(eq(mensalidadeConfig.id, 'atual'));
  return c ? { valorCentavos: c.valorCentavos, recebedor: c.recebedor } : null;
}

/** O valor vale para os meses abertos depois; o mês já aberto continua com o valor dele. */
export async function definirValor(db: DB, valorCentavos: number, now: Date): Promise<void> {
  await db
    .insert(mensalidadeConfig)
    .values({ id: 'atual', valorCentavos, atualizadoEm: now })
    .onConflictDoUpdate({ target: mensalidadeConfig.id, set: { valorCentavos, atualizadoEm: now } });
}

export async function definirRecebedor(db: DB, recebedor: string | null, now: Date): Promise<boolean> {
  const r = await db.update(mensalidadeConfig).set({ recebedor, atualizadoEm: now }).where(eq(mensalidadeConfig.id, 'atual')).returning();
  return r.length > 0;
}

// ---- Leitura ---------------------------------------------------------------------

/** O mês aberto com todas as pessoas, em ordem de nome; `null` se a cobrança do mês não foi aberta. */
export async function lerMes(db: DB, mes: string): Promise<MesAberto | null> {
  const [m] = await db.select().from(mensalidadeMeses).where(eq(mensalidadeMeses.mes, mes));
  if (!m) return null;
  const itens = await db
    .select({
      jogadorId: mensalidades.jogadorId,
      nome: jogadores.nome,
      situacao: mensalidades.situacao,
      valorCentavos: mensalidades.valorCentavos,
      vencimento: mensalidades.vencimento,
      pausadaAte: mensalidades.pausadaAte,
      pagaEm: mensalidades.pagaEm,
      origem: mensalidades.origem,
    })
    .from(mensalidades)
    .innerJoin(jogadores, eq(jogadores.id, mensalidades.jogadorId))
    .where(eq(mensalidades.mes, mes));
  return { ...m, itens: itens.sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR')) };
}

/** Os mensalistas do mês (sem gravar), em ordem de nome. */
export async function nomesDosMensalistas(db: DB, mes: string): Promise<{ jogadorId: number; nome: string }[]> {
  const { ids } = await previaMensalistasDoMes(db, mes);
  if (!ids.length) return [];
  const linhas = await db.select({ jogadorId: jogadores.id, nome: jogadores.nome }).from(jogadores).where(inArray(jogadores.id, ids));
  return linhas.sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
}

/** Os meses de um jogador, do mais novo para o mais velho. */
export async function historicoDe(db: DB, jogadorId: number, limite = 12) {
  return db
    .select({ mes: mensalidades.mes, situacao: mensalidades.situacao, valorCentavos: mensalidades.valorCentavos, pagaEm: mensalidades.pagaEm, vencimento: mensalidades.vencimento })
    .from(mensalidades)
    .where(eq(mensalidades.jogadorId, jogadorId))
    .orderBy(desc(mensalidades.mes))
    .limit(limite);
}

// ---- Mudanças (com "desfaz") -------------------------------------------------------

type Antes = {
  mes: string;
  jogadorId: number;
  mensalista: boolean;
  mensalidade: (Omit<typeof mensalidades.$inferSelect, 'pagaEm'> & { pagaEm: string | null }) | null;
  interessado: { desde: string; aprovado: boolean } | null;
  presenca: { peladaId: number; foto: { tipo: 'M' | 'D'; status: 'pendente' | 'confirmado' | 'removido'; entrouEm: string } | null } | null;
};

/** A pelada da semana, se já existe, é deste mês e o jogo não começou. */
async function peladaDoMes(db: DB, mes: string, now: Date) {
  const p = await peladaExistenteDaSemana(db, now);
  return p && mesDaQuarta(p.data) === mes && now < inicioJogo(p.data) ? p : null;
}

async function fotografar(db: DB, mes: string, jogadorId: number, now: Date): Promise<Antes> {
  const [membro] = await db.select().from(mensalistasMes).where(and(eq(mensalistasMes.mes, mes), eq(mensalistasMes.jogadorId, jogadorId)));
  const [linha] = await db.select().from(mensalidades).where(and(eq(mensalidades.mes, mes), eq(mensalidades.jogadorId, jogadorId)));
  const [quer] = await db.select().from(mensalidadeInteressados).where(eq(mensalidadeInteressados.jogadorId, jogadorId));
  const pelada = await peladaDoMes(db, mes, now);
  const foto = pelada ? await fotoDaPresenca(db, pelada.id, jogadorId) : null;
  return {
    mes,
    jogadorId,
    mensalista: !!membro,
    mensalidade: linha ? { ...linha, pagaEm: linha.pagaEm?.toISOString() ?? null } : null,
    interessado: quer ? { desde: quer.desde.toISOString(), aprovado: quer.aprovado } : null,
    presenca: pelada ? { peladaId: pelada.id, foto: foto && { ...foto, entrouEm: foto.entrouEm.toISOString() } } : null,
  };
}

/** Roda a mudança numa transação e guarda como estava antes. */
async function mudando<T>(db: DB, op: { mes: string; ids: number[]; quem: string; descricao: string; now: Date }, fn: (tx: DB) => Promise<T>): Promise<T> {
  return db.transaction(async (t) => {
    const tx = t as unknown as DB;
    // Uma mudança de mensalidade por vez (o site e o robô podem mexer juntos).
    await tx.execute(sql`select pg_advisory_xact_lock(7316402)`);
    // O mês precisa existir antes da foto: copiado só depois, o "desfaz" achava que ninguém era mensalista.
    await mensalistasDoMes(tx, op.mes);
    const antes: Antes[] = [];
    for (const id of op.ids) antes.push(await fotografar(tx, op.mes, id, op.now));
    const r = await fn(tx);
    await tx.insert(mensalidadeMudancas).values({ quando: op.now, quem: op.quem, descricao: op.descricao, antes: JSON.stringify(antes) });
    return r;
  });
}

export type UltimaMudanca = { id: number; descricao: string; quem: string; quando: Date; jogadores: number[] };

/** A última mudança que ainda dá para desfazer (até 7 dias). */
export async function ultimaMudanca(db: DB, now: Date): Promise<UltimaMudanca | null> {
  const [m] = await db.select().from(mensalidadeMudancas).where(eq(mensalidadeMudancas.desfeita, false)).orderBy(desc(mensalidadeMudancas.id)).limit(1);
  if (!m || now.getTime() - m.quando.getTime() > 7 * DIA_MS) return null;
  return { id: m.id, descricao: m.descricao, quem: m.quem, quando: m.quando, jogadores: (JSON.parse(m.antes) as Antes[]).map((a) => a.jogadorId) };
}

/** Desfaz a mudança `id`, só se ela ainda for a última. */
export async function desfazerMudanca(db: DB, id: number, now: Date): Promise<string> {
  return db.transaction(async (t) => {
    const tx = t as unknown as DB;
    await tx.execute(sql`select pg_advisory_xact_lock(7316402)`);
    const ultima = await ultimaMudanca(tx, now);
    if (!ultima || ultima.id !== id) throw new ErroMensalidade('Essa já não é a última mudança. Peça *desfaz a mensalidade* de novo.');
    const [m] = await tx.select().from(mensalidadeMudancas).where(eq(mensalidadeMudancas.id, id));
    for (const a of JSON.parse(m.antes) as Antes[]) {
      const desta = and(eq(mensalidades.mes, a.mes), eq(mensalidades.jogadorId, a.jogadorId));
      const membro = and(eq(mensalistasMes.mes, a.mes), eq(mensalistasMes.jogadorId, a.jogadorId));
      if (a.mensalista) await tx.insert(mensalistasMes).values({ mes: a.mes, jogadorId: a.jogadorId }).onConflictDoNothing();
      else await tx.delete(mensalistasMes).where(membro);
      if (a.mensalidade) {
        const { id: linhaId, ...resto } = a.mensalidade;
        const valores = { ...resto, pagaEm: resto.pagaEm ? new Date(resto.pagaEm) : null };
        await tx.insert(mensalidades).values({ id: linhaId, ...valores }).onConflictDoUpdate({ target: [mensalidades.mes, mensalidades.jogadorId], set: valores });
      } else {
        // A linha pode ter um comprovante ligado: ela fica, sem valer nada.
        await tx.update(mensalidades).set({ situacao: 'cancelada', pagaEm: null }).where(desta);
      }
      if (a.interessado) {
        const valores = { desde: new Date(a.interessado.desde), aprovado: a.interessado.aprovado };
        await tx.insert(mensalidadeInteressados).values({ jogadorId: a.jogadorId, ...valores }).onConflictDoUpdate({ target: mensalidadeInteressados.jogadorId, set: valores });
      } else await tx.delete(mensalidadeInteressados).where(eq(mensalidadeInteressados.jogadorId, a.jogadorId));
      const pelada = await peladaDoMes(tx, a.mes, now);
      if (a.presenca && pelada?.id === a.presenca.peladaId) {
        // Quem já mexeu na própria presença depois (saiu, confirmou) fica como está.
        const atual = await fotoDaPresenca(tx, pelada.id, a.jogadorId);
        if (mudouPelaMensalidade(atual, a.presenca.foto, m.quando)) {
          const f = a.presenca.foto;
          await restaurarPresenca(tx, pelada.id, a.jogadorId, f && { ...f, entrouEm: new Date(f.entrouEm) }, now);
        }
      }
    }
    const meses = [...new Set((JSON.parse(m.antes) as Antes[]).map((a) => a.mes))];
    for (const mes of meses) if ((await contarMensalistas(tx, mes)) > MAX_MENSALISTAS) throw new ErroMensalidade(`Não dá para desfazer: passaria de ${MAX_MENSALISTAS} mensalistas.`);
    await tx.update(mensalidadeMudancas).set({ desfeita: true }).where(eq(mensalidadeMudancas.id, id));
    return m.descricao;
  });
}

/** A presença atual é a que a própria mudança deixou (entrou na hora dela e segue pendente)? */
const mudouPelaMensalidade = (atual: FotoDaPresenca, antes: { entrouEm: string; status: string } | null, quando: Date) =>
  !!atual && (atual.status === 'pendente' || atual.status === antes?.status) && atual.entrouEm.getTime() === quando.getTime() && antes?.entrouEm !== atual.entrouEm.toISOString();

async function contarMensalistas(db: DB, mes: string): Promise<number> {
  const l = await db
    .select({ id: mensalistasMes.jogadorId })
    .from(mensalistasMes)
    .innerJoin(jogadores, eq(jogadores.id, mensalistasMes.jogadorId))
    .where(and(eq(mensalistasMes.mes, mes), eq(jogadores.ativo, true)));
  return l.length;
}

export const vagasDeMensalista = async (db: DB, mes: string) => MAX_MENSALISTAS - (await nomesDosMensalistas(db, mes)).length;

// ---- Abrir e manter o mês ----------------------------------------------------------

/**
 * Quem seria cobrado se o mês abrisse agora: os mensalistas do mês e quem pediu vaga (primeiro os já
 * aprovados, depois por ordem de chegada), até encher.
 */
export async function listaParaAbrir(db: DB, mes: string): Promise<{ mensalistas: { jogadorId: number; nome: string }[]; novos: { jogadorId: number; nome: string }[] }> {
  const mensalistas = await nomesDosMensalistas(db, mes);
  const querem = (await listarInteressados(db)).filter((i) => !mensalistas.some((m) => m.jogadorId === i.jogadorId));
  return { mensalistas, novos: querem.slice(0, Math.max(0, MAX_MENSALISTAS - mensalistas.length)) };
}

/** Grava a lista do mês (menos `fora`, com os novos) e abre uma mensalidade para cada um. Abrir de novo não muda nada. */
export async function abrirMes(db: DB, mes: string, now: Date, quem: string, fora: number[] = [], vencimento: string = vencimentoDe(mes, now)): Promise<{ jaAberta: boolean }> {
  const config = await lerConfig(db);
  if (!config) throw new ErroMensalidade('Ainda não sei o valor. Manda, por exemplo: *a mensalidade custa 44*');
  if (await lerMes(db, mes)) return { jaAberta: true };
  const { mensalistas, novos } = await listaParaAbrir(db, mes);
  if (![...mensalistas, ...novos].some((m) => !fora.includes(m.jogadorId))) throw new ErroMensalidade('Não tem nenhum mensalista para cobrar neste mês');
  // Novo só entra antes da primeira pelada começar; aberta depois, ele espera o mês seguinte.
  const entram = now < inicioJogo(primeiraQuarta(mes)) ? novos.filter((n) => !fora.includes(n.jogadorId)).map((n) => n.jogadorId) : [];
  const saem = fora.filter((id) => mensalistas.some((m) => m.jogadorId === id));
  await db.transaction(async (t) => {
    const tx = t as unknown as DB;
    await tx.execute(sql`select pg_advisory_xact_lock(7316402)`);
    await mensalistasDoMes(tx, mes);
    for (const id of saem) await sair(tx, mes, id, 'cancelada', now);
    for (const id of entram) await entrar(tx, mes, id, now);
    await tx.insert(mensalidadeMeses).values({ mes, valorCentavos: config.valorCentavos, vencimento, abertaEm: now });
    await preencher(tx, mes, config.valorCentavos, vencimento);
  });
  return { jaAberta: false };
}

/** Muda a data limite do mês (e de quem ainda deve). */
export async function mudarVencimento(db: DB, mes: string, vencimento: string): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.update(mensalidadeMeses).set({ vencimento }).where(eq(mensalidadeMeses.mes, mes));
    await tx.update(mensalidades).set({ vencimento }).where(and(eq(mensalidades.mes, mes), eq(mensalidades.situacao, 'aberta')));
  });
}

async function preencher(tx: DB, mes: string, valorCentavos: number, vencimento: string): Promise<void> {
  const ids = await mensalistasDoMes(tx, mes);
  if (!ids.length) return;
  // Quem já é mensalista deve o mês inteiro, mesmo com a cobrança aberta depois da primeira quarta.
  await tx.insert(mensalidades).values(ids.map((jogadorId) => ({ mes, jogadorId, valorCentavos, vencimento }))).onConflictDoNothing();
}

/**
 * O site também mexe na lista do mês: quem entrou por lá ganha a mensalidade; quem foi tirado por lá
 * sem ter pago não deve mais. Quem pagou continua pago.
 */
export async function sincronizarMes(db: DB, mes: string, now: Date): Promise<void> {
  const aberto = await lerMes(db, mes);
  if (!aberto) return;
  const membros = new Set((await nomesDosMensalistas(db, mes)).map((m) => m.jogadorId));
  // Quem já virou mensalista (pelo site, por exemplo) não espera mais vaga.
  if (membros.size) await db.delete(mensalidadeInteressados).where(inArray(mensalidadeInteressados.jogadorId, [...membros]));
  const porId = new Map(aberto.itens.map((i) => [i.jogadorId, i]));
  const semLinha = [...membros].filter((id) => !porId.has(id));
  const voltaram = aberto.itens.filter((i) => membros.has(i.jogadorId) && ['retirada', 'cancelada'].includes(i.situacao)).map((i) => i.jogadorId);
  const sairam = aberto.itens.filter((i) => !membros.has(i.jogadorId) && ['aberta', 'dispensada'].includes(i.situacao)).map((i) => i.jogadorId);
  if (!semLinha.length && !voltaram.length && !sairam.length) return;
  const valores = { valorCentavos: aberto.valorCentavos, vencimento: prazoDeQuemEntra(mes, now, aberto.vencimento) };
  await db.transaction(async (tx) => {
    if (semLinha.length) await tx.insert(mensalidades).values(semLinha.map((jogadorId) => ({ mes, jogadorId, ...valores }))).onConflictDoNothing();
    if (voltaram.length) await tx.update(mensalidades).set({ situacao: 'aberta', pagaEm: null, ...valores }).where(and(eq(mensalidades.mes, mes), inArray(mensalidades.jogadorId, voltaram)));
    if (sairam.length) await tx.update(mensalidades).set({ situacao: 'cancelada' }).where(and(eq(mensalidades.mes, mes), inArray(mensalidades.jogadorId, sairam)));
  });
}

/** Quem entra antes da data limite paga até ela; depois, até o dia seguinte. */
function prazoDeQuemEntra(mes: string, now: Date, vencimento: string): string {
  const limite = vencimento || primeiraQuarta(mes);
  return dataDe(now) <= limite ? limite : dataDe(new Date(now.getTime() + DIA_MS));
}

// ---- Entrar e sair da lista do mês -------------------------------------------------

/** Tira da lista do mês; na pelada da semana já criada, a vaga fixa vira fim da fila. */
async function sair(tx: DB, mes: string, jogadorId: number, situacao: 'retirada' | 'cancelada', now: Date): Promise<void> {
  await tx.delete(mensalistasMes).where(and(eq(mensalistasMes.mes, mes), eq(mensalistasMes.jogadorId, jogadorId)));
  await tx
    .update(mensalidades)
    .set({ situacao })
    .where(and(eq(mensalidades.mes, mes), eq(mensalidades.jogadorId, jogadorId), inArray(mensalidades.situacao, ['aberta', 'dispensada'])));
  const pelada = await peladaDoMes(tx, mes, now);
  if (!pelada) return;
  const foto = await fotoDaPresenca(tx, pelada.id, jogadorId);
  if (foto?.tipo === 'M' && foto.status !== 'removido') {
    // Quem já tinha confirmado a presença segue confirmado, agora como diarista.
    await restaurarPresenca(tx, pelada.id, jogadorId, { tipo: 'D', status: foto.status === 'confirmado' ? 'confirmado' : 'pendente', entrouEm: now }, now);
  }
}

async function entrar(tx: DB, mes: string, jogadorId: number, now: Date): Promise<void> {
  await mensalistasDoMes(tx, mes);
  const [ja] = await tx.select().from(mensalistasMes).where(and(eq(mensalistasMes.mes, mes), eq(mensalistasMes.jogadorId, jogadorId)));
  if (!ja) {
    if ((await contarMensalistas(tx, mes)) >= MAX_MENSALISTAS) throw new ErroMensalidade(`Os ${MAX_MENSALISTAS} lugares de mensalista já estão cheios.`);
    await tx.insert(mensalistasMes).values({ mes, jogadorId }).onConflictDoNothing();
  }
  await tx.delete(mensalidadeInteressados).where(eq(mensalidadeInteressados.jogadorId, jogadorId));
  const [m] = await tx.select().from(mensalidadeMeses).where(eq(mensalidadeMeses.mes, mes));
  if (m) {
    const valores = { valorCentavos: m.valorCentavos, vencimento: prazoDeQuemEntra(mes, now, m.vencimento) };
    await tx.insert(mensalidades).values({ mes, jogadorId, ...valores }).onConflictDoNothing();
    await tx
      .update(mensalidades)
      .set({ situacao: 'aberta', pagaEm: null, pausadaAte: null, ...valores })
      .where(and(eq(mensalidades.mes, mes), eq(mensalidades.jogadorId, jogadorId), inArray(mensalidades.situacao, ['retirada', 'cancelada'])));
  }
  const pelada = await peladaDoMes(tx, mes, now);
  if (pelada && now < prazoMensalista(pelada.data) && !(await fotoDaPresenca(tx, pelada.id, jogadorId))) {
    await adminAdicionar(tx, pelada.id, jogadorId, now).catch((e) => {
      if (!(e instanceof ErroLista)) throw e;
    });
  }
}

export async function tirarMensalistas(db: DB, mes: string, ids: number[], op: { quem: string; descricao: string; now: Date; porNaoPagar?: boolean }): Promise<void> {
  await mudando(db, { mes, ids, ...op }, async (tx) => {
    await mensalistasDoMes(tx, mes);
    for (const id of ids) await sair(tx, mes, id, op.porNaoPagar ? 'retirada' : 'cancelada', op.now);
    // Mês sem ninguém é um mês que não existe: ele voltaria copiado do anterior.
    if (!(await tx.select().from(mensalistasMes).where(eq(mensalistasMes.mes, mes)).limit(1)).length) throw new ErroMensalidade('Não dá para tirar todos os mensalistas: precisa ficar pelo menos 1.');
  });
}

/** A presença de quem saiu dos mensalistas na pelada da semana: continua (como diarista) ou sai da lista. Devolve quem está na lista. */
export async function presencaDeQuemSaiu(db: DB, mes: string, ids: number[], querem: 'joga' | 'nao_joga' | null, now: Date): Promise<number[]> {
  const pelada = await peladaDoMes(db, mes, now);
  if (!pelada) return [];
  const naLista: number[] = [];
  for (const id of ids) {
    const foto = await fotoDaPresenca(db, pelada.id, id);
    const esta = !!foto && foto.status !== 'removido';
    if (querem === 'nao_joga') {
      if (esta) await adminRemover(db, pelada.id, id, now);
      continue;
    }
    if (!esta && querem === 'joga') await adminAdicionar(db, pelada.id, id, now);
    if (esta || querem === 'joga') naLista.push(id);
  }
  return naLista;
}

export async function botarMensalistas(db: DB, mes: string, ids: number[], op: { quem: string; descricao: string; now: Date }): Promise<void> {
  await mudando(db, { mes, ids, ...op }, async (tx) => {
    for (const id of ids) await entrar(tx, mes, id, op.now);
  });
}

export async function trocarMensalista(db: DB, mes: string, sai: number, entra: number, op: { quem: string; descricao: string; now: Date }): Promise<void> {
  await mudando(db, { mes, ids: [sai, entra], ...op }, async (tx) => {
    await mensalistasDoMes(tx, mes);
    await sair(tx, mes, sai, 'cancelada', op.now);
    await entrar(tx, mes, entra, op.now);
  });
}

// ---- Pagamento ---------------------------------------------------------------------

/** Marca como paga; quem tinha saído volta para a lista (se houver vaga). */
export async function marcarPagas(
  db: DB,
  mes: string,
  ids: number[],
  op: { quem: string; descricao: string; now: Date; origem: 'manual' | 'comprovante'; comprovante?: NovoComprovante },
): Promise<void> {
  await mudando(db, { mes, ids, ...op }, async (tx) => {
    for (const id of ids) {
      const desta = and(eq(mensalidades.mes, mes), eq(mensalidades.jogadorId, id));
      const [linha] = await tx.select().from(mensalidades).where(desta);
      if (!linha) throw new ErroMensalidade('Essa pessoa não é mensalista neste mês.');
      if (linha.situacao === 'paga') continue;
      // Num mês que já passou, só o pagamento é marcado: não há vaga para devolver.
      if (mes === mesDaVez(op.now) && ['retirada', 'cancelada'].includes(linha.situacao)) await entrar(tx, mes, id, op.now);
      await tx.update(mensalidades).set({ situacao: 'paga', pagaEm: op.now, origem: op.origem, marcadaPor: op.quem, pausadaAte: null }).where(desta);
      if (op.comprovante) await guardarComprovante(tx, { ...op.comprovante, mes, mensalidadeId: linha.id, situacao: 'aceito' });
    }
  });
}

export async function mudarSituacao(db: DB, mes: string, ids: number[], situacao: 'aberta' | 'dispensada', op: { quem: string; descricao: string; now: Date }): Promise<void> {
  await mudando(db, { mes, ids, ...op }, async (tx) => {
    await tx
      .update(mensalidades)
      .set({ situacao, pagaEm: null, origem: null, marcadaPor: op.quem })
      .where(and(eq(mensalidades.mes, mes), inArray(mensalidades.jogadorId, ids)));
  });
}

export async function pausarCobranca(db: DB, mes: string, ids: number[], ate: string, op: { quem: string; descricao: string; now: Date }): Promise<void> {
  await mudando(db, { mes, ids, ...op }, async (tx) => {
    await tx.update(mensalidades).set({ pausadaAte: ate }).where(and(eq(mensalidades.mes, mes), inArray(mensalidades.jogadorId, ids)));
  });
}

export async function pararLembretes(db: DB, mes: string, parar: boolean): Promise<void> {
  await db.update(mensalidadeMeses).set({ semLembrete: parar }).where(eq(mensalidadeMeses.mes, mes));
}

/** Quem estava na lista da primeira pelada do mês (para cobrar a diária de quem não pagou e jogou). */
export async function quemJogouNaData(db: DB, peladaId: number, ids: number[], now: Date): Promise<{ jogadorId: number; nome: string }[]> {
  const e = await estadoDaPelada(db, peladaId, now);
  if (e.cancelada) return [];
  return e.principal.filter((i) => i.confirmado && ids.includes(i.jogadorId)).map((i) => ({ jogadorId: i.jogadorId, nome: i.nome }));
}

// ---- Comprovantes ------------------------------------------------------------------

export type NovoComprovante = { codigo: string | null; mensagemId: string; pagador: string | null; valorCentavos: number | null; quando: Date };

async function guardarComprovante(db: DB, c: NovoComprovante & { mes: string; mensalidadeId: number | null; situacao: 'aceito' | 'duvida' | 'resolvido' }): Promise<number | null> {
  const [r] = await db.insert(mensalidadeComprovantes).values(c).onConflictDoNothing().returning({ id: mensalidadeComprovantes.id });
  return r?.id ?? null;
}

/** Comprovante que o robô não sabe de quem é; `null` se já estava guardado. */
export const guardarDuvida = (db: DB, mes: string, c: NovoComprovante) => guardarComprovante(db, { ...c, mes, mensalidadeId: null, situacao: 'duvida' });

/** Comprovante de quem já estava pago: guardado só para o mesmo código não valer de novo. */
export const guardarJaPago = (db: DB, mes: string, c: NovoComprovante) => guardarComprovante(db, { ...c, mes, mensalidadeId: null, situacao: 'resolvido' });

export async function comprovanteJaVisto(db: DB, codigo: string | null, mensagemId: string): Promise<boolean> {
  const porMensagem = await db.select({ id: mensalidadeComprovantes.id }).from(mensalidadeComprovantes).where(eq(mensalidadeComprovantes.mensagemId, mensagemId));
  if (porMensagem.length) return true;
  if (!codigo) return false;
  return (await db.select({ id: mensalidadeComprovantes.id }).from(mensalidadeComprovantes).where(eq(mensalidadeComprovantes.codigo, codigo))).length > 0;
}

export async function duvidasAbertas(db: DB, mes: string) {
  return db.select().from(mensalidadeComprovantes).where(and(eq(mensalidadeComprovantes.situacao, 'duvida'), eq(mensalidadeComprovantes.mes, mes))).orderBy(asc(mensalidadeComprovantes.id));
}

export async function resolverDuvida(db: DB, id: number): Promise<void> {
  await db.update(mensalidadeComprovantes).set({ situacao: 'resolvido' }).where(eq(mensalidadeComprovantes.id, id));
}

// ---- Interessados --------------------------------------------------

export async function listarInteressados(db: DB): Promise<{ jogadorId: number; nome: string; aprovado: boolean }[]> {
  return db
    .select({ jogadorId: mensalidadeInteressados.jogadorId, nome: jogadores.nome, aprovado: mensalidadeInteressados.aprovado })
    .from(mensalidadeInteressados)
    .innerJoin(jogadores, and(eq(jogadores.id, mensalidadeInteressados.jogadorId), eq(jogadores.ativo, true)))
    .orderBy(desc(mensalidadeInteressados.aprovado), asc(mensalidadeInteressados.desde));
}

/** `false`: já estava na fila. */
export async function porInteressado(db: DB, jogadorId: number, now: Date): Promise<boolean> {
  return (await db.insert(mensalidadeInteressados).values({ jogadorId, desde: now }).onConflictDoNothing().returning()).length > 0;
}

export async function tirarInteressado(db: DB, jogadorId: number): Promise<boolean> {
  return (await db.delete(mensalidadeInteressados).where(eq(mensalidadeInteressados.jogadorId, jogadorId)).returning()).length > 0;
}

/** Entra na lista do mês seguinte (na frente de quem só pediu). */
export async function aprovarEntrada(db: DB, mes: string, ids: number[], op: { quem: string; descricao: string; now: Date }): Promise<void> {
  await mudando(db, { mes, ids, ...op }, async (tx) => {
    for (const jogadorId of ids) {
      await tx.insert(mensalidadeInteressados).values({ jogadorId, desde: op.now, aprovado: true }).onConflictDoUpdate({ target: mensalidadeInteressados.jogadorId, set: { aprovado: true } });
    }
  });
}

/** Um sai agora (a vaga do mês fica com os diaristas) e o outro entra no mês seguinte. */
export async function trocarParaODepois(db: DB, mes: string, sai: number, entra: number, op: { quem: string; descricao: string; now: Date }): Promise<void> {
  await mudando(db, { mes, ids: [sai, entra], ...op }, async (tx) => {
    await sair(tx, mes, sai, 'cancelada', op.now);
    await tx.insert(mensalidadeInteressados).values({ jogadorId: entra, desde: op.now, aprovado: true }).onConflictDoUpdate({ target: mensalidadeInteressados.jogadorId, set: { aprovado: true } });
  });
}

// ---- Avisos e perguntas abertas -----------------------------------------------------

export async function avisosDoMes(db: DB, mes: string): Promise<Map<string, Date>> {
  const l = await db.select().from(mensalidadeAvisos).where(eq(mensalidadeAvisos.mes, mes));
  return new Map(l.map((a) => [a.chave, a.quando]));
}

export async function anotarAviso(db: DB, mes: string, chave: string, now: Date): Promise<void> {
  await db.insert(mensalidadeAvisos).values({ mes, chave, quando: now }).onConflictDoUpdate({ target: [mensalidadeAvisos.mes, mensalidadeAvisos.chave], set: { quando: now } });
}

export async function apagarAviso(db: DB, mes: string, chave: string): Promise<void> {
  await db.delete(mensalidadeAvisos).where(and(eq(mensalidadeAvisos.mes, mes), eq(mensalidadeAvisos.chave, chave)));
}

export async function guardarRecado(db: DB, para: string, partes: string[], now: Date): Promise<void> {
  await db.insert(mensalidadeRecados).values({ para, partes: JSON.stringify(partes), quando: now });
}

export async function recadosGuardados(db: DB): Promise<{ id: number; para: string; partes: string[]; quando: Date }[]> {
  const l = await db.select().from(mensalidadeRecados).orderBy(asc(mensalidadeRecados.id));
  return l.map((r) => ({ ...r, partes: JSON.parse(r.partes) as string[] }));
}

export async function apagarRecado(db: DB, id: number): Promise<void> {
  await db.delete(mensalidadeRecados).where(eq(mensalidadeRecados.id, id));
}

export async function lerPergunta(db: DB, para: string): Promise<{ dados: string; criadaEm: Date } | null> {
  const [p] = await db.select().from(mensalidadePerguntas).where(eq(mensalidadePerguntas.para, para));
  return p ? { dados: p.dados, criadaEm: p.criadaEm } : null;
}

export async function guardarPergunta(db: DB, para: string, dados: string, now: Date): Promise<void> {
  await db.insert(mensalidadePerguntas).values({ para, dados, criadaEm: now }).onConflictDoUpdate({ target: mensalidadePerguntas.para, set: { dados, criadaEm: now } });
}

export async function apagarPergunta(db: DB, para: string): Promise<void> {
  await db.delete(mensalidadePerguntas).where(eq(mensalidadePerguntas.para, para));
}

export { mesDaVez };
