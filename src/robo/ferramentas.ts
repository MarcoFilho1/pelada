import { desc, inArray, lte } from 'drizzle-orm';
import type { DB } from '@/db/client';
import { jogadores, peladas } from '@/db/schema';
import { acharJogador, normalizarNome, sugerirNome } from '@/domain/nome';
import { nomeDoPeriodo, periodoDaUrl } from '@/domain/periodo';
import type { LinhaRankingComNota, Periodo } from '@/domain/ranking';
import { mesDaVez, reais, SEM_DATA } from '@/domain/mensalidade';
import { dataDe } from '@/domain/tempo';
import { listaDosMensalistas } from './lista-mensalistas';
import { lerConfig, lerMes, nomesDosMensalistas } from '@/server/mensalidades';
import { previaMensalistasDoMes } from '@/server/mensalistas';
import { historicoDaPelada } from '@/server/partidas';
import { idDaPeladaDaData } from '@/server/pelada';
import { listarJogadores } from '@/server/jogadores';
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
    /** As mensagens em que o texto sai, quando uma delas tem linha em branco dentro (uma lista). */
    readonly partes?: string[],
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

/**
 * Os cadastrados que batem com um nome escrito: o de nome igual (esse é o jogador), os que começam
 * com ele ou têm uma palavra que começa com ele, e um parecido. "Sil" acha o Sil e mostra o Silvio à parte.
 */
export function procurarJogador(texto: string, nomes: string[]): { escrito: string; mesmoNome: string | null; comecamAssim: string[]; parecido: string | null; aviso: string } {
  const alvo = normalizarNome(texto);
  const pessoas = nomes.map((nome) => ({ nome }));
  const achado = alvo ? acharJogador(texto, pessoas) : null;
  const igual = nomes.find((n) => normalizarNome(n) === alvo) ?? null;
  const comecam = alvo.length >= 2 ? nomes.filter((n) => n !== igual && normalizarNome(n).split(' ').some((p) => p.startsWith(alvo))).sort((a, b) => a.localeCompare(b, 'pt-BR')) : [];
  const parecido = igual || comecam.length ? null : (sugerirNome(texto, pessoas)?.nome ?? null);
  const aviso = igual
    ? `"${igual}" é o cadastro com esse nome; os outros são pessoas diferentes.`
    : achado && 'jogador' in achado
      ? `Só "${achado.jogador.nome}" começa assim.`
      : comecam.length
        ? 'Ninguém tem esse nome exato: pergunte qual é.'
        : parecido
          ? `Ninguém com esse nome; o mais parecido é "${parecido}" (pergunte antes de usar).`
          : 'Ninguém cadastrado com esse nome.';
  return { escrito: texto, mesmoNome: igual, comecamAssim: comecam.slice(0, 10), parecido, aviso };
}

/** O mesmo aviso com ou sem proposta em andamento: por ele não se adivinha nada. */
const TIMES_DEPOIS = 'Os times de hoje saem quando os organizadores mandarem; não diga se já houve sorteio.';

