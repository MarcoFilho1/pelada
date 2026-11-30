import { desc, inArray, lte } from 'drizzle-orm';
import type { DB } from '@/db/client';
import { jogadores, peladas } from '@/db/schema';
import { nomeDoPeriodo, periodoDaUrl } from '@/domain/periodo';
import type { LinhaRankingComNota, Periodo } from '@/domain/ranking';
import { dataDe, mesDe } from '@/domain/tempo';
import { previaMensalistasDoMes } from '@/server/mensalistas';
import { historicoDaPelada } from '@/server/partidas';
import { estadoDaSemanaSemCriar } from '@/server/presencas';
import { periodosDisponiveis, rankingDoPeriodo } from '@/server/ranking';
import { timesDaPelada } from '@/server/times';

/** JSON Schema dos argumentos, no formato estrito (`strict: true`) da API: sem propriedades extras. */
export type Parametros = {
  type: 'object';
  properties: Record<string, { type: 'string'; enum?: string[]; description?: string } | { type: 'integer'; enum: number[]; description?: string }>;
  required?: string[];
  additionalProperties: false;
};

/**
 * Texto que vai ao grupo palavra por palavra, mesmo que o modelo o reescreva ou a conversa falhe:
 * `acao` (mudança na lista, com o "pedido por"), `lista` (a lista inteira e as consultas: ranking, fila, times, notas; nunca cortadas) e
 * `sorteio` (a proposta que o "sim" salva). `descartar` desfaz o que ninguém vai ver.
 */
export class TextoPronto {
  constructor(
    readonly texto: string,
    readonly como: 'acao' | 'lista' | 'sorteio',
    readonly descartar?: () => void,
    /** Mudança na lista: de quem (a fala do modelo que só repete isso sai, o texto pronto já diz). */
    readonly nomes: string[] = [],
    /** O texto já é a resposta inteira: a fala do modelo, que só o repetiria, não sai. */
    readonly semFala = false,
  ) {}
}

/** Falha esperada de ferramenta: o texto volta ao modelo como `tool_result` com `is_error`. */
export class ErroDeFerramenta extends Error {}

export type Ferramenta = {
  nome: string;
  descricao: string;
  parametros: Parametros;
  /** Recebe o `input` já como objeto (o SDK faz o parse); valida antes de usar. */
  executar(args: unknown): Promise<unknown>;
  /** Mexe na lista: no máximo 3 por conversa, contadas no código. */
  altera?: boolean;
  /** Pede o sorteio: no máximo 1 por conversa. */
  sorteio?: boolean;
};

const TOPO = 20;

export const semParametros: Parametros = { type: 'object', properties: {}, additionalProperties: false };
const comPeriodo: Parametros = {
  type: 'object',
  properties: {
    periodo: {
      type: 'string',
      description: "'geral', um ano ('2026') ou um mês ('2026-11'). Omitido: o mês atual, ou o geral se ele não teve partidas.",
    },
  },
  additionalProperties: false,
};

function lerPeriodo(args: unknown): string | undefined {
  if (args == null) return undefined;
  if (typeof args !== 'object' || Array.isArray(args)) throw new ErroDeFerramenta('Argumentos inválidos.');
  const p = (args as { periodo?: unknown }).periodo;
  if (p === undefined || p === null) return undefined;
  if (typeof p !== 'string') throw new ErroDeFerramenta('Período inválido.');
  return p;
}

/** Só leitura (nunca cria pelada): a pelada de hoje ou, fora da quarta, a última até hoje. */
export async function peladaDaNoite(db: DB, agora: Date): Promise<{ id: number; data: string } | null> {
  const [p] = await db
    .select({ id: peladas.id, data: peladas.data })
    .from(peladas)
    .where(lte(peladas.data, dataDe(agora)))
    .orderBy(desc(peladas.data))
    .limit(1);
  return p ?? null;
}

/** Ranking do período pedido; sem período (ou inválido), o padrão da tela de Ranking: mês atual se teve partida, senão geral. */
export async function rankingDoPeriodoPedido(db: DB, agora: Date, periodoTxt?: string): Promise<{ periodo: Periodo; linhas: LinhaRankingComNota[] }> {
  const periodo = periodoDaUrl(periodoTxt, await periodosDisponiveis(db), agora);
  return { periodo, linhas: await rankingDoPeriodo(db, periodo) };
}

/** Quem fez gol, por gols, depois assistências, depois nome. */
export function ordenarArtilharia<T extends { nome: string; gols: number; assistencias: number }>(linhas: T[]): T[] {
  return linhas
    .filter((l) => l.gols > 0)
    .sort((a, b) => b.gols - a.gols || b.assistencias - a.assistencias || a.nome.localeCompare(b.nome, 'pt-BR'));
}

/** `timesPendentes`: há times propostos esperando votos; enquanto houver, a IA não vê time nenhum. */
export function ferramentasDeLeitura(db: DB, agora: () => Date, op: { timesPendentes?: () => boolean } = {}): Ferramenta[] {
  const ranking = async (periodoTxt: string | undefined) => {
    const { periodo, linhas } = await rankingDoPeriodoPedido(db, agora(), periodoTxt);
    return { periodo: nomeDoPeriodo(periodo), linhas };
  };

  return [
    {
      nome: 'lista_da_semana',
      descricao: 'Dados da lista da próxima pelada (quarta): quem está na lista, quem confirmou, a fila e as vagas. Para perguntas sobre alguém. Para mostrar a lista ("como está a lista", "manda a lista"), use ver_lista.',
      parametros: semParametros,
      async executar() {
        const e = await estadoDaSemanaSemCriar(db, agora());
        const nomes = (l: typeof e.principal) => l.map((i) => ({ nome: i.nome, tipo: i.tipo, confirmado: i.confirmado }));
        return {
          data: e.data,
          aberta: e.aberta,
          cancelada: e.cancelada,
          vagas: e.vagas,
          lista: nomes(e.principal),
          fila: nomes(e.fila),
          foraDoPrazo: e.foraDoPrazo.map((i) => i.nome),
        };
      },
    },
    {
      nome: 'mensalistas_do_mes',
      descricao: 'Os mensalistas do mês atual.',
      parametros: semParametros,
      async executar() {
        const mes = mesDe(agora());
        const { ids, copiado } = await previaMensalistasDoMes(db, mes);
        const linhas = ids.length ? await db.select({ nome: jogadores.nome }).from(jogadores).where(inArray(jogadores.id, ids)) : [];
        return { mes, aindaNaoDefinidos: copiado, mensalistas: linhas.map((l) => l.nome).sort((a, b) => a.localeCompare(b, 'pt-BR')) };
      },
    },
    {
      nome: 'ranking_detalhado',
      descricao: `Ranking detalhado (pontos, jogos, vitórias, gols, assistências, aproveitamento) em qualquer período, com os ${TOPO} primeiros. Para "o ranking" do mês, use a ferramenta ranking.`,
      parametros: comPeriodo,
      async executar(args) {
        const { periodo, linhas } = await ranking(lerPeriodo(args));
        return {
          periodo,
          total: linhas.length,
          jogadores: linhas.slice(0, TOPO).map((l, i) => ({
            posicao: i + 1,
            nome: l.nome,
            pontos: l.pontos,
            jogos: l.jogos,
            vitorias: l.vitorias,
            empates: l.empates,
            derrotas: l.derrotas,
            gols: l.gols,
            assistencias: l.assistencias,
            aproveitamento: l.aproveitamento,
          })),
        };
      },
    },
    {
      nome: 'artilharia_detalhada',
      descricao: `Artilharia detalhada (gols e assistências) em qualquer período, com os ${TOPO} primeiros. Para "os artilheiros" do mês, use a ferramenta artilheiros.`,
      parametros: comPeriodo,
      async executar(args) {
        const { periodo, linhas } = await ranking(lerPeriodo(args));
        const artilheiros = ordenarArtilharia(linhas)
          .slice(0, TOPO)
          .map((l, i) => ({ posicao: i + 1, nome: l.nome, gols: l.gols, assistencias: l.assistencias, jogos: l.jogos }));
        return { periodo, artilheiros };
      },
    },
    {
      nome: 'partidas_da_noite',
      descricao: 'As partidas já encerradas da pelada da noite (ou da última pelada): cores dos times, placar e resultado. Se ehHoje for false, a pelada de hoje ainda não existe e os dados são de data.',
      parametros: semParametros,
      async executar() {
        const p = await peladaDaNoite(db, agora());
        if (!p) return { data: null, ehHoje: false, partidas: [] };
        const historico = await historicoDaPelada(db, p.id);
        return {
          data: p.data,
          ehHoje: p.data === dataDe(agora()),
          partidas: historico.map((h, i) => ({
            numero: i + 1,
            timeA: h.timeA.cor,
            timeB: h.timeB.cor,
            placarA: h.placar.A,
            placarB: h.placar.B,
            resultado: h.resultado,
          })),
        };
      },
    },
    {
      nome: 'times_da_noite',
      descricao: 'Os times sorteados da pelada da noite (ou da última pelada): cor e jogadores de cada time. Se ehHoje for false, o sorteio de hoje ainda não existe e os dados são de data.',
      parametros: semParametros,
      async executar() {
        const p = await peladaDaNoite(db, agora());
        if (!p) return { data: null, ehHoje: false, times: [] };
        if (op.timesPendentes?.() && p.data === dataDe(agora())) return { data: p.data, ehHoje: true, times: [], aviso: 'Os times de hoje ainda não foram definidos.' };
        const ts = await timesDaPelada(db, p.id);
        return { data: p.data, ehHoje: p.data === dataDe(agora()), times: ts.map((t) => ({ cor: t.cor, jogadores: t.jogadores.map((j) => j.nome) })) };
      },
    },
  ];
}