/** `timesPendentes`: há times propostos esperando votos; enquanto houver, a IA não vê time nenhum. */
export function ferramentasDeLeitura(
  db: DB,
  agora: () => Date,
  op: {
    timesPendentes?: () => boolean;
    pix?: { valor: string; chave: string } | null;
    /** A diária da última pelada (`resumoDaDiaria`): `null` sem cobrança aberta. */
    diaria?: () => { pelada: string; situacao: string } | null;
  } = {},
): Ferramenta[] {
  const ranking = async (periodoTxt: string | undefined) => {
    const { periodo, linhas } = await rankingDoPeriodoPedido(db, agora(), periodoTxt);
    return { periodo: nomeDoPeriodo(periodo), linhas };
  };

  return [
    {
      nome: 'procurar_jogador',
      descricao:
        'Quem está cadastrado no site com um nome ou apelido ("tem algum Sil cadastrado?", "o Sil é cadastrado?") e qual nome de cadastro bate com o que a pessoa escreveu. Use antes de dizer que alguém é ou não é cadastrado, e quando o nome escrito for curto ou parecido com outro. Não traz nota.',
      parametros: { type: 'object', properties: { nome: { type: 'string', description: 'O nome como a pessoa escreveu.' } }, required: ['nome'], additionalProperties: false },
      async executar(args) {
        const { nome } = (args ?? {}) as { nome?: string };
        return procurarJogador(nome ?? '', (await listarJogadores(db, { incluirInativos: false })).map((j) => j.nome));
      },
    },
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
      nome: 'ver_lista_de_mensalistas',
      descricao: 'Mostra a lista dos mensalistas do mês (no fim do mês, já é o mês que vem), no mesmo formato da lista de presença, com quem pagou e quem falta. O robô manda o texto sozinho. Use sempre que pedirem para ver ou mandar aqui a lista de mensalistas, ou quem são os mensalistas. No privado com quem cuida dos mensalistas, use mensalistas_ver.',
      parametros: semParametros,
      async executar() {
        // A lista já é a resposta inteira: a fala do modelo só a repetiria (e já inventou prazo).
        const lista = await listaDosMensalistas(db, mesDaVez(agora()), agora());
        return new TextoPronto(lista, 'lista', undefined, [], true, [lista]);
      },
    },
    {
      nome: 'mensalistas_do_mes',
      descricao: 'Dados dos mensalistas do mês, só para perguntas sobre alguém ou quantos são (responda só o que perguntaram, sem listar os nomes). Para mostrar a lista, use ver_lista_de_mensalistas.',
      parametros: semParametros,
      async executar() {
        const mes = mesDaVez(agora());
        const { ids, copiado } = await previaMensalistasDoMes(db, mes);
        const linhas = ids.length ? await db.select({ nome: jogadores.nome }).from(jogadores).where(inArray(jogadores.id, ids)) : [];
        return { mes, aindaNaoDefinidos: copiado, total: linhas.length, mensalistas: linhas.map((l) => l.nome).sort((a, b) => a.localeCompare(b, 'pt-BR')) };
      },
    },
    {
      nome: 'ficha_do_jogador',
      descricao: 'Os números de uma pessoa (pontos, jogos, vitórias, gols, assistências, aproveitamento e posição) num período. Para "quantos gols eu tenho", "como tá o Caio".',
      parametros: { type: 'object', properties: { nome: { type: 'string', description: 'O nome no site.' }, periodo: { type: 'string', description: 'Vazio para o mês; "geral" para tudo; ou AAAA-MM.' } }, required: ['nome', 'periodo'], additionalProperties: false },
      async executar(args) {
        const { nome, periodo: p } = (args ?? {}) as { nome?: string; periodo?: string };
        const { periodo, linhas } = await ranking(p?.trim() || undefined);
        const achado = nome ? acharJogador(nome, linhas) : null;
        if (!achado) return { periodo, aviso: `${nome ?? 'Essa pessoa'} não tem partida nesse período.` };
        if (!('jogador' in achado)) return { periodo, variosComEsseNome: achado.varios.map((v) => v.nome) };
        const l = achado.jogador;
        return { periodo, nome: l.nome, posicao: linhas.indexOf(l) + 1, de: linhas.length, pontos: l.pontos, jogos: l.jogos, vitorias: l.vitorias, empates: l.empates, derrotas: l.derrotas, gols: l.gols, assistencias: l.assistencias, aproveitamento: l.aproveitamento };
      },
    },
    {
      nome: 'situacao_de_pagamento',
      descricao: 'Pagamentos: a chave Pix, o valor da diária, se a diária da última pelada ainda tem cobrança (quantos faltam) ou já acabou, a mensalidade do mês (se está aberta, o valor, a data limite) e, para uma pessoa, se é mensalista e se já pagou. Para "já paguei?", "qual o Pix?", "quanto é a diária?", "quanto é a mensalidade?", "até quando pago?". Só responda de uma pessoa se ela mesma perguntou ou se for organizador no privado.',
      parametros: { type: 'object', properties: { nome: { type: 'string', description: 'O nome no site, ou vazio para só o mês.' } }, required: ['nome'], additionalProperties: false },
      async executar(args) {
        const { nome } = (args ?? {}) as { nome?: string };
        const mes = mesDaVez(agora());
        const aberto = await lerMes(db, mes);
        const config = await lerConfig(db);
        const base = { pix: op.pix?.chave ?? 'não sei', diaria: op.pix ? `R$ ${op.pix.valor}` : 'não sei', comoPagar: 'manda o comprovante no grupo', diariaDaUltimaPelada: op.diaria?.() ?? 'nenhuma cobrança de diária aberta', mes, aberta: !!aberto, valor: aberto || config ? reais(aberto?.valorCentavos ?? config!.valorCentavos) : 'ainda não definido', dataLimite: aberto ? (aberto.vencimento === SEM_DATA ? 'sem data limite' : aberto.vencimento) : null };
        if (!nome?.trim()) return base;
        const pessoas: { nome: string; situacao: string }[] = aberto ? aberto.itens.filter((i) => i.situacao !== 'cancelada') : (await nomesDosMensalistas(db, mes)).map((x) => ({ ...x, situacao: 'aberta' as const }));
        const achado = acharJogador(nome, pessoas);
        if (!achado || !('jogador' in achado)) return { ...base, pessoa: nome, mensalista: false, aviso: 'Não é mensalista neste mês; joga como diarista.' };
        return { ...base, pessoa: achado.jogador.nome, mensalista: true, ...(aberto ? { situacao: achado.jogador.situacao === 'aberta' ? 'falta pagar' : achado.jogador.situacao } : {}) };
      },
    },
    {
      nome: 'partidas_de_uma_data',
      descricao: 'As partidas e os placares de uma pelada passada, pela data. Para "quanto foi na quarta passada", "placares do dia 25/11".',
      parametros: { type: 'object', properties: { data: { type: 'string', description: 'AAAA-MM-DD.' } }, required: ['data'], additionalProperties: false },
      async executar(args) {
        const { data } = (args ?? {}) as { data?: string };
        if (!data || !/^\d{4}-\d{2}-\d{2}$/.test(data)) throw new ErroDeFerramenta('A data é AAAA-MM-DD.');
        const id = await idDaPeladaDaData(db, data);
        if (id === null) return { data, aviso: 'Não tem pelada nessa data.' };
        const historico = await historicoDaPelada(db, id);
        return { data, partidas: historico.map((h, i) => ({ numero: i + 1, timeA: h.timeA.cor, timeB: h.timeB.cor, placarA: h.placar.A, placarB: h.placar.B, resultado: h.resultado })) };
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
        if (op.timesPendentes?.() && p.data === dataDe(agora())) return { data: p.data, ehHoje: true, times: [], aviso: TIMES_DEPOIS };
        const ts = await timesDaPelada(db, p.id);
        if (!ts.length && p.data === dataDe(agora())) return { data: p.data, ehHoje: true, times: [], aviso: TIMES_DEPOIS };
        return { data: p.data, ehHoje: p.data === dataDe(agora()), times: ts.map((t) => ({ cor: t.cor, jogadores: t.jogadores.map((j) => j.nome) })) };
      },
    },
  ];
}
