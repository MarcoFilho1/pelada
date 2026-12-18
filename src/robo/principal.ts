// Robô do WhatsApp. Uso:
//   pnpm robo                      laço de 1 em 1 minuto (o LaunchAgent roda este)
//   pnpm robo:ensaio [--agora=ISO] [--estado=caminho]   uma decisão, só imprime
//   pnpm robo:configurar [--nome="Outro grupo"]         QR + escolher o grupo
import { spawn, type ChildProcess } from 'node:child_process';
import { setDefaultResultOrder } from 'node:dns';
import { closeSync, existsSync, openSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { setDefaultAutoSelectFamilyAttemptTimeout } from 'node:net';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { getDb } from '@/db/client';
import { dataDe, diaMes, proximaQuarta } from '@/domain/tempo';
import { estadoDaPelada, estadoDaSemana, estadoDaSemanaSemCriar, restaurarPresenca } from '@/server/presencas';
import { definirEstadoManual, ErroLista, idDaPeladaDaData, peladaExistenteDaSemana } from '@/server/pelada';
import { partidaEmAndamento } from '@/server/partidas';
import { rankingsDaNoite } from '@/server/ranking';
import { cobradaHaPouco, decidir, emSilencio, esperaDepoisDeFalhar, quartoDeHora } from './agenda';
import { type AvisosDaBateria, jaAvisouDaBateria, avisoDaBateria, lerBateria, quemAvisarDaBateria } from './bateria';
import { aposEnvio, gravarEstado, lerEstado, nomeDoGrupo, pastaDoRobo } from './estado';
import { criarLinkAnotador } from '@/server/anotador';
import { cadastrarJogadores, listarJogadores } from '@/server/jogadores';
import { respostaCadastro } from './cadastro-zap';
import { mudarNota, renomearJogador, textoDasNotas, urlDoSite } from './organizador-zap';
import { consultar } from './consultas';
import { ferramentasDeLeitura } from './ferramentas';
import { fotografar, juntarNomes } from './foto';
import { emMensagensCurtas } from './persona';
import { Freio } from './freio';
import { criarCliente, perguntarEmPartes, type UsoDaIA } from './ia';
import { ConversasPrivadas } from './conversa-privada';
import { dentroDaJanela, proximaJanela } from './janela';
import { mexerNaLista } from './lista-zap';
import { montarMensagem } from './mensagem';
import { apelidosDoEnv, calvinhoDoEnv, configDasRespostas, podeGravarLista, responder, type Cancelamento, type MensagemRecebida } from './responder';
import { anuncioDeGuardado, anuncioParaGuardar, deGuardada, ehAdmin, importarTimesColados, paraGuardar, propostaVencida, salvarProposta, sortearTimesDaNoite, trocarNaProposta, type Proposta } from './sorteio-zap';
import { PedidosDoPrivado } from './juntar';
import { Mensalistas, type Gestor, type Novidades } from './mensalistas';
import { decidirComprovante, diaristaDaLegenda } from './mensalistas-comprovante';
import { apelidosDoRobo, chamouPeloApelido } from './chamado';
import { legendaEhNome } from './mensalistas-comandos';
import { acharJogador } from '@/domain/nome';
import { rotinaDosMensalistas } from './mensalistas-rotina';
import * as Mensalidades from '@/server/mensalidades';
import { mesDaVez, lerValor, quartasDoMes } from '@/domain/mensalidade';
import { comMaisDiaristas, semDiaristas, semPerdoado,MAX_ANALISES, analisadasHoje, aposLembrar, casarDiarista, casarPessoa, cobrancaAtiva, comprovanteJaGuardado, contarAnalise, horaDeAvisarDono, horaDoLembreteDiario, jaPagou, marcarTodos, novaCobranca, proximaManha, quemFalta, registrarPagamento, resumoDaDiaria, semDonoAvisados, semLembretes, textoDoLembrete, textoDoLembreteDiario, textoParaODono, type Pix } from './cobranca';
import { legendaViraConversa, lerComprovante, olharComoComprovante } from './comprovante';
import { MAX_NATURAIS_POR_DIA, naturalizar } from './natural';
import { marcaDe } from '@/domain/lista';
import { fimDePeladaDaVez, paraDeEsperar, textosDoResumo } from './resumo-da-noite';
import { configurarSegunda, horaDeMandarBomDia, textoDoBomDia } from './segunda';
import { umaVolta } from './volta';
import { EnvioIncerto, comEsperaDoLimite } from './limite';
import { PASTA_DO_DIARIO, limparDiario, registrarConversa } from './diario';
import { Calma } from './calma';
import { Contadores } from './contadores';
import { devedores, dividas, HistoricoDeDiarias, partesDaCobrancaNoGrupo, recusaPorDiaria, textoDaPelada, textoDasDividas } from './diarias';
import { Fila, type ForaDaVez } from './fila';
import { ConversaDaOrg, GrupoDeOrganizacao, nomeDoGrupoOrg, ORG, pedidoNaOrg } from './organizacao';
import { GrupoRecente } from './grupo-recente';
import { Seguradas } from './seguradas';
import { ListasVivas, listaNoTexto } from './listas-vivas';
import { listaDosMensalistas } from './lista-mensalistas';
import { textoWhatsApp } from '@/domain/copiarLista';
import { citacaoPedeResposta } from './citacao';
import { MIN_FALAS, RECADO_DO_CADERNO, apagarDia, aplicarPendente, aposLer, comSemente, diasParaLer, gravarCaderno, lerCaderno, lerComandoDoCaderno, lerFalas, lerODia, linhasDoCaderno, obedecer, ouvir, partesDoAnuncio } from './caderno';
import { avisoDaRevisao, avisoDoMerge, CaixaDaRevisao, CaixaNoBanco, diaDaRevisao, ehPodeMergear, lerDecisao } from './revisao';
import { anotarNoDiario, limparDiarioDoBanco, tirarRecado, gravarRecado } from '@/server/ponte-do-robo';
import type { WhatsApp } from './whatsapp';

// O Node tenta IPv6 e IPv4 do banco com só 250 ms cada; na internet lenta de casa as duas estouravam
// ("Failed query", ETIMEDOUT em ~760 ms) bem antes dos 10 s do pool. Com 2 s cada, a conexão espera a rede.
setDefaultAutoSelectFamilyAttemptTimeout(2000);
// IPv4 primeiro. Na rede de casa do tablet (16/12), o IPv6 até a IA não respondia, e cada pergunta
// ficava de 3 a 5 minutos presa antes de cair no IPv4 (o fetch não alterna as duas como o net).
// Enquanto isso, a fila parava e o robô parecia mudo no grupo.
setDefaultResultOrder('ipv4first');

const NOME_DO_GRUPO = 'Pelada 3.0';
const VOLTA_MS = 60_000;

/** A seção de cima do NOVIDADES.md, posta aqui ao compilar para o celular; rodando do código, não há. */
declare const __NOVIDADES__: Novidades | null | undefined;
const NOVIDADES: Novidades | null = typeof __NOVIDADES__ === 'undefined' ? null : (__NOVIDADES__ ?? null);

const pasta = pastaDoRobo(process.env, homedir());
const arquivoEstado = join(pasta, 'estado.json');
const pastaAuth = join(pasta, 'auth');

/** "2026-11-09 14:00" no horário de Recife (sempre UTC-3). */
function hora(d: Date): string {
  return new Date(d.getTime() - 3 * 3600_000).toISOString().slice(0, 16).replace('T', ' ');
}
/**
 * Com o robô longe do Mac da auto-revisão (num celular), o que ele escreve vai também para o banco,
 * que é a ponte entre os dois (docs/android.md). Ligado no laço, depois que o banco existe.
 */
let espelharNoBanco: ((tipo: 'conversa' | 'log', dados: string, quando: Date) => void) | null = null;
const log = (linha: string) => {
  const agora = new Date();
  console.log(`${hora(agora)} ${linha}`);
  // A volta de cada minuto sem novidade não interessa à revisão.
  if (linha !== 'nada a enviar') espelharNoBanco?.('log', `${hora(agora)} ${linha}`, agora);
};

/** O robô usa o banco como ponte quando não está no Mac, ou quando `ROBO_PONTE=banco` manda. */
function usaPonteNoBanco(): boolean {
  return process.env.ROBO_PONTE === 'banco' || (process.env.ROBO_PONTE !== 'pasta' && process.platform !== 'darwin');
}

function parar(msg: string, codigo = 1): never {
  console.error(msg);
  process.exit(codigo);
}

function argumento(nome: string): string | undefined {
  const pref = `--${nome}=`;
  return process.argv.find((a) => a.startsWith(pref))?.slice(pref.length);
}

/**
 * Lê o `.env` da pasta do robô (DATABASE_URL, ANTHROPIC_API_KEY, ROBO_ADMINS e, opcionais, ROBO_MODELO e ROBO_CALVINHO).
 * O que já está no ambiente vale mais (ex.: ensaio com o banco local).
 */
function carregarBanco(): void {
  const arquivo = join(pasta, '.env');
  if (existsSync(arquivo)) process.loadEnvFile(arquivo);
  if (!process.env.DATABASE_URL) {
    parar(
      `O robô não sabe onde está o banco da pelada.\n` +
        `Crie o arquivo "${arquivo}" com uma linha só:\n` +
        `DATABASE_URL=<a mesma DATABASE_URL do site na Vercel>`,
    );
  }
}

function lerEstadoOuParar(arquivo: string) {
  try {
    return lerEstado(arquivo);
  } catch (err) {
    return parar((err as Error).message);
  }
}

/** `ROBO_MOTOR=zapgate` no `.env`: o robô fala com o WhatsApp pelo ZapGate em vez da Baileys. */
function usaZapGate(): boolean {
  return process.env.ROBO_MOTOR === 'zapgate';
}

/** Conexão pelo ZapGate (ver docs/zapgate.md). Parear é com o próprio ZapGate: `zapgate pair pelada`. */
/** Quieto depois de conectar e sem avisos em rajada (ver `calma.ts`). `ROBO_CALMA=0` desliga; no ensaio (banco de mentira) não vale. */
const calma = new Calma();
const comCalma = () => process.env.ROBO_CALMA !== '0' && !process.env.DATABASE_URL?.startsWith('pglite:');
/** Quantas mensagens saíram: diz se um aviso do laço mandou alguma coisa. */
let mensagensEnviadas = 0;
/** O que saiu pelo ZapGate, com os ids (para editar a lista depois). */
let saidas: ((conversa: string, textos: string[], ids: string[]) => void) | null = null;

async function conectarPeloZapGate(prazoMs?: number, aoReceber?: (m: MensagemRecebida) => void, aoAtrasada?: (m: MensagemRecebida) => void): Promise<WhatsApp> {
  const { conectarMotor } = await import('./whatsapp-zapgate');
  const { ErroFatalWhatsApp } = await import('./whatsapp');
  const arquivo = join(pasta, '.env');
  if (existsSync(arquivo)) process.loadEnvFile(arquivo); // o `configurar` não carrega o banco
  const chave = process.env.ZAPGATE_KEY;
  const segredo = process.env.ZAPGATE_WEBHOOK_SECRET;
  if (!chave || !segredo) {
    parar('Com ROBO_MOTOR=zapgate, o .env do robô precisa de ZAPGATE_KEY e ZAPGATE_WEBHOOK_SECRET (veja docs/zapgate.md).');
  }
  try {
    return await conectarMotor({
      url: process.env.ZAPGATE_URL ?? 'http://127.0.0.1:8787',
      chave: chave!,
      sessao: process.env.ZAPGATE_SESSAO ?? 'pelada',
      portaWebhook: Number(process.env.ZAPGATE_WEBHOOK_PORTA ?? 8788),
      segredoWebhook: segredo!,
      prazoMs,
      log,
      aoReceber,
      ...(aoAtrasada ? { aoAtrasada } : {}),
      aoLigar: (desde) => calma.ligou(desde, new Date()),
      aoMudar: (conectado) => calma.mudou(conectado, new Date()),
      aoEnviar: () => void mensagensEnviadas++,
      aoSair: (conversa, textos, ids) => saidas?.(conversa, textos, ids),
      aoFalhar: (e) => {
        log(e.message);
        process.exit(1);
      },
    });
  } catch (err) {
    if (err instanceof ErroFatalWhatsApp) parar(`${hora(new Date())} ${err.message}`);
    throw err;
  }
}

/** No laço, `prazoMs` evita ficar preso esperando a rede (a volta seguinte tenta de novo). */
async function conectarWhatsApp(mostrarQr: boolean, prazoMs?: number, aoReceber?: (m: MensagemRecebida) => void, aoAtrasada?: (m: MensagemRecebida) => void): Promise<WhatsApp> {
  if (usaZapGate()) return conectarPeloZapGate(prazoMs, aoReceber, aoAtrasada);
  const { conectar, ErroFatalWhatsApp } = await import('./whatsapp');
  try {
    return await conectar({
      pastaAuth,
      mostrarQr,
      prazoMs,
      log,
      aoReceber,
      aoFalhar: (e) => {
        log(e.message);
        process.exit(1);
      },
    });
  } catch (err) {
    if (err instanceof ErroFatalWhatsApp) parar(`${hora(new Date())} ${err.message}`);
    throw err;
  }
}

// ---------- ensaio ----------

async function ensaio(): Promise<void> {
  carregarBanco();
  configurarSegunda(process.env);
  const textoAgora = argumento('agora');
  const now = textoAgora ? new Date(textoAgora) : new Date();
  if (Number.isNaN(now.getTime())) parar(`--agora inválido: "${textoAgora}". Exemplo: --agora=2026-11-11T12:00:00-03:00`);
  const estado = lerEstadoOuParar(argumento('estado') ?? arquivoEstado);
  const lista = await estadoDaSemanaSemCriar(getDb(), now); // só lê: o ensaio nunca cria pelada
  const foto = fotografar(lista);
  const tipo = decidir(now, foto, estado);
  console.log(`[ensaio] ${hora(now)} (Recife) → ${tipo ?? 'nada a enviar'}`);
  if (tipo) console.log(`\n${montarMensagem(tipo, lista, foto, estado.ultimo?.foto ?? null)}`);
}

// ---------- configurar ----------

/**
 * Conexão do `configurar`: se o login guardado não vale mais (o WhatsApp desconectou o aparelho),
 * guarda a pasta antiga ao lado e começa de novo com um QR novo, em vez de só repetir o aviso.
 */
async function conectarParaConfigurar(): Promise<WhatsApp> {
  // Com o ZapGate, o pareamento é dele (`zapgate pair pelada`); aqui só se escolhe o grupo.
  if (usaZapGate()) return conectarPeloZapGate();
  const { ErroFatalWhatsApp, MSG_DESLOGADO } = await import('./whatsapp');
  try {
    return await conectarSemParar();
  } catch (err) {
    if (!(err instanceof ErroFatalWhatsApp) || err.message !== MSG_DESLOGADO || !existsSync(pastaAuth)) {
      if (err instanceof ErroFatalWhatsApp) parar(`${hora(new Date())} ${err.message}`);
      throw err;
    }
    const guardada = `${pastaAuth}-antigo-${Date.now()}`;
    renameSync(pastaAuth, guardada);
    log(`O login antigo do WhatsApp não vale mais (guardado em ${guardada}). Leia o QR novo.`);
    return conectarWhatsApp(true);
  }
}

/** Como `conectarWhatsApp(true)`, mas devolve o erro fatal em vez de parar o programa. */
async function conectarSemParar(): Promise<WhatsApp> {
  const { conectar } = await import('./whatsapp');
  return conectar({
    pastaAuth,
    mostrarQr: true,
    log,
    aoFalhar: (e) => {
      log(e.message);
      process.exit(1);
    },
  });
}

async function configurar(): Promise<void> {
  const nome = argumento('nome') ?? NOME_DO_GRUPO;
  const estado = lerEstadoOuParar(arquivoEstado);
  const wa = await conectarParaConfigurar();
  const grupos = await wa.gruposChamados(nome);
  let escolhido = grupos[0];
  if (grupos.length === 0) {
    await wa.fechar();
    parar(`Nenhum grupo chamado "${nome}" neste número. Adicione o número do robô ao grupo (nome exato) e rode de novo.`);
  }
  if (grupos.length > 1) {
    console.log(`Há ${grupos.length} grupos chamados "${nome}":`);
    grupos.forEach((g, i) => console.log(`  ${i + 1}) ${g.participantes} participantes (${g.id})`));
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    const resposta = Number((await rl.question('Qual é o certo? Digite o número: ')).trim());
    rl.close();
    escolhido = grupos[resposta - 1];
    if (!escolhido) {
      await wa.fechar();
      parar('Número inválido. Rode `pnpm robo:configurar` de novo.');
    }
  }
  // Grupo novo começa do zero: a próxima mensagem dele é a primeira da semana.
  const novo =
    estado.grupoId === escolhido.id
      ? { ...estado, grupoNome: escolhido.nome }
      : { ultimo: null, aberturaEnviada: null, grupoId: escolhido.id, grupoNome: escolhido.nome };
  gravarEstado(arquivoEstado, novo);
  console.log(`Pronto: o robô vai mandar no grupo "${escolhido.nome}" (${escolhido.participantes} participantes).`);
  await new Promise((r) => setTimeout(r, 2_000)); // deixa a Baileys terminar de salvar o login
  await wa.fechar();
}

// ---------- laço ----------

let cafe: ChildProcess | null = null;

/**
 * Dentro da janela, um `caffeinate -i` preso ao nosso pid (morre junto com o robô). Só no Mac:
 * no app Android quem segura o aparelho acordado é o serviço do app (docs/android.md).
 */
function manterAcordado(sim: boolean): void {
  if (process.platform !== 'darwin') return;
  if (sim && !cafe) {
    const filho = spawn('caffeinate', ['-i', '-w', String(process.pid)], { stdio: 'ignore' });
    filho.on('exit', () => {
      if (cafe === filho) cafe = null;
    });
    filho.on('error', (e) => log(`caffeinate falhou: ${e.message}`));
    cafe = filho;
  } else if (!sim && cafe) {
    cafe.kill();
    cafe = null;
  }
}

/** Uma tarefa por vez: as respostas e a volta automática mexem no mesmo `estado`. */
async function laco(): Promise<void> {
  carregarBanco();
  let estado = lerEstadoOuParar(arquivoEstado);
  const grupoId = estado.grupoId;
  if (!grupoId) parar('O robô ainda não sabe em qual grupo mandar. Rode `pnpm robo:configurar` primeiro.');
  const db = getDb();
  const fila = new Fila();
  const emFila = <T>(tarefa: () => Promise<T>) => fila.naVez(tarefa);

  const { ia, admins } = configDasRespostas(process.env);
  const urlSite = urlDoSite(process.env);
  // Um cliente da Anthropic para o robô todo; a chave nunca vai para o log.
  const clienteIA = ia ? criarCliente(ia.chave) : null;
  const contadores = new Contadores(join(pasta, 'contadores.json'));
  const listasVivas = new ListasVivas(
    contadores,
    async (conversa, id, texto) => {
      const wa = await conexao!;
      if (!wa.editar) throw new Error('este caminho não edita');
      await wa.editar(conversa, id, texto);
    },
    log,
  );
  saidas = (conversa, textos, ids) => listasVivas.saiu(conversa, textos, ids, new Date());
  const freio = new Freio(() => new Date(), { ler: () => contadores.ler('perguntas'), gravar: (v) => contadores.gravar('perguntas', v) });
  // Horários de segunda (lista e bom dia) do .env do robô.
  configurarSegunda(process.env);
  // A proposta de times volta do estado depois de um reinício (com os votos e a validade).
  const proposta = { atual: deGuardada(estado.proposta) as Proposta | null };
  let propostaGravada = proposta.atual;
  const anuncio = { atual: anuncioDeGuardado(estado.anuncio) };
  let anuncioGravado = anuncio.atual;
  const gravar = (novo: typeof estado) => {
    try {
      gravarEstado(arquivoEstado, novo);
    } catch (err) {
      log(`ATENÇÃO: lista enviada, mas o estado não foi gravado (${(err as Error).message}).`);
    }
    guardarDiarias(novo.cobranca);
  };
  // O histórico das diárias no banco: só das cobranças a partir do dia em que ele começou (nada para trás).
  const historicoDiarias = new HistoricoDeDiarias(db);
  if (!contadores.ler<string>('diariasDesde')) contadores.gravar('diariasDesde', dataDe(new Date()));
  let cobrancaGuardada = estado.cobranca ?? null;
  function guardarDiarias(c: typeof estado.cobranca) {
    if (!c || c === cobrancaGuardada || c.data < (contadores.ler<string>('diariasDesde') ?? '9999')) return;
    cobrancaGuardada = c;
    void historicoDiarias.guardar(c, new Date()).catch((err) => log(`histórico das diárias não gravou: ${(err as Error).message}`));
  }
  /** Quem deve diária de pelada anterior não entra nem confirma na lista (um organizador pode liberar). `null`: pode. */
  const bloqueioDaDiaria = async (nome: string, now: Date): Promise<string | null> => {
    try {
      const r = await recusaPorDiaria(db, historicoDiarias, nome, now, pix);
      if (r) log(`lista: ${r.nome} deve diária (${r.datas.join(', ')}), não entrou`);
      return r?.texto ?? null;
    } catch (err) {
      // Sem o banco, ninguém é barrado.
      log(`histórico das diárias não respondeu: ${(err as Error).message}`);
      return null;
    }
  };
  // Desde quando este robô guarda estado: o fim de pelada de uma noite anterior não é dele.
  if (!estado.desde) {
    estado = { ...estado, desde: new Date().toISOString() };
    gravar(estado);
  }
  let conversaMensalistas: Mensalistas | null = null;
  const org = new GrupoDeOrganizacao(nomeDoGrupoOrg(process.env), contadores, log);
  const conversaDaOrg = new ConversaDaOrg();
  // Uma conexão só, aberta abaixo; mensagens que chegam enquanto ela abre esperam por ela.
  let conexao: Promise<WhatsApp> | null = null;
  /**
   * O que o robô começa a mandar: sem confirmação a mensagem pode ter saído, e tentar de novo a mandaria
   * duas vezes. Conta como mandada.
   */
  const semRepetir = async (mandar: () => Promise<unknown>): Promise<void> => {
    try {
      await mandar();
    } catch (err) {
      if (!(err instanceof EnvioIncerto)) throw err;
      log('mensagem sem confirmação do WhatsApp: pode ter saído, não mando de novo');
    }
  };
  /** Um aviso no grupo de organização, uma vez só; `false`: não vale agora, e o aviso segue no privado. */
  const avisarNaOrg = async (partes: string[], op: { esperar?: boolean } = {}): Promise<boolean> => {
    if (!org.ativo() || !partes.length) return false;
    const wa = await conexao!;
    const saiu = await org.mandar(async (id) => {
      const enviar = () =>
        semRepetir(async () => {
          if (wa.enviarCancelavel) await wa.enviarCancelavel(id, partes);
          else for (const p of partes) await wa.enviar(id, p);
        });
      // Só o aviso em segundo plano espera o limite: na fila, a espera seguraria todas as respostas.
      if (op.esperar) await comEsperaDoLimite(enviar, { aoEsperar: (tipo, ms) => log(`aviso ao grupo de organização segurado pelo limite (por ${tipo}); tenta de novo em ${Math.round(ms / 1000)} s`) });
      else await enviar();
    });
    if (saiu) {
      conversaDaOrg.disse(partes, new Date());
      memoria.registrarRobo(ORG, partes, new Date());
    }
    return saiu;
  };
  /** Conversa em parágrafos sai em mensagens curtas, numa entrega só; lista, times e ranking saem inteiros. */
  const enviarSeparado = async (wa: WhatsApp, jid: string, texto: string): Promise<void> => {
    const partes = emMensagensCurtas(texto);
    await semRepetir(async () => {
      if (partes.length > 1 && wa.enviarCancelavel) await wa.enviarCancelavel(jid, partes);
      else await wa.enviar(jid, texto);
    });
  };
  /**
   * Resumo e lembrete do fim da pelada, no grupo: à noite até as 23:30 (passam do silêncio das
   * 23:00) ou, se não deu, na manhã seguinte até o meio-dia. `ate`: o fim da janela da vez.
   */
  const enviarNoFimDaPelada = async (texto: string, ate: Date) => {
    const wa = await conexao!;
    if (new Date() >= ate) throw new Error('passou da hora; o fim da pelada não sai mais nesta janela');
    await enviarSeparado(wa, grupoId, texto);
  };
  /**
   * Um aviso no grupo; se o ZapGate disser que a mensagem em partes falhou, tenta uma vez com o texto
   * inteiro numa mensagem só (o grupo recusou partes em 09/12 e a cobrança não saiu). `ate`: o fim da
   * janela do fim da pelada (resumo, lembrete); sem ele, vale o silêncio das 23h às 8h.
   */
  const enviarNoGrupoInteiroSeFalhar = async (texto: string, ate?: Date) => {
    try {
      if (ate) await enviarNoFimDaPelada(texto, ate);
      else await enviarSeparado(await conexao!, grupoId, texto);
    } catch (err) {
      const msg = (err as Error).message;
      if (!/a mensagem falhou/.test(msg) || emMensagensCurtas(texto).length < 2) throw err;
      log(`aviso em partes não saiu (${msg}); tento numa mensagem só`);
      const wa = await conexao!;
      if (ate ? new Date() >= ate : emSilencio(new Date())) throw err;
      // O ZapGate guarda o texto das partes que falharam e recusaria o mesmo texto como repetido
      // (duplicate_content; ele ignora espaços e quebras): muda só o ponto final.
      const inteiro = texto.trim();
      await semRepetir(() => wa.enviar(grupoId, /[.!?]$/.test(inteiro) ? inteiro.slice(0, -1) : `${inteiro}.`, { inteiro: true }));
    }
  };
  /**
   * O app do celular cria este arquivo enquanto tem partida aberta ou partida anotada que ainda não
   * chegou ao banco (anotação sem internet). Com ele, o resumo espera: sairia sem os gols da noite.
   */
  const arquivoDaAnotacao = process.env.ROBO_ANOTACAO_PENDENTE?.trim() || null;
  const anotacaoPendente = () => arquivoDaAnotacao !== null && existsSync(arquivoDaAnotacao);
  /** Várias mensagens curtas no grupo, exatamente como separadas (pelo ZapGate, uma no limite). */
  /** O que saiu no grupo há pouco, para a IA responder "foi tu?" com a verdade. */
  let noGrupo: { quando: number; texto: string }[] = [];
  const grupoRecente = new GrupoRecente(join(pasta, 'grupo-recente.json'));
  const mandouNoGrupo = (texto: string) => {
    noGrupo = [...noGrupo, { quando: Date.now(), texto: texto.replace(/\s+/g, ' ').slice(0, 140) }].slice(-12);
  };
  const feitosNoGrupo = () => noGrupo.filter((x) => Date.now() - x.quando < 3 * 3_600_000).map((x) => `[${new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Recife', hour: '2-digit', minute: '2-digit' }).format(x.quando)}] ${x.texto}`);
  // `pedido`: um organizador pediu e confirmou (lista, times, cobrança, aviso); sai a qualquer hora.
  const enviarPartesNoGrupo = async (partes: string[], pedido = false) => {
    const wa = await conexao!;
    if (!pedido && emSilencio(new Date())) throw new Error('passou das 23:00; a mensagem espera até as 08:00');
    await semRepetir(() => (wa.enviarCancelavel ? wa.enviarCancelavel(grupoId, partes) : wa.enviar(grupoId, partes.join('\n\n'))));
    grupoRecente.saiu(partes.join(' '), new Date());
    mandouNoGrupo(partes.join(' / '));
  };
  /** Envio com ack, só no grupo configurado; a conexão pode ter demorado: nada depois das 23:00. */
  const enviarNoGrupo = async (texto: string, pedido = false) => {
    const wa = await conexao!;
    if (!pedido && emSilencio(new Date())) throw new Error('passou das 23:00; a mensagem espera até as 08:00');
    await semRepetir(() => wa.enviar(grupoId, texto));
    grupoRecente.saiu(texto, new Date());
    mandouNoGrupo(texto);
  };

  /**
   * Resposta no privado: na própria conversa e a qualquer hora (só responde a quem escreveu). Antes de cada
   * mensagem, "digitando…" por um tempo que cresce com o tamanho (como gente), entre 0,6 e 2,5 s.
   */
  const enviarNoPrivado = (conversa: string) => async (texto: string, op?: { cancelavel?: () => boolean }) => {
    const wa = await conexao!;
    // Pelo ZapGate, ele mesmo "lê" e "digita" (e a mensagem pode ser cancelada até sair).
    if (wa.enviarCancelavel) {
      if (op?.cancelavel) return (await wa.enviarCancelavel(conversa, texto, op.cancelavel)) === 'cancelada' ? 'cancelada' : undefined;
      return wa.enviar(conversa, texto);
    }
    await wa.digitando(conversa);
    await new Promise((ok) => setTimeout(ok, Math.min(2500, 600 + texto.length * 15)));
    await wa.enviar(conversa, texto);
  };

  /** Pelo ZapGate: as partes da resposta numa entrega só (uma no limite; canceláveis até a 1ª sair). */
  const enviarPartesNoPrivado = (conversa: string) => async (partes: string[], op?: { cancelavel?: () => boolean }) => {
    const wa = await conexao!;
    return (await wa.enviarCancelavel!(conversa, partes, op?.cancelavel)) === 'cancelada' ? ('cancelada' as const) : undefined;
  };

  // A conversa privada de cada organizador: a que ele já usou com o robô ou a que o WhatsApp informa.
  const conversas = new Map<string, string>();
  const conversaDe = async (admin: string): Promise<string | null> => {
    const digitos = admin.replace(/\D/g, '');
    const comDdi = digitos.startsWith('55') ? digitos : `55${digitos}`;
    // Pelo ZapGate, o aviso vai sempre para o telefone: é ele que está em `allow_initiate`
    // (a conversa guardada pode ser um LID, que o ZapGate trataria como contato desconhecido).
    // Mas o endereço de verdade: número antigo registrado sem o 9 recebe nada no endereço com o 9
    // (o servidor aceita e a mensagem fica em "enviada" para sempre).
    if (usaZapGate()) return (await (await conexao!).conversaDoTelefone(comDdi).catch(() => null)) ?? `${comDdi}@s.whatsapp.net`;
    for (const [tel, jid] of conversas) if (ehAdmin(tel, [admin])) return jid;
    return (await conexao!).conversaDoTelefone(comDdi);
  };
  // ---- Avisos naturais: a IA reescreve o aviso fixo no jeito do grupo, sem mudar os fatos ----
  // `ROBO_AVISOS_NATURAIS=0` desliga. Sem IA, com a IA parada ou passado o teto do dia, vai o texto fixo.
  const avisosNaturais = process.env.ROBO_AVISOS_NATURAIS !== '0';
  let naturaisDoDia = contadores.ler<{ dia: string; quantos: number }>('naturais') ?? { dia: '', quantos: 0 };
  const natural = async (texto: string, para: 'grupo' | 'organizador', fixos: string[] = []): Promise<string> => {
    if (!avisosNaturais || !ia || !clienteIA) return texto;
    const hoje = dataDe(new Date());
    if (naturaisDoDia.dia !== hoje) naturaisDoDia = { dia: hoje, quantos: 0 };
    if (naturaisDoDia.quantos >= MAX_NATURAIS_POR_DIA) return texto;
    naturaisDoDia.quantos++;
    contadores.gravar('naturais', naturaisDoDia);
    const novo = await naturalizar(texto, { cliente: clienteIA, modelo: ia.modelo || 'claude-haiku-5-5', para, fixos, caderno: cadernoLigado ? linhasDoCaderno(caderno) : undefined, aoUsar: registrarUso, aoFalhar: (motivo) => log(`aviso natural: foi o texto fixo (${motivo})`) });
    return novo;
  };

  /**
   * Um texto no privado de cada organizador (menos `exceto`); falha de um não impede os outros.
   * Com `fixos` (os nomes de gente que o aviso cita), o aviso é reescrito no jeito do grupo antes
   * de sair; sem ele, vai palavra por palavra (times, listas, erros).
   */
  const avisarOrganizadores = async (textoFixo: string, exceto: string[], fixos?: string[]) => {
    conversaMensalistas?.falouOutraCoisa();
    const wa = await conexao!;
    const texto = fixos ? await natural(textoFixo, 'organizador', fixos) : textoFixo;
    if (await avisarNaOrg(emMensagensCurtas(texto), { esperar: true }).catch((err) => {
      log(`aviso ao grupo de organização não saiu: ${(err as Error).message}`);
      return true;
    })) return;
    for (const admin of admins) {
      if (exceto.some((t) => ehAdmin(t, [admin]))) continue;
      try {
        const jid = await conversaDe(admin);
        if (!jid) {
          log('aviso a um organizador não saiu: o número não tem WhatsApp');
          continue;
        }
        // O limite por hora recusou? O aviso espera a vaga e sai depois, em vez de se perder
        // (os avisos já saem em segundo plano: esperar aqui não segura a resposta de ninguém).
        await comEsperaDoLimite(() => enviarSeparado(wa, jid, texto), {
          aoEsperar: (tipo, ms) => log(`aviso a um organizador segurado pelo limite (por ${tipo}); tenta de novo em ${Math.round(ms / 1000)} s`),
        });
      } catch (err) {
        log(`aviso a um organizador não saiu: ${(err as Error).message}`);
      }
    }
  };

  /** Uma linha por pergunta à IA com os tokens gastos (para saber o consumo de verdade). */
  const registrarUso = (u: UsoDaIA) =>
    log(`IA: ${u.entrada + u.cacheLido + u.cacheGravado} tokens de entrada (${u.cacheLido} lidos do cache), ${u.saida} de saída`);
  // A IA parou de vez (sem crédito, chave recusada): o dono (1º número de ROBO_ADMINS) recebe um aviso por dia.
  const avisarIaParada = (motivo: string) => {
    log(`ATENÇÃO: a IA parou (${motivo}); os comandos seguem funcionando.`);
    const hoje = dataDe(new Date());
    if (contadores.ler('avisoDaIa') === hoje || !admins[0]) return;
    contadores.gravar('avisoDaIa', hoje);
    // `exceto` = os outros organizadores: o aviso vai só para o dono, que é quem cuida da chave.
    void avisarOrganizadores(
      `Minha parte de conversa parou: ${motivo}\n\nOs comandos ainda funcionam, dá uma olhada no crédito da chave`,
      admins.slice(1),
    ).catch(() => {});
  };

  // ---- Bateria baixa do aparelho (só no celular: o app escreve o arquivo de `ROBO_BATERIA`) ----
  const arquivoDaBateria = process.env.ROBO_BATERIA?.trim() || null;
  // O dono (1º de ROBO_ADMINS) e quem mais estiver em ROBO_BATERIA_AVISAR (quem anda com o aparelho).
  const avisadosDaBateria = [...new Set([...(admins[0] ? [admins[0].replace(/\D/g, '')] : []), ...quemAvisarDaBateria(process.env)])];
  let degrauAvisado: number | null = null;
  let falhaDaBateria = '';
  const talvezBateria = async (now: Date) => {
    if (!arquivoDaBateria || !avisadosDaBateria.length || !existsSync(arquivoDaBateria)) return;
    const leitura = lerBateria(readFileSync(arquivoDaBateria, 'utf8'), now.getTime());
    if (!leitura) return;
    const r = avisoDaBateria(leitura, degrauAvisado);
    if (!r.texto) {
      degrauAvisado = r.avisado;
      return;
    }
    // Entre 23:00 e 08:00 o ZapGate recusa mensagem que o robô começa: o aviso sai de manhã, com o nível da hora.
    if (emSilencio(now)) return;
    const avisos = contadores.ler<AvisosDaBateria>('bateria');
    // Já avisei deste degrau há pouco (antes de um reinício): não repete.
    if (jaAvisouDaBateria(avisos, r.avisado!, now.getTime())) {
      degrauAvisado = r.avisado;
      return;
    }
    const wa = await conexao!;
    conversaMensalistas?.falouOutraCoisa();
    let saiu = 0;
    let motivo = '';
    let naOrg = false;
    try {
      naOrg = await avisarNaOrg([r.texto]);
      if (naOrg) saiu = 1;
    } catch (err) {
      motivo = (err as Error).message;
    }
    for (const numero of naOrg ? [] : avisadosDaBateria) {
      try {
        const jid = await conversaDe(numero);
        if (!jid) throw new Error('o número não tem WhatsApp');
        // Palavra por palavra: reescrito, o pedido mudava ("se alguém tiver carregador me avisa").
        await semRepetir(() => wa.enviar(jid, r.texto!));
        saiu++;
      } catch (err) {
        motivo = (err as Error).message;
      }
    }
    // Se não saiu para ninguém, tenta de novo na próxima volta (uma linha só no registro por motivo).
    if (!saiu) {
      if (falhaDaBateria !== motivo) log(`bateria em ${leitura.nivel}%: o aviso não saiu (${motivo}); tenta de novo`);
      falhaDaBateria = motivo;
      return;
    }
    falhaDaBateria = '';
    degrauAvisado = r.avisado;
    contadores.gravar('bateria', { ...avisos, [String(r.avisado)]: now.getTime() });
    log(naOrg ? `bateria em ${leitura.nivel}%: aviso mandado ao grupo de organização` : `bateria em ${leitura.nivel}%: aviso mandado a ${saiu} de ${avisadosDaBateria.length}`);
  };

  // ---- Auto-revisão: avisos ao dono e o "pode mergear" ----
  const noCelular = usaPonteNoBanco();
  const caixa = noCelular ? new CaixaNoBanco(db, () => new Date()) : new CaixaDaRevisao(join(homedir(), 'Library/Logs/PeladaRobo/revisao'), () => new Date());
  if (noCelular) {
    // Nunca atrapalha o robô: uma linha que não foi para o banco só deixa a revisão com menos contexto.
    espelharNoBanco = (tipo, dados, quando) => void anotarNoDiario(db, tipo, dados, quando).catch((err) => console.error(`ponte: não anotei no banco (${(err as Error).message})`));
    log('ponte com o Mac pelo banco: conversas, registro e recados da revisão');
  }
  /** Mensagens ao dono (1º de ROBO_ADMINS), numa entrega só pelo ZapGate; lança se não saiu. */
  const avisarDono = async (partes: string[]) => {
    conversaMensalistas?.falouOutraCoisa();
    if (await avisarNaOrg(partes)) return;
    const wa = await conexao!;
    const jid = admins[0] ? await conversaDe(admins[0]) : null;
    if (!jid) throw new Error('sem conversa com o dono');
    await semRepetir(async () => {
      if (wa.enviarCancelavel) await wa.enviarCancelavel(jid, partes);
      else for (const p of partes) await wa.enviar(jid, p);
    });
    memoria.registrarRobo(admins[0], partes, new Date());
  };
  /** A abertura e o fecho de uma fala mudam um pouco a cada vez; o meio (os fatos) vai palavra por palavra. */
  const comJeito = async (partes: string[], fixosDaAbertura: string[]): Promise<string[]> => {
    if (partes.length < 3) return partes;
    const ultima = partes.length - 1;
    const abertura = await natural(partes[0], 'organizador', fixosDaAbertura.filter((f) => partes[0].includes(f)));
    const fecho = await natural(partes[ultima], 'organizador');
    return [abertura, ...partes.slice(1, ultima), fecho];
  };
  // Entre 23:00 e 08:00 o ZapGate recusa mensagem que o robô começa (anti-ban): os avisos esperam a manhã.
  let revisaoNoQuarto = -1;
  const conferirRevisao = async (now: Date) => {
    // De 15 em 15 minutos (o resultado da revisão e do merge pode esperar), para o banco poder dormir.
    if (emSilencio(now) || quartoDeHora(now) === revisaoNoQuarto) return;
    revisaoNoQuarto = quartoDeHora(now);
    const r = await caixa.novoResultado();
    if (r) {
      try {
        await avisarDono(await comJeito(avisoDaRevisao(r, now), [diaDaRevisao(r.quando, now)]));
        log(`revisão: aviso mandado ao dono (${r.status}${r.pr ? `, PR #${r.pr}` : ''})`);
      } catch (err) {
        await caixa.devolverResultado(r);
        log(`revisão: aviso não saiu (tenta na próxima volta): ${(err as Error).message}`);
      }
    }
    const mg = await caixa.resultadoDoMerge();
    if (mg) {
      log(`revisão: merge do PR #${mg.pr} ${mg.status === 'ok' ? 'ok' : `falhou (${mg.motivo})`}`);
      try {
        await avisarDono(avisoDoMerge(mg, noCelular));
      } catch (err) {
        await caixa.devolverMerge(mg);
        log(`revisão: aviso do merge não saiu (tenta na próxima volta): ${(err as Error).message}`);
      }
    }
  };
  // ---- O caderno da resenha (caderno.ts): ouvir o grupo de dia, ler à noite, contar ao dono às 21h30 ----
  // Ligado quando há IA; `ROBO_CADERNO=0` desliga. Fica na pasta do robô: as falas do dia são apagadas depois de lidas.
  const cadernoLigado = !!ia && !!clienteIA && process.env.ROBO_CADERNO?.trim() !== '0';
  const arquivoDoCaderno = join(pasta, 'caderno.json');
  const pastaDoOuvido = join(pasta, 'ouvido');
  let caderno = lerCaderno(arquivoDoCaderno);
  const guardarCaderno = (novo: typeof caderno) => {
    caderno = novo;
    try {
      gravarCaderno(arquivoDoCaderno, novo);
    } catch (err) {
      log(`caderno: não gravou (${(err as Error).message})`);
    }
  };
  // Depois de uma falha (IA fora, dono sem conversa), espera meia hora: o laço roda de minuto em minuto.
  let cadernoSoDepoisDe = 0;
  let recadoDoCadernoNoQuarto = -1;
  const talvezCaderno = async (now: Date) => {
    if (!cadernoLigado || now.getTime() < cadernoSoDepoisDe) return;
    // Linhas que o Mac deixou no banco (a importação de uma conversa antiga): confere de 15 em 15 minutos.
    if (quartoDeHora(now) !== recadoDoCadernoNoQuarto) {
      recadoDoCadernoNoQuarto = quartoDeHora(now);
      const recado = await tirarRecado(db, RECADO_DO_CADERNO).catch(() => null);
      if (recado) {
        try {
          const dados = JSON.parse(recado) as { dia?: unknown };
          const antes = caderno.pendente?.novas.length ?? 0;
          guardarCaderno(comSemente(caderno, typeof dados.dia === 'string' ? dados.dia : dataDe(now), dados));
          log(`caderno: ${(caderno.pendente?.novas.length ?? 0) - antes} linha(s) chegaram do Mac`);
        } catch (err) {
          log(`caderno: recado do Mac estragado, ignorado (${(err as Error).message})`);
        }
      }
    }
    const dia = diasParaLer(pastaDoOuvido, now, caderno.lido)[0];
    if (dia) {
      const falas = lerFalas(pastaDoOuvido, dia);
      try {
        const proposta = falas.length < MIN_FALAS ? { novas: [], tirar: [] } : await lerODia(clienteIA!, ia!.modelo || 'claude-haiku-5-5', caderno.notas, falas, dia, registrarUso);
        guardarCaderno(aposLer(caderno, dia, proposta));
        apagarDia(pastaDoOuvido, dia);
        log(`caderno: li ${falas.length} fala(s) de ${dia}: ${proposta.novas.length} linha(s) nova(s), ${proposta.tirar.length} para tirar`);
      } catch (err) {
        cadernoSoDepoisDe = now.getTime() + 30 * 60_000;
        log(`caderno: a leitura de ${dia} falhou (tento em 30 min): ${(err as Error).message}`);
        return;
      }
    }
    // O que a IA propôs só vale depois que o dono recebeu o aviso; no silêncio o aviso espera as 08:00.
    const aviso = partesDoAnuncio(caderno, dataDe(now));
    if (caderno.pendente && !aviso) guardarCaderno(aplicarPendente(caderno));
    if (!aviso || emSilencio(now)) return;
    try {
      await avisarDono(await comJeito(aviso, ['caderno']));
      guardarCaderno(aplicarPendente(caderno));
      log(`caderno: aviso mandado ao dono; ${caderno.notas.length} linha(s) valendo`);
    } catch (err) {
      cadernoSoDepoisDe = now.getTime() + 30 * 60_000;
      log(`caderno: o aviso ao dono não saiu (tento em 30 min): ${(err as Error).message}`);
    }
  };
  /** "caderno", "caderno tira 2": só o dono, no privado. */
  const talvezComandoDoCaderno = (m: MensagemRecebida): string | null => {
    if (!cadernoLigado || !m.privado || !m.remetenteTelefone || !admins[0] || !ehAdmin(m.remetenteTelefone, [admins[0]])) return null;
    const cmd = lerComandoDoCaderno(m.texto);
    if (!cmd) return null;
    const r = obedecer(caderno, cmd);
    guardarCaderno(r.caderno);
    if (cmd.tipo !== 'ver') log(`caderno: o dono mandou tirar; ficaram ${r.caderno.notas.length} linha(s)`);
    return r.resposta;
  };

  /** O outro organizador pelo nome que ele tem no site (`ROBO_APELIDOS`); nunca quem está pedindo. */
  const organizadorPeloNome = (nome: string, quemPede: string) => {
    const outros = apelidosDoEnv(process.env).filter((a) => ehAdmin(a.telefone, admins) && !ehAdmin(a.telefone, [quemPede]));
    const achado = acharJogador(nome, outros);
    return achado && 'jogador' in achado ? achado.jogador : null;
  };
  const recadoAoOrganizador = {
    achar: (nome: string, quemPede: string) => organizadorPeloNome(nome, quemPede)?.nome ?? null,
    mandar: async (nome: string, quemPede: string, partes: string[]) => {
      if (emSilencio(new Date())) throw new Error('silêncio');
      const org = organizadorPeloNome(nome, quemPede);
      const jid = org ? await conversaDe(org.telefone) : null;
      if (!org || !jid) throw new Error('sem conversa com esse organizador');
      conversaMensalistas?.falouOutraCoisa();
      const wa = await conexao!;
      await semRepetir(async () => {
        if (wa.enviarCancelavel) await wa.enviarCancelavel(jid, partes);
        else for (const p of partes) await wa.enviar(jid, p);
      });
      memoria.registrarRobo(org.telefone, partes, new Date());
    },
  };

  /** "pode mergear" do dono no privado, com revisão pendente: solta o script de merge, que sobrevive ao reinício. */
  const talvezMergear = async (m: MensagemRecebida): Promise<string | null> => {
    if (!m.privado || !m.remetenteTelefone || !admins[0] || !ehAdmin(m.remetenteTelefone, [admins[0]])) return null;
    // A decisão fica no diário das conversas, que a próxima revisão lê.
    if (lerDecisao(m.texto)) return 'Anotei, levo pra próxima revisão';
    if (!ehPodeMergear(m.texto)) return null;
    const pr = await caixa.comecarMerge();
    // Sem PR esperando, a IA respondia "vou juntar" sem juntar nada.
    if (pr === null) return 'Não tem PR da revisão esperando o "pode mergear" agora';
    if (noCelular) {
      // Longe do Mac, o robô só deixa o pedido no banco: quem junta é o Mac, que confere a cada 5 minutos.
      log(`revisão: "pode mergear" do dono; pedido de juntar o PR #${pr} deixado para o Mac`);
      return 'Beleza, vou testar e juntar. Te aviso quando terminar';
    }
    const saida = openSync(join(homedir(), 'Library/Logs/PeladaRobo/revisao.log'), 'a');
    try {
      const filho = spawn('/bin/zsh', [join(process.cwd(), 'scripts/revisao/mergear.sh'), String(pr)], { detached: true, stdio: ['ignore', saida, saida] });
      filho.on('error', (err) => log(`revisão: o script de merge não abriu: ${err.message}`));
      filho.unref();
    } finally {
      closeSync(saida);
    }
    log(`revisão: "pode mergear" do dono; juntando o PR #${pr}`);
    return 'Beleza, vou testar e juntar. Te aviso quando voltar';
  };

  // Memória curta de cada privado de organizador (falas e o que dá para desfazer), só enquanto o robô roda.
  const memoria = new ConversasPrivadas(join(pasta, 'conversas-privadas.json'));

  const tratar = async (m: MensagemRecebida, cancelar?: Cancelamento, fora: ForaDaVez = (envio) => envio()) => {
    if (m.privado && !m.org && m.remetenteTelefone && ehAdmin(m.remetenteTelefone, admins)) conversas.set(m.remetenteTelefone, m.grupoId);
    // O que de fato saiu, para o diário das conversas (a auto-revisão lê).
    const enviado: string[] = [];
    const anotar = (erro?: string) => {
      // O caderno também aprende com o que o robô responde no grupo.
      if (cadernoLigado && !m.privado && m.grupoId === grupoId && enviado.length) ouvir(pastaDoOuvido, { quando: new Date(), quem: 'Bald (o robô, respondendo)', texto: enviado.join(' / ') });
      const entrada = { quando: m.quando.toISOString(), onde: m.org ? ('organizacao' as const) : m.privado ? ('privado' as const) : ('grupo' as const), quem: m.remetenteNome, recebido: m.texto, enviado, ...(erro ? { erro } : {}) };
      registrarConversa(PASTA_DO_DIARIO, entrada);
      espelharNoBanco?.('conversa', JSON.stringify(entrada), m.quando);
    };
    // A resposta sai fora da vez: o "digitando" desta conversa não segura a decisão das outras.
    const enviarDaqui = m.privado ? enviarNoPrivado(m.grupoId) : (texto: string) => enviarNoGrupo(texto);
    const enviarPartesDaqui = m.privado ? enviarPartesNoPrivado(m.grupoId) : (partes: string[]) => enviarPartesNoGrupo(partes);
    let semResposta: string | null = null;
    const ditoNaOrg: string[] = [];
    const saiuNaOrg = (partes: string[], r: unknown) => {
      if (!m.org || r === 'cancelada') return;
      ditoNaOrg.push(...partes);
      conversaDaOrg.disse(ditoNaOrg, new Date(), m.remetenteTelefone);
    };
    const enviar = async (texto: string, op?: { cancelavel?: () => boolean }) => {
      const r = await fora<void | 'cancelada'>(() => enviarDaqui(texto, op));
      saiuNaOrg([texto], r);
      return r;
    };
    const enviarPartes = async (partes: string[], op?: { cancelavel?: () => boolean }) => {
      const r = await fora<void | 'cancelada'>(() => enviarPartesDaqui(partes, op));
      saiuNaOrg(partes, r);
      return r;
    };
    try {
      const mergeando = await talvezMergear(m);
      if (mergeando) {
        await enviar(mergeando);
        enviado.push(mergeando);
        anotar();
        return;
      }
      const doCaderno = talvezComandoDoCaderno(m);
      if (doCaderno) {
        await enviar(doCaderno);
        enviado.push(doCaderno);
        anotar();
        return;
      }
      const r = await responder(m, {
        estadoGrupoId: grupoId,
        freio,
        // No grupo de organização, quem está lá é organizador (só lá).
        admins: m.org && m.remetenteTelefone && !ehAdmin(m.remetenteTelefone, admins) ? [...admins, m.remetenteTelefone] : admins,
        calvinho: calvinhoDoEnv(process.env),
        apelidos: apelidosDoEnv(process.env),
        ia,
        ultimo: estado.ultimo,
        proposta,
        anuncio,
        // Fora da janela só lê (nunca cria a pelada da semana), como o ensaio.
        lerLista: (n) => (dentroDaJanela(n) ? estadoDaSemana(db, n) : estadoDaSemanaSemCriar(db, n)),
        propor: (n, times, incluirPendentes) => sortearTimesDaNoite(db, n, Math.random, times, incluirPendentes),
        importar: (n, texto) => importarTimesColados(db, n, texto),
        salvar: (n, p) => salvarProposta(db, n, p),
        ...(org.id ? { sigilo: true } : {}),
        esperar: (ms: number) => fora(() => new Promise<void>((ok) => setTimeout(ok, ms))),
        // No grupo de organização todos já viram a resposta.
        avisarOrganizadores: m.org ? async () => {} : avisarOrganizadores,
        ...(org.ativo() && !m.org ? { contarNaOrg: (texto: string) => void avisarNaOrg([texto], { esperar: true }).catch((err) => log(`mudança pelo privado não foi contada no grupo: ${(err as Error).message}`)) } : {}),
        // Pedido de organizador (lista, times, cobrança, aviso): passa do silêncio das 23h às 8h.
        anunciarNoGrupo: (texto: string) => enviarNoGrupo(texto, true),
        ...(usaZapGate() ? { anunciarPartesNoGrupo: (partes: string[]) => enviarPartesNoGrupo(partes, true) } : {}),
        // Lista mandada no grupo pelo privado: vira a última do grupo, como a que sai pela marcação.
        listaMandadaNoGrupo: (g) => {
          if (!podeGravarLista(new Date(), g.foto, estado)) return;
          estado = aposEnvio(estado, new Date(), g.tipo, g.foto);
          gravar(estado);
        },
        // As ações da lista seguem o caminho normal do site (depois da abertura de segunda, criam a pelada se preciso).
        mexerNaLista: async (acao, nome, n) => {
          const bloqueio = acao === 'remover' ? null : await bloqueioDaDiaria(nome, n);
          return bloqueio ? { texto: bloqueio, mudou: false, pronto: true } : mexerNaLista(db, acao, nome, n);
        },
        diarias: {
          pelada: async (data, n) => {
            const r = await historicoDiarias.pelada(data, n);
            return r ? textoDaPelada(r) : null;
          },
          dividas: async (n) => textoDasDividas(dividas(await historicoDiarias.todos(n))),
          cobrancaNoGrupo: async (data, n) => {
            const r = await historicoDiarias.pelada(data, n);
            return r ? { data: r.data, partes: partesDaCobrancaNoGrupo(r, pix) } : null;
          },
          perdoar: async (nome, data, n) => {
            const f = await historicoDiarias.perdoar(nome, data, n);
            if (f === 'nao_achei') return `Não achei ${nome} devendo diária`;
            // O lembrete do grupo lê a cobrança aberta: sem isso, ele seguia cobrando quem não deve mais.
            estado = { ...estado, cobranca: semPerdoado(estado.cobranca, f) };
            gravar(estado);
            return `Pronto, ${f.nome} não deve mais a diária de ${f.datas.map(diaMes).join(' e ')}`;
          },
          cobrado: (data, n) => historicoDiarias.marcarCobrado(data, n),
          liberar: async (nome, n) => {
            const f = await historicoDiarias.liberar(nome, n);
            return f === 'nao_achei' ? `Não achei ${nome} devendo diária` : `Beleza, ${f.nome} pode entrar na lista, mas continua devendo a diária de ${f.datas.map(diaMes).join(' e ')}`;
          },
        },
        memoria,
        editarLista: (lista) => listasVivas.trocar(grupoId, lista, new Date()),
        recadoAoOrganizador,
        ficouSem: (motivo) => void (semResposta = motivo),
        guardarSugestao: async (texto, quem, n) => gravarRecado(db, `sugestao:${n.getTime()}`, JSON.stringify({ quando: n.toISOString(), quem, texto }), n),
        grupoRecente,
        desfazer: async (mudancas, n) => {
          for (const x of mudancas) await restaurarPresenca(db, x.peladaId, x.jogadorId, x.antes, n);
        },
        mudarPelada: async (acao, n) => {
          const p = await peladaExistenteDaSemana(db, n);
          if (!p) return { erro: 'A lista dessa semana ainda não abriu, então não tem o que mudar' };
          const cancelada = p.estadoManual === 'cancelada';
          if (cancelada && acao === 'cancelar') return { erro: 'A pelada dessa semana já tava cancelada' };
          if (cancelada && acao !== 'voltar') return { erro: 'A pelada tá cancelada. Se ela voltou, é só falar *a pelada voltou*' };
          if (!cancelada && acao === 'voltar') return { erro: 'A pelada dessa semana não tava cancelada, tá tudo de pé' };
          try {
            await definirEstadoManual(db, p.id, acao === 'cancelar' ? 'cancelada' : acao === 'fechar_lista' ? 'fechada' : null);
            return { data: p.data };
          } catch (err) {
            if (!(err instanceof ErroLista)) throw err;
            return { erro: err.message };
          }
        },
        trocarNosTimes: (p, trocas, n) => trocarNaProposta(db, p, trocas, n),
        consultar: (tipo, n) => consultar(db, tipo, n),
        cadastrar: async (pessoas) => respostaCadastro(await cadastrarJogadores(db, pessoas)),
        notas: () => textoDasNotas(db),
        linkAnotar: async (quem, n) => {
          const r = await criarLinkAnotador(db, quem, n);
          return r.ok ? { url: `${urlSite}/anotar/${r.chave}`, data: r.data } : { erro: 'A lista só abre segunda, aí sai o link de anotar' };
        },
        mudarNota: (nome, nota) => mudarNota(db, nome, nota),
        renomear: (de, para, conferir) => renomearJogador(db, de, para, conferir),
        urlSite,
        // Leitura primeiro, ações depois: a ordem das ferramentas é fixa (prefixo do cache).
        perguntar: (texto, { agora, acoes, quem, ehJonas, jogador, privado, historico, contexto, grupo, citou, org: naOrg }) =>
          perguntarEmPartes(texto, { aoUsar: registrarUso, aoParar: avisarIaParada, chave: ia!.chave, modelo: ia!.modelo, cliente: clienteIA!, caderno: cadernoLigado ? linhasDoCaderno(caderno) : undefined, ferramentas: [...ferramentasDeLeitura(db, agora, { pix, diaria: () => resumoDaDiaria(estado.cobranca, agora()), timesPendentes: () => anuncio.atual !== null || (proposta.atual !== null && !propostaVencida(proposta.atual, agora())) }), ...acoes], agora, quem, ehJonas, jogador, privado, historico, contexto, ...(grupo ? { grupo } : {}), ...(citou ? { citou } : {}), ...(naOrg ? { org: true } : {}), ...(privado ? { feitos: feitosNoGrupo() } : {}) }),
        enviar: async (texto: string, op?: { cancelavel?: () => boolean }) => {
          const r = await enviar(texto, op);
          if (r !== 'cancelada') enviado.push(texto);
          return r;
        },
        // Pelo ZapGate, as partes saem numa entrega só (uma no limite), no privado e no grupo.
        ...(usaZapGate()
          ? {
              enviarPartes: async (partes: string[], op?: { cancelavel?: () => boolean }) => {
                const r = await enviarPartes(partes, op);
                if (r !== 'cancelada') enviado.push(...partes);
                return r;
              },
            }
          : {}),
        ...(cancelar ? { cancelar } : {}),
        pix: pixDosOrganizadores,
        ...(conversaMensalistas ? { mensalistas: { gestor: (t: string, n: string | null, naOrg?: boolean) => gestorPeloTelefone(t, n, naOrg), conversa: conversaMensalistas } } : {}),
        log,
      });
      if (proposta.atual !== propostaGravada || anuncio.atual !== anuncioGravado) {
        propostaGravada = proposta.atual;
        anuncioGravado = anuncio.atual;
        estado = { ...estado, proposta: paraGuardar(proposta.atual), anuncio: anuncioParaGuardar(anuncio.atual) };
        gravar(estado);
      }
      if (!r) {
        // Sem resposta também vai ao diário: é o que mais precisa de revisão.
        if (semResposta) anotar(semResposta);
        return;
      }
      anotar();
      if (!m.privado) grupoRecente.respondeu(m.id, new Date());
      log(`respondeu ${m.org ? 'no grupo de organização' : m.privado ? 'no privado' : 'a uma marcação'} (${r.texto.split('\n')[0].slice(0, 60)})`);
      if (r.ehListaCompleta && r.gravar && podeGravarLista(new Date(), r.gravar.foto, estado)) {
        estado = aposEnvio(estado, new Date(), r.gravar.tipo, r.gravar.foto);
        gravar(estado);
      }
    } catch (err) {
      anotar((err as Error).message);
      log(`erro ao responder (não tenta de novo): ${(err as Error).message}`);
    }
  };
  const pedidosDoPrivado = new PedidosDoPrivado({
    agendar: (tarefa, conversa) => void fila.naConversa(conversa, (fora) => tarefa(fora)).catch((err) => log(`mensagem no privado: ${(err as Error).message}`)),
    tratar,
  });
  // ---- Pix dos diaristas: lembrete no fim da pelada, comprovantes no grupo, aviso ao dono ----
  const pix: Pix | null = process.env.ROBO_PIX_VALOR && process.env.ROBO_PIX_CHAVE ? { valor: process.env.ROBO_PIX_VALOR, chave: process.env.ROBO_PIX_CHAVE } : null;
  const dono = (process.env.ROBO_DONO ?? '').replace(/\D/g, '');
  const telefoneDoDono = dono ? (dono.startsWith('55') ? dono : `55${dono}`) : null;
  // O endereço de verdade do dono no WhatsApp: muito número antigo está registrado sem o 9, e uma
  // mensagem para o endereço com o 9 é aceita pelo servidor mas não chega a ninguém.
  let conversaDoDono: string | null = null;
  const enderecoDoDono = async (): Promise<string | null> => {
    if (!telefoneDoDono) return null;
    conversaDoDono ??= await (await conexao!).conversaDoTelefone(telefoneDoDono);
    return conversaDoDono;
  };
  const apelidos = apelidosDoEnv(process.env);
  // Grupo extra onde comprovantes também valem (ex.: o organizador encaminha um comprovante para o
  // grupo de teste). E um telefone que recebe uma cópia de cada aviso do Pix mandado ao dono.
  const grupoDeTesteDoPix = process.env.ROBO_PIX_GRUPO_EXTRA?.trim() || null;
  const telefoneDaCopia = (process.env.ROBO_PIX_COPIA ?? '').replace(/\D/g, '');
  let conversaDaCopia: string | null = null;

  /** Imagens olhadas sem cobrança da noite aberta (só mensalidade): um teto por dia. */
  let olhadasSemCobranca = { dia: '', quantas: 0 };

  /** Quem pode pagar a mensalidade agora; vazio se o mês não está aberto (ou o banco não respondeu). */
  const mensalidadesAPagar = async (now: Date) => {
    try {
      const mes = mesDaVez(now);
      const aberto = await Mensalidades.lerMes(db, mes);
      if (!aberto) return null;
      const pessoas = aberto.itens
        .filter((i) => i.situacao !== 'cancelada')
        .map((i) => ({
          jogadorId: i.jogadorId,
          nome: i.nome,
          valorCentavos: i.valorCentavos,
          deve: i.situacao === 'aberta' || i.situacao === 'retirada',
        }));
      // Comprovante de antes da última pelada do mês anterior é de outra mensalidade.
      const [ano, m] = mes.split('-').map(Number);
      const anterior = m === 1 ? `${ano - 1}-12` : `${ano}-${String(m - 1).padStart(2, '0')}`;
      return { mes, pessoas, desde: quartasDoMes(anterior).at(-1)!, recebedor: (await Mensalidades.lerConfig(db))?.recebedor ?? null };
    } catch (err) {
      log(`mensalistas: não li o mês para conferir o comprovante (${(err as Error).message})`);
      return null;
    }
  };

  /** Foto ou PDF (no grupo, ou no privado de quem cuida) com algo a pagar em aberto: a IA confere; comprovante ganha ✅. */
  const talvezComprovante = async (m: MensagemRecebida): Promise<boolean> => {
    const now = new Date();
    const c = cobrancaAtiva(estado.cobranca, now) ? estado.cobranca : null;
    if (!m.midia || !m.id) return false;
    // A mesma foto entregue de novo: já foi olhada e guardada; não gasta IA nem conta duas vezes.
    if (estado.cobranca && comprovanteJaGuardado(estado.cobranca, m.id)) {
      log('comprovante repetido (a mesma mensagem chegou de novo): nada a marcar');
      return true;
    }
    const mens = await mensalidadesAPagar(now);
    const aPagar = mens?.pessoas ?? [];
    // No privado, quem manda é o organizador (encaminhou): vale a legenda ou o pagador do comprovante.
    const telefoneDoJogador = !m.privado && m.remetenteTelefone ? apelidos.find((a) => ehAdmin(m.remetenteTelefone!, [a.telefone]))?.nome : null;
    const nomesDeQuemMandou = m.privado ? [m.texto] : [telefoneDoJogador, m.remetenteNome];
    // Diária antiga (de pelada que já fechou) de quem mandou: o comprovante pode ser dela.
    const antigas = (await historicoDiarias.todos(now).catch(() => [])).filter((r) => r.data !== c?.data);
    const quemDeve = devedores(dividas(antigas));
    const devedorAntigo = (m.privado ? null : diaristaDaLegenda(quemDeve, m.texto)) ?? casarPessoa(quemDeve, nomesDeQuemMandou);
    if (!c && !aPagar.some((x) => x.deve) && !devedorAntigo) return false;
    if (!ia || !clienteIA) {
      log('comprovante: a IA está desligada, não dá para conferir a imagem');
      return false;
    }
    const hoje = dataDe(now);
    if (olhadasSemCobranca.dia !== hoje) olhadasSemCobranca = { dia: hoje, quantas: 0 };
    if ((c ? analisadasHoje(c, now) : 0) + olhadasSemCobranca.quantas >= MAX_ANALISES) {
      log(`comprovante: já olhei ${MAX_ANALISES} imagens hoje; esta fica sem conferir`);
      return false;
    }
    // Quem já pagou tudo pode mandar foto à vontade (resenha, print): não gasta IA.
    const pelosNomes = c ? casarDiarista(c, m.privado ? nomesDeQuemMandou : [diaristaDaLegenda(c.diaristas, m.texto)?.nome, ...nomesDeQuemMandou]) : null;
    const deveMensalidade = casarPessoa(aPagar.filter((x) => x.deve), nomesDeQuemMandou);
    if (c && pelosNomes && jaPagou(c, pelosNomes.jogadorId) && !deveMensalidade) return false;
    const wa = await conexao!;
    if (!wa.baixarMidia) return false;
    const arquivo = await wa.baixarMidia(m.midia.id);
    let leitura: Awaited<ReturnType<typeof lerComprovante>>;
    try {
      leitura = await lerComprovante(clienteIA, ia.modelo || 'claude-haiku-5-5', arquivo.bytes, m.midia.mime ?? arquivo.mime, registrarUso);
    } catch (err) {
      // Pode ser um pagamento: quem cuida confere, em vez de o comprovante sumir.
      log(`comprovante não lido (${(err as Error).message})`);
      if (!m.privado) await conversaMensalistas?.recado([`${m.remetenteNome ?? 'Alguém'} mandou uma imagem no grupo que eu não consegui ler`, 'Se for comprovante, me diz quem pagou'], now);
      return false;
    }
    // Sobre o estado de agora: a leitura demora, e outra coisa pode ter mudado a cobrança no meio.
    if (estado.cobranca && c) {
      estado = { ...estado, cobranca: contarAnalise(estado.cobranca, now) };
      gravar(estado);
    } else olhadasSemCobranca.quantas++;
    if (!leitura.ehComprovante) {
      log('imagem olhada: não é comprovante');
      return false;
    }
    const decisao = decidirComprovante({
      leitura,
      doTelefone: telefoneDoJogador,
      remetente: m.privado ? m.texto : m.remetenteNome,
      legenda: m.privado ? null : m.texto,
      doMes: aPagar,
      diaristas: c?.diaristas ?? null,
      diariaCentavos: pix ? lerValor(pix.valor) : null,
      recebedor: mens?.recebedor ?? null,
      hoje,
      desde: mens?.desde ?? hoje,
    });
    /** Além do ✅, confirma com uma frase curta (no grupo, ou a quem encaminhou). */
    const confirmarPagamento = async (quem: string, oque: 'mensalidade' | 'diária') => {
      const frases = [`Caiu, ${quem}, ${oque} confirmada`, `Recebi a ${oque} de ${quem}, valeu`, `Boa ${quem}, ${oque} tá paga`, `Fechou, ${quem}, marquei tua ${oque}`];
      const frase = frases[Math.floor(Math.random() * frases.length)];
      try {
        if (m.privado) await (await conexao!).enviar(m.grupoId, `Marquei a ${oque} de ${quem}`);
        else await (await conexao!).enviar(m.grupoId, frase);
      } catch (err) {
        log(`confirmação do pagamento não saiu: ${(err as Error).message}`);
      }
    };
    // A única reação que o robô manda (as outras saíram em 01/12). Melhor esforço: se não sair, só fica no log.
    const ok = () => {
      void (async () => (await conexao!).reagir?.(m.grupoId, m.id!, '✅'))().catch((err) => log(`reação do comprovante não saiu: ${(err as Error).message}`));
    };
    const novo = { codigo: leitura.codigo ?? null, mensagemId: m.id, pagador: leitura.pagador, valorCentavos: leitura.valor === null ? null : Math.round(leitura.valor * 100), quando: now };
    // Paga a diária antiga mais velha (ou quantas o valor cobrir), se não for da mensalidade nem da noite aberta.
    const diaria = pix ? lerValor(pix.valor) : null;
    const valorDeDiaria = !!diaria && novo.valorCentavos !== null && novo.valorCentavos > 0 && novo.valorCentavos % diaria === 0;
    const daNoite = decisao.tipo === 'diaria' && decisao.pessoa !== null;
    if (devedorAntigo && !daNoite && decisao.tipo !== 'mensalidade' && decisao.tipo !== 'ja_pago' && (valorDeDiaria || (novo.valorCentavos === null && !deveMensalidade))) {
      const datas = await historicoDiarias.pagarDividas(devedorAntigo.jogadorId, valorDeDiaria ? novo.valorCentavos! / diaria! : 1, now);
      if (datas.length) {
        ok();
        log(`comprovante de ${devedorAntigo.nome}: diária antiga paga (${datas.join(', ')})`);
        await confirmarPagamento(devedorAntigo.nome, 'diária');
        return true;
      }
    }
    if (decisao.tipo === 'ignorar') {
      log('comprovante de outra coisa: nada a marcar');
      return true;
    }
    if (decisao.tipo === 'ja_pago') {
      await Mensalidades.guardarJaPago(db, mens!.mes, novo);
      ok();
      return true;
    }
    if (decisao.tipo === 'recusado') {
      log(`comprovante de mensalidade recusado (${decisao.motivo})`);
      await conversaMensalistas?.recado([`Chegou um comprovante${leitura.pagador ? ` de ${leitura.pagador}` : ''} e não marquei: ${decisao.motivo}`, 'Se estiver certo, é só me dizer quem pagou a mensalidade'], now);
      return true;
    }
    if (decisao.tipo === 'mensalidade' || decisao.tipo === 'duvida') {
      if (await Mensalidades.comprovanteJaVisto(db, novo.codigo, novo.mensagemId)) {
        log('comprovante de mensalidade repetido: não marquei de novo');
        await conversaMensalistas?.recado([`Chegou de novo um comprovante que eu já tinha visto${leitura.pagador ? ` (${leitura.pagador})` : ''}. Não marquei nada`], now);
        return true;
      }
      if (decisao.tipo === 'mensalidade') {
        try {
          await Mensalidades.marcarPagas(db, mens!.mes, [decisao.pessoa.jogadorId], { quem: 'comprovante', descricao: `marcar ${decisao.pessoa.nome} como pago (comprovante)`, now, origem: 'comprovante', comprovante: novo });
          await Mensalidades.anotarAviso(db, mens!.mes, 'novidade', now);
          ok();
          log(`mensalidade de ${decisao.pessoa.nome} paga por comprovante`);
          await confirmarPagamento(decisao.pessoa.nome, 'mensalidade');
          return true;
        } catch (err) {
          if (!(err instanceof Mensalidades.ErroMensalidade)) throw err;
          // Pagou para voltar, mas a vaga já foi: quem cuida decide.
          log(`comprovante de ${decisao.pessoa.nome} não marcou: ${err.message}`);
          await conversaMensalistas?.recado([`${decisao.pessoa.nome} mandou o comprovante, mas não marquei: ${err.message}`], now);
          return true;
        }
      }
      await Mensalidades.guardarDuvida(db, mens!.mes, novo);
      log('comprovante sem dono certo: vou perguntar a quem cuida dos mensalistas');
      return true;
    }
    const atual = estado.cobranca;
    if (!atual) return true;
    const d = decisao.pessoa;
    ok();
    if (d && jaPagou(atual, d.jogadorId)) return true;
    const nome = d?.nome ?? m.remetenteNome?.trim() ?? 'alguém';
    estado = {
      ...estado,
      cobranca: registrarPagamento(atual, { jogadorId: d?.jogadorId ?? null, nome, quando: now.toISOString(), mensagemId: m.id, pagador: leitura.pagador, valor: leitura.valor }, now),
    };
    gravar(estado);
    log(`comprovante de ${nome}${d ? '' : ' (não sei qual diarista é)'}`);
    if (d) await confirmarPagamento(nome, 'diária');
    return true;
  };

  /**
   * O lembrete do Pix para os diaristas da lista: logo depois do resumo da noite ou, se o resumo
   * ficou esperando uma partida aberta, a partir das 22:55 de qualquer jeito. Se a noite passou sem
   * ele sair (celular sem internet), sai na manhã seguinte, depois do resumo.
   */
  let textoDoLembreteDaVez: { chave: string; texto: string } | null = null;
  const talvezLembrete = async (now: Date) => {
    const vez = pix ? fimDePeladaDaVez(now, estado.lembreteEnviado, estado.desde) : null;
    if (!pix || !vez) return;
    const hoje = vez.data;
    // Depois do resumo. Sem resumo: à noite, a partir das 22:55; de manhã, 20 minutos depois das 8h.
    const semEsperar = vez.ontem ? new Date(vez.ate.getTime() - 220 * 60_000) : paraDeEsperar(hoje);
    if (estado.resumoEnviado !== hoje && now < semEsperar) return;
    const marcar = (cobranca?: ReturnType<typeof novaCobranca>) => {
      estado = { ...estado, lembreteEnviado: hoje, ...(cobranca ? { cobranca } : {}) };
      gravar(estado);
    };
    const peladaId = await idDaPeladaDaData(db, hoje);
    if (peladaId === null) return marcar();
    // A lista desta pelada (depois das 22:30, "a da semana" já é a da quarta seguinte).
    const lista = await estadoDaPelada(db, peladaId, now);
    if (lista.cancelada) return marcar();
    // Quem perdeu a vaga de mensalista por não pagar e jogou já pode estar na cobrança desta noite.
    const antes = estado.cobranca?.data === hoje ? estado.cobranca : null;
    const daLista = lista.principal.filter((i) => marcaDe(i) === 'D').map((i) => ({ jogadorId: i.jogadorId, nome: i.nome }));
    const diaristas = comMaisDiaristas(antes, hoje, daLista)!.diaristas;
    if (!diaristas.length) {
      log('lembrete do Pix: nenhum diarista na lista de hoje');
      return marcar();
    }
    // A cobrança vale antes do aviso sair: se o grupo recusar a mensagem, o privado ("quem pagou?",
    // comprovantes) e o lembrete diário já conhecem os diaristas desta noite.
    const cobranca = comMaisDiaristas(antes ?? novaCobranca(hoje, []), hoje, diaristas)!;
    if (estado.cobranca?.data !== hoje || estado.cobranca.diaristas.length !== cobranca.diaristas.length) {
      estado = { ...estado, cobranca };
      gravar(estado);
      log(`cobrança da diária aberta (${diaristas.length} diaristas)`);
    }
    // Um organizador já mandou a cobrança desta pelada no grupo: o lembrete não repete.
    const cobradoEm = await historicoDiarias.cobradoEm(hoje).catch(() => null);
    if (cobradoEm) {
      log(`lembrete do Pix: a cobrança de ${hoje} já saiu no grupo às ${cobradoEm.toISOString().slice(11, 16)} UTC; não repito`);
      return marcar(cobranca);
    }
    // O mesmo texto em cada tentativa: a IA reescreve uma vez só, não a cada minuto de falha.
    const chave = `${hoje}|${vez.ontem ? 1 : 0}|${diaristas.map((d) => d.jogadorId).join(',')}`;
    if (textoDoLembreteDaVez?.chave !== chave) {
      textoDoLembreteDaVez = { chave, texto: await natural(textoDoLembrete(diaristas, pix, vez.ontem), 'grupo', diaristas.map((d) => d.nome)) };
    }
    await enviarNoGrupoInteiroSeFalhar(textoDoLembreteDaVez.texto, vez.ate);
    marcar(cobranca);
    await historicoDiarias.marcarCobrado(hoje, new Date()).catch((err) => log(`cobrança no grupo não ficou marcada: ${(err as Error).message}`));
    log(`lembrete do Pix mandado (${diaristas.length} diaristas${vez.ontem ? ', da pelada de ontem' : ''})`);
  };

  /**
   * Todo dia, do dia seguinte à pelada até o fim do prazo, lembra no grupo quem ainda não pagou.
   * Para quando todos pagam ou quando um organizador manda parar, no privado.
   */
  // O robô acabou de ligar (voltou de uma queda, foi conectado de novo): os comprovantes mandados
  // enquanto ele estava fora não chegaram. Espera meia hora antes de cobrar, para um organizador
  // marcar quem já pagou.
  const ligadoEm = Date.now();
  const ESPERA_DEPOIS_DE_LIGAR_MS = 30 * 60_000;
  /** Jogou como diarista por não ter pago o mês e pagou depois: não deve mais a diária daquela noite. */
  const semQuemPagouOMes = async (now: Date) => {
    const c = estado.cobranca;
    if (!c || !quemFalta(c).length) return;
    const peladaId = await idDaPeladaDaData(db, c.data);
    if (peladaId === null) return;
    const lista = await estadoDaPelada(db, peladaId, now);
    const ids = quemFalta(c).map((d) => d.jogadorId).filter((id) => lista.principal.some((i) => i.jogadorId === id && marcaDe(i) === 'M'));
    if (!ids.length) return;
    estado = { ...estado, cobranca: semDiaristas(estado.cobranca, c.data, ids) };
    gravar(estado);
    log(`${ids.length} fora da cobrança da diária: pagou a mensalidade`);
  };

  let textoDoLembreteDiarioDaVez: { chave: string; texto: string } | null = null;
  const esperaDaRotina = new Map<string, { falhas: number; ate: number }>();
  const talvezLembreteDiario = async (now: Date) => {
    if (!pix || !horaDoLembreteDiario(estado.cobranca, now)) return;
    if (now.getTime() - ligadoEm < ESPERA_DEPOIS_DE_LIGAR_MS) return;
    await semQuemPagouOMes(now);
    const c = estado.cobranca;
    if (!horaDoLembreteDiario(c, now)) return;
    // A cobrança saiu no grupo há pouco (pedido de organizador): não repete. "Hoje" no calendário não
    // serve: a pedida às 00:11 de 10/12 calou o lembrete das 12h, e o grupo ficou o dia sem cobrança.
    const cobradoEm = await historicoDiarias.cobradoEm(c.data).catch(() => null);
    if (cobradoEm && cobradaHaPouco(cobradoEm, now)) {
      // O próximo conta a partir da cobrança do organizador.
      estado = { ...estado, cobranca: aposLembrar(c, cobradoEm) };
      gravar(estado);
      log(`lembrete do Pix: a cobrança de ${c.data} saiu no grupo há menos de 3 horas; não repito`);
      return;
    }
    // O mesmo texto em cada tentativa da vez: a IA reescreve uma vez por lembrete, não a cada falha.
    const chave = `${c.lembradoAs ?? c.lembradoEm ?? ''}|${c.data}|${quemFalta(c).map((d) => d.jogadorId).join(',')}`;
    if (textoDoLembreteDiarioDaVez?.chave !== chave) {
      textoDoLembreteDiarioDaVez = { chave, texto: await natural(textoDoLembreteDiario(c, pix), 'grupo', quemFalta(c).map((d) => d.nome)) };
    }
    await enviarNoGrupoInteiroSeFalhar(textoDoLembreteDiarioDaVez.texto);
    estado = { ...estado, cobranca: aposLembrar(estado.cobranca ?? c, now) };
    gravar(estado);
    log(`lembrete do Pix mandado (faltam ${quemFalta(c).length}); o próximo daqui a 3 horas, entre 9h e 20h`);
  };

  /** Quem pagou e quem falta, no privado do dono; de madrugada, guarda para a manhã. */
  const talvezAvisarDono = async (now: Date) => {
    if (!telefoneDoDono || !estado.cobranca || !horaDeAvisarDono(estado.cobranca, now)) return;
    await semQuemPagouOMes(now);
    const c = estado.cobranca;
    try {
      const destino = await enderecoDoDono();
      if (!destino) throw new Error('o número do dono (ROBO_DONO) não tem WhatsApp');
      conversaMensalistas?.falouOutraCoisa();
      const naOrg = await avisarNaOrg(emMensagensCurtas(textoParaODono(c)));
      if (!naOrg) await enviarSeparado(await conexao!, destino, textoParaODono(c));
      estado = { ...estado, cobranca: { ...semDonoAvisados(c), avisarDonoEm: null } };
      log('aviso do Pix mandado ao dono da pelada');
      // A cópia (para quem acompanha) não atrasa nem desfaz o aviso: falha só fica no log.
      if (telefoneDaCopia && !naOrg) {
        try {
          const wa = await conexao!;
          conversaDaCopia ??= await wa.conversaDoTelefone(telefoneDaCopia.startsWith('55') ? telefoneDaCopia : `55${telefoneDaCopia}`);
          if (conversaDaCopia) await wa.enviar(conversaDaCopia, `(cópia do aviso ao dono)\n${textoParaODono(c)}`);
        } catch (err) {
          log(`cópia do aviso do Pix não saiu: ${(err as Error).message}`);
        }
      }
    } catch (err) {
      const msg = (err as Error).message;
      const depois = /quiet_hours/.test(msg) ? proximaManha(now) : new Date(now.getTime() + 5 * 60_000);
      estado = { ...estado, cobranca: { ...c, avisarDonoEm: depois.toISOString() } };
      log(`aviso do Pix ao dono não saiu (${msg}); tenta de novo às ${depois.toISOString().slice(11, 16)} UTC`);
    }
    gravar(estado);
  };

  /** O Pix para os organizadores no privado: a situação e marcar um pagamento na mão. */
  const pixDosOrganizadores = {
    situacao: () => (cobrancaAtiva(estado.cobranca, new Date()) ? textoParaODono(estado.cobranca, { todos: true }) : null),
    /** Na cobrança aberta (o caminho de sempre, sem banco). */
    marcarNaCobranca: (nome: string, now: Date): string => {
      const c = estado.cobranca;
      if (!cobrancaAtiva(c, now)) return 'Não tem Pix pra cobrar agora';
      const d = casarDiarista(c, [nome]);
      if (!d) return `Não achei ${nome} entre os diaristas: ${c.diaristas.map((x) => x.nome).join(', ')}.`;
      if (jaPagou(c, d.jogadorId)) return `${d.nome} já tava marcado`;
      estado = { ...estado, cobranca: registrarPagamento(c, { jogadorId: d.jogadorId, nome: d.nome, quando: now.toISOString(), mensagemId: 'manual' }, now) };
      gravar(estado);
      log(`pagamento do Pix marcado na mão: ${d.nome}`);
      return `Marquei ${d.nome}`;
    },
    /** Na cobrança aberta ou, se não for dela, numa diária antiga do histórico. */
    marcar: async (nome: string, now: Date): Promise<string> => {
      const c = estado.cobranca;
      if (cobrancaAtiva(c, now) && casarDiarista(c, [nome])) return pixDosOrganizadores.marcarNaCobranca(nome, now);
      const f = await historicoDiarias.marcarPago(nome, null, now).catch(() => 'nao_achei' as const);
      if (f !== 'nao_achei') return `Marquei ${f.nome} na diária de ${f.datas.map(diaMes).join(' e ')}`;
      return pixDosOrganizadores.marcarNaCobranca(nome, now);
    },
    todosPagaram: (now: Date) => {
      const c = estado.cobranca;
      if (!cobrancaAtiva(c, now)) return 'Não tem Pix pra cobrar agora';
      const faltavam = quemFalta(c);
      if (!faltavam.length) return 'Todo mundo já tava marcado';
      estado = { ...estado, cobranca: marcarTodos(c, now) };
      gravar(estado);
      log(`Pix: um organizador disse que todos pagaram (${faltavam.length} marcado(s) na mão)`);
      return `Marquei ${juntarNomes(faltavam.map((d) => d.nome))}, e não lembro mais dessa pelada`;
    },
    pararLembretes: (now: Date) => {
      const c = estado.cobranca;
      if (!cobrancaAtiva(c, now)) return 'Não tem Pix pra cobrar agora';
      if (c.semLembrete) return 'Já tinha parado de lembrar dessa pelada';
      estado = { ...estado, cobranca: semLembretes(c) };
      gravar(estado);
      log('Pix: um organizador mandou parar os lembretes diários');
      return 'Parei de lembrar dessa pelada, mas comprovante no grupo ainda vale';
    },
  };

  // ---- Mensalistas: quem cuida (ROBO_MENSALISTAS; sem ele, o 1º organizador e o dono da pelada) ----
  const numerosDeQuemCuida = ((process.env.ROBO_MENSALISTAS ?? '').split(',').map((n) => n.trim()).filter(Boolean).length
    ? process.env.ROBO_MENSALISTAS!.split(',')
    : [admins[0] ?? '', process.env.ROBO_DONO ?? '']
  )
    .map((n) => n.trim())
    .filter(Boolean)
    // Quem cuida é sempre organizador (o privado só atende organizador), sem repetir a mesma pessoa.
    .filter((n, i, l) => ehAdmin(n, admins) && l.findIndex((o) => ehAdmin(n, [o])) === i);
  const gestorPeloTelefone = (telefone: string, nome: string | null, naOrg = false): Gestor | null => {
    // Com o grupo de organização a pergunta é uma só: no grupo, qualquer organizador responde; no privado, quem cuida.
    if (naOrg) return { indice: 0, nome: nome?.trim() || 'organizador', local: ORG };
    if (org.ativo()) return numerosDeQuemCuida.some((n) => ehAdmin(telefone, [n])) ? { indice: 0, nome: nome?.trim() || 'organizador', local: `privado:${telefone.slice(-8)}` } : null;
    const indice = numerosDeQuemCuida.findIndex((n) => ehAdmin(telefone, [n]));
    return indice < 0 ? null : { indice, nome: nome?.trim() || `organizador ${indice + 1}` };
  };
  conversaMensalistas = numerosDeQuemCuida.length
    ? new Mensalistas({
        db,
        get gestores() {
          return org.ativo() ? 1 : numerosDeQuemCuida.length;
        },
        get dono() {
          return org.ativo() ? 0 : Math.max(0, numerosDeQuemCuida.findIndex((n) => ehAdmin(n, [process.env.ROBO_DONO ?? ''])));
        },
        org: () => (org.ativo() ? ORG : null),
        pixChave: pix?.chave ?? null,
        enviarGrupo: (partes: string[]) => enviarPartesNoGrupo(partes),
        enviarGestor: async (i, partes, op) => {
          if (emSilencio(new Date())) throw new Error('silêncio');
          if (await avisarNaOrg(partes, op)) return;
          const wa = await conexao!;
          const jid = await conversaDe(numerosDeQuemCuida[i] ?? numerosDeQuemCuida[0]);
          if (!jid) throw new Error('o número não tem WhatsApp');
          const enviar = () =>
            semRepetir(async () => {
              if (wa.enviarCancelavel) await wa.enviarCancelavel(jid, partes);
              else for (const p of partes) await wa.enviar(jid, p);
            });
          const anota = () => memoria.registrarRobo(numerosDeQuemCuida[i], partes, new Date());
          // Só o aviso em segundo plano espera o limite: na fila, a espera seguraria todas as respostas.
          if (!op?.esperar) {
            await enviar();
            return anota();
          }
          await comEsperaDoLimite(enviar, { aoEsperar: (tipo, ms) => log(`mensalistas: recado segurado pelo limite (por ${tipo}); tenta de novo em ${Math.round(ms / 1000)} s`) });
          anota();
        },
        cobrarDiaria: (data, pessoas) => {
          const nova = comMaisDiaristas(estado.cobranca, data, pessoas);
          if (!nova) return false;
          estado = { ...estado, cobranca: nova };
          gravar(estado);
          return true;
        },
        naoCobrarDiaria: (data, ids) => {
          estado = { ...estado, cobranca: semDiaristas(estado.cobranca, data, ids) };
          gravar(estado);
        },
        diariaDe: (nome) => {
          const c = estado.cobranca;
          if (!cobrancaAtiva(c, new Date())) return null;
          const a = acharJogador(nome, c.diaristas);
          return a && 'jogador' in a ? { nome: a.jogador.nome, situacao: jaPagou(c, a.jogador.jogadorId) ? 'paga' : 'falta' } : null;
        },
        marcarDiaria: (nome, n) => pixDosOrganizadores.marcarNaCobranca(nome, n),
        log,
      })
    : null;
  // Quem segura a conversa logo depois de conectar é a calma.
  let mensalistasNoQuarto = -1;
  const talvezMensalistas = async (now: Date) => {
    // De 15 em 15 minutos, alinhado no relógio (o banco dorme entre uma e outra).
    if (!conversaMensalistas || quartoDeHora(now) === mensalistasNoQuarto) return;
    mensalistasNoQuarto = quartoDeHora(now);
    await rotinaDosMensalistas(now, { db, m: conversaMensalistas, log, novidades: NOVIDADES, listaJaSaiu: estado.aberturaEnviada === proximaQuarta(now) || estado.ultimo?.foto.dataQuarta === proximaQuarta(now) });
  };

  const apelidosQueChamam = apelidosDoRobo(process.env);
  /** Guarda a fala do grupo e se era com o robô (marcou, chamou pelo apelido ou respondeu a ele). */
  const ouviuNoGrupo = (m: MensagemRecebida) => {
    if (m.privado || m.grupoId !== grupoId || m.midia) return;
    const comEle = m.mencionaORobo || chamouPeloApelido(m.texto, apelidosQueChamam) !== null || (m.respondeAoRobo && citacaoPedeResposta(m.texto, m.citou));
    grupoRecente.ouviu({ id: m.id, quem: apelidosDoEnv(process.env).find((a) => m.remetenteTelefone && ehAdmin(m.remetenteTelefone, [a.telefone]))?.nome ?? m.remetenteNome, texto: m.texto, quando: m.quando, comEle }, new Date());
  };
  /** Quem é quem, pelo número: com apelido (`ROBO_APELIDOS`), o nome do site vale no lugar do nome do WhatsApp. */
  const comNome = (m: MensagemRecebida): MensagemRecebida => {
    const nome = m.remetenteTelefone ? apelidos.find((a) => ehAdmin(m.remetenteTelefone!, [a.telefone]))?.nome : undefined;
    return nome ? { ...m, remetenteNome: nome } : m;
  };
  const aoReceber = (crua: MensagemRecebida) => {
    const recebida = comNome(crua);
    const m = recebida;
    ouviuNoGrupo(m);
    // O ouvido do caderno: tudo o que o grupo escreve, com ou sem marcação. O robô só guarda; não responde por isso.
    if (cadernoLigado && !m.privado && m.grupoId === grupoId && m.texto.trim()) ouvir(pastaDoOuvido, { quando: m.quando, quem: m.remetenteNome, texto: m.texto });
    // Acabou de conectar: ninguém responde no mesmo segundo. Guarda e trata quando a calma passar.
    if (comCalma() && (!conectou || soltando || calma.falta(new Date()) > 0)) {
      seguradas.guardar(recebida);
      // Sem esta linha, uma mensagem que esperou a calma e venceu sumia sem rastro (10/12, 00:03).
      log(`mensagem ${m.privado ? 'no privado' : 'no grupo'} segurada pela calma de depois de conectar; sai em ${Math.max(0, Math.round(calma.falta(new Date()) / 1000))} s`);
      agendarSoltura();
      return;
    }
    atender(recebida);
  };
  // As seguradas pela calma: no disco, na ordem, e com um respiro entre as do grupo.
  const seguradas = new Seguradas(join(pasta, 'seguradas.json'));
  let conectou = false;
  let soltando = false;
  let soltura: NodeJS.Timeout | null = null;
  const agendarSoltura = () => {
    if (soltura || soltando || !conectou || !seguradas.tem) return;
    soltura = setTimeout(() => {
      soltura = null;
      void soltar().catch((err) => log(`mensagens seguradas: ${(err as Error).message}`));
    }, calma.falta(new Date()) + 2_000);
  };
  const soltar = async () => {
    if (calma.falta(new Date()) > 0) return agendarSoltura();
    soltando = true;
    try {
      const descartou = (velhas: MensagemRecebida[]) => log(`${velhas.length} mensagem(ns) segurada(s) passaram de 20 min e ficaram sem resposta`);
      for (let vez = seguradas.proximas(new Date(), descartou); vez.length; vez = seguradas.proximas(new Date(), descartou)) {
        for (const m of vez) atender(m);
        // Até a fila terminar esta, e mais um respiro.
        await fila.vazia();
        if (seguradas.tem) await new Promise((ok) => setTimeout(ok, 15_000 + Math.round(Math.random() * 15_000)));
      }
    } finally {
      soltando = false;
    }
    agendarSoltura();
  };
  let ordemNaOrg: Promise<void> = Promise.resolve();
  let nomesDoSite = { quando: 0, nomes: [] as string[] };
  const ditosDaOrg = new Set<string>();
  const logDaOrg = (linha: string) => {
    if (ditosDaOrg.has(linha)) return;
    ditosDaOrg.add(linha);
    log(`grupo de organização: ${linha}`);
  };
  /** Uma mensagem do grupo de organização: de quem está lá (com telefone), e só se for com o robô. */
  const atenderNaOrg = async (recebida: MensagemRecebida) => {
    if (!recebida.remetenteTelefone) return logDaOrg('mensagem de quem o WhatsApp não mostrou o telefone: ignorada');
    if (!ehAdmin(recebida.remetenteTelefone, admins)) logDaOrg('alguém fora de ROBO_ADMINS falou: vale como organizador só neste grupo');
    if (Date.now() - nomesDoSite.quando > 10 * 60_000) nomesDoSite = { quando: Date.now(), nomes: (await listarJogadores(db, { incluirInativos: false }).catch(() => [])).map((j) => j.nome) };
    const m: MensagemRecebida = { ...recebida, privado: true, org: true };
    const aberta = conversaDaOrg.aberta(m.quando);
    const pedido = m.texto.trim() || m.mencionaORobo ? (pedidoNaOrg(m, { apelidos: apelidosQueChamam, pergunta: aberta, nomes: nomesDoSite.nomes }) ?? (conversaDaOrg.continua(m) ? m.texto : null)) : null;
    const comPedido = pedido === null ? null : { ...m, texto: pedido, midia: undefined };
    // Comprovante: como o encaminhado no privado, sem legenda ou com o nome de quem pagou.
    if (m.midia && legendaEhNome(m.texto)) {
      void emFila(() => talvezComprovante(m))
        .then((era) => {
          if (!era && comPedido?.texto.trim()) pedidosDoPrivado.receber(comPedido);
        })
        .catch((err) => log(`comprovante: ${(err as Error).message}`));
      return;
    }
    if (comPedido) pedidosDoPrivado.receber(comPedido);
    else {
      // Com uma pergunta no ar, o que não pareceu resposta vai ao diário: pode ter sido.
      if (aberta && m.texto.trim()) {
        log('grupo de organização: mensagem com pergunta no ar não pareceu resposta');
        const entrada = { quando: m.quando.toISOString(), onde: 'organizacao' as const, quem: m.remetenteNome, recebido: m.texto, enviado: [], erro: 'com pergunta no ar, não pareceu resposta' };
        registrarConversa(PASTA_DO_DIARIO, entrada);
        espelharNoBanco?.('conversa', JSON.stringify(entrada), m.quando);
      }
      conversaDaOrg.ouviu(m.texto);
    }
  };
  const atender = (recebida: MensagemRecebida) => {
    let m = recebida;
    if (!m.privado && org.id && m.grupoId === org.id) {
      // Uma depois da outra, para a ordem da conversa não mudar.
      ordemNaOrg = ordemNaOrg.then(() => atenderNaOrg(m)).catch((err) => log(`grupo de organização: ${(err as Error).message}`));
      return;
    }
    // Chamado pelo apelido no grupo da pelada ("Bald, me confirma"): vale como marcação. Foto fica de fora: pode ser comprovante.
    if (!m.privado && !m.midia && !m.mencionaORobo && m.grupoId === grupoId) {
      const pedido = chamouPeloApelido(m.texto, apelidosQueChamam);
      if (pedido !== null) m = { ...m, texto: pedido, mencionaORobo: true };
    }
    // Foto ou PDF no grupo (marcando o robô ou não): pode ser comprovante de Pix.
    const grupoDoPix = m.grupoId === grupoId || (grupoDeTesteDoPix !== null && m.grupoId === grupoDeTesteDoPix);
    if (olharComoComprovante(m, grupoDoPix)) {
      void emFila(async () => {
        // Comprovante mandado como resposta ao lembrete ou marcando o robô também vale; não sendo, a legenda é conversa com o robô.
        const era = await talvezComprovante(m);
        if (!era && legendaViraConversa(m)) await tratar({ ...m, midia: undefined });
      }).catch((err) => log(`comprovante: ${(err as Error).message}`));
      return;
    }
    // Comprovante que quem cuida dos mensalistas encaminhou no privado: sem legenda ou com o nome de quem pagou.
    if (m.midia && m.privado && m.remetenteTelefone && gestorPeloTelefone(m.remetenteTelefone, m.remetenteNome) && legendaEhNome(m.texto)) {
      void emFila(() => talvezComprovante(m))
        // Não era comprovante: a legenda é um pedido como outro qualquer.
        .then((era) => {
          if (!era && m.texto.trim()) pedidosDoPrivado.receber({ ...m, midia: undefined });
        })
        .catch((err) => log(`comprovante: ${(err as Error).message}`));
      return;
    }
    // Mídia sem texto (no privado ou com marcação): nada para responder.
    if (m.midia && !m.texto.trim()) return;
    // No privado não precisa marcar (o `responder` atende só os organizadores); mensagens seguidas
    // da mesma pessoa viram um pedido só. No grupo, só marcação (ou resposta ao robô), cada uma
    // sozinha; a de outro grupo vai ao `responder` só para deixar a linha "marcação ignorada" no log.
    if (m.privado) pedidosDoPrivado.receber(m);
    else if (m.mencionaORobo || m.respondeAoRobo) void fila.naConversa(m.grupoId, (fora) => tratar(m, undefined, fora)).catch((err) => log(`mensagem no grupo: ${(err as Error).message}`));
  };

  // Fica conectado a semana toda para responder (a Baileys reconecta sozinha nas quedas).
  // Reiniciou há pouco (o Android fechou o app, atualização): a calma de antes continua, não recomeça.
  const arquivoDaCalma = join(pasta, 'calma.json');
  try {
    calma.voltou(JSON.parse(readFileSync(arquivoDaCalma, 'utf8')), new Date());
  } catch {
    // Primeira vez, ou arquivo ruim: vale a calma inteira.
  }
  conexao = conectarWhatsApp(false, 2 * 60_000, aoReceber, ouviuNoGrupo);
  const wa = await conexao;
  conectou = true;
  await org.procurar((nome) => wa.gruposChamados(nome), grupoId);
  agendarSoltura();
  const sair = async () => {
    manterAcordado(false);
    await wa.fechar().catch(() => {});
    process.exit(0);
  };
  process.on('SIGTERM', sair);
  process.on('SIGINT', sair);
  log(`Robô ligado. Vai mandar em: ${nomeDoGrupo(estado)}. Estado em ${arquivoEstado}.`);
  log(`Respostas: ${ia ? `IA ligada (${ia.modelo})` : 'IA desligada'}; ${admins.length} admin(s) para sortear.`);

  /** Alguém entrou, saiu ou pagou: as listas mandadas há pouco mudam no lugar, sem mensagem nova. */
  const atualizarListas = async (now: Date) => {
    if (emSilencio(now)) return;
    for (const viva of listasVivas.abertas(now)) {
      const presenca = viva.tipo.startsWith('presenca:');
      const lista = presenca ? await estadoDaSemanaSemCriar(db, now) : null;
      const texto = lista ? textoWhatsApp(lista, lista.data) : await listaDosMensalistas(db, mesDaVez(now), now);
      // Virou a semana ou o mês: a lista antiga fica como estava.
      if (listaNoTexto(texto)?.tipo !== viva.tipo || listaNoTexto(texto)?.lista === viva.texto) continue;
      if (!(await listasVivas.trocar(viva.conversa, texto, now))) continue;
      // O grupo já viu esta: a rodada da meia hora não a manda de novo.
      if (lista && viva.conversa === grupoId && estado.ultimo) {
        estado = { ...estado, ultimo: { ...estado.ultimo, foto: fotografar(lista) } };
        gravar(estado);
      }
    }
  };

  /**
   * O resumo do fim da pelada (22:35–22:40): destaques da noite e depois as tabelas gerais, uma
   * mensagem cada. Espera a partida em andamento terminar (até as 22:55) e a anotação feita no app
   * chegar ao banco (até o fim da janela). Conta como mandado assim que a primeira mensagem sai:
   * repetir o resumo seria pior que uma tabela faltando. Se a noite passou sem ele sair, sai na
   * manhã seguinte (8h ao meio-dia), como "ontem".
   */
  let esperandoPartida = false;
  let esperandoAnotacao = false;
  const talvezResumo = async (now: Date) => {
    const vez = fimDePeladaDaVez(now, estado.resumoEnviado, estado.desde);
    if (!vez) return;
    const hoje = vez.data;
    if (anotacaoPendente()) {
      if (!esperandoAnotacao) log('resumo: esperando a anotação feita no app chegar ao banco');
      esperandoAnotacao = true;
      return;
    }
    esperandoAnotacao = false;
    const marcar = () => {
      estado = { ...estado, resumoEnviado: hoje };
      gravar(estado);
    };
    const peladaId = await idDaPeladaDaData(db, hoje);
    if (peladaId === null) return marcar();
    // Partida aberta: espera terminar, mas só até 22:55 (alguém pode ter esquecido de encerrar).
    if (!vez.ontem && now < paraDeEsperar(hoje) && (await partidaEmAndamento(db, peladaId)) !== null) {
      if (!esperandoPartida) log('resumo da noite: esperando a partida em andamento terminar');
      esperandoPartida = true;
      return;
    }
    esperandoPartida = false;
    const { hoje: daNoite, geral } = await rankingsDaNoite(db, hoje);
    const textos = textosDoResumo(daNoite, geral, vez.ontem);
    if (!textos.length) {
      log('resumo da noite: nenhuma partida com gol ou vitória hoje; não manda');
      return marcar();
    }
    for (const [i, texto] of textos.entries()) {
      try {
        await enviarNoFimDaPelada(texto, vez.ate);
      } catch (err) {
        log(`resumo da noite: a mensagem ${i + 1} de ${textos.length} não saiu (${(err as Error).message})`);
        if (i === 0) return; // nada saiu: tenta de novo no próximo minuto (até o fim da janela)
        continue;
      }
      if (i === 0) marcar();
    }
    log(`resumo ${vez.ontem ? 'da pelada de ontem' : 'da noite'} mandado (${textos.length} mensagens)`);
  };

  let estavaDentro: boolean | null = null;
  let diaDaLimpeza = '';
  for (;;) {
    const now = new Date();
    const calmaDeAgora = calma.guardar(now);
    if (calmaDeAgora) {
      try {
        writeFileSync(arquivoDaCalma, JSON.stringify(calmaDeAgora));
      } catch (err) {
        log(`calma: não gravou (${(err as Error).message})`);
      }
    }
    const quieto = comCalma() && calma.falta(now) > 0;
    /** Uma rotina que pode mandar mensagem: espera a calma e, se for um aviso, a vez dele. */
    const rotina = async (nome: string, fazer: () => Promise<void>, temHora = false) => {
      if (quieto || (comCalma() && !temHora && !calma.podeAvisar(new Date()))) return;
      const espera = esperaDaRotina.get(nome);
      if (espera && Date.now() < espera.ate) return;
      const antes = mensagensEnviadas;
      await emFila(fazer).then(
        () => esperaDaRotina.delete(nome),
        (err) => {
          // Depois de uma falha, espera mais a cada vez (não tenta e chama a IA de minuto em minuto).
          const falhas = (espera?.falhas ?? 0) + 1;
          const minutos = esperaDepoisDeFalhar(falhas, temHora);
          esperaDaRotina.set(nome, { falhas, ate: Date.now() + minutos * 60_000 });
          log(`${nome}: ${(err as Error).message}${falhas > 1 ? ` (falha ${falhas}; tento de novo em ${minutos} min)` : ''}`);
        },
      );
      if (mensagensEnviadas !== antes) calma.avisou(new Date());
    };
    await org.procurar((nome) => wa.gruposChamados(nome), grupoId, now);
    await rotina('revisão', () => conferirRevisao(now));
    // Diário das conversas: uma limpeza por dia (na partida e na virada), fica só a última semana.
    if (diaDaLimpeza !== dataDe(now)) {
      diaDaLimpeza = dataDe(now);
      const apagados = limparDiario(PASTA_DO_DIARIO, now);
      if (espelharNoBanco) void limparDiarioDoBanco(db, now).catch(() => {});
      if (apagados.length) log(`diário: apagados ${apagados.length} dia(s) com mais de 7 dias`);
    }
    // O fim da pelada tem hora certa: só espera a calma, não a vez entre avisos.
    if (!quieto) await emFila(() => atualizarListas(now)).catch((err) => log(`listas: ${(err as Error).message}`));
    await rotina('resumo da noite falhou', () => talvezResumo(now), true);
    await rotina('lembrete do Pix falhou', () => talvezLembrete(now), true);
    await rotina('mensalistas', () => talvezMensalistas(now));
    await rotina('lembrete diário do Pix falhou', () => talvezLembreteDiario(now));
    await rotina('aviso do Pix falhou', () => talvezAvisarDono(now));
    await rotina('aviso de bateria falhou', () => talvezBateria(now));
    await rotina('caderno falhou', () => talvezCaderno(now));
    const dentro = dentroDaJanela(now);
    if (!dentro) {
      manterAcordado(false);
      // Uma linha só ao sair da janela (não uma por minuto a semana toda).
      if (estavaDentro !== false) log(`fora da janela (só responde marcações); próxima começa ${hora(proximaJanela(now))}`);
    } else {
      if (estavaDentro !== true) log(process.platform === 'darwin' ? 'janela aberta: o Mac fica acordado até quarta 20:30.' : 'janela aberta até quarta 20:30.');
      manterAcordado(true);
      await rotina('lista da semana', async () => {
        // Bom dia de segunda, antes da primeira lista (só se ROBO_BOM_DIA_HORARIO estiver configurado).
        const quarta = proximaQuarta(now);
        const podeMandar = async () => !conversaMensalistas || conversaMensalistas.listaLiberada(now);
        // O bom dia promete a lista: segurada, ele também não sai.
        if (horaDeMandarBomDia(now, quarta, estado.bomDiaEnviado) && (await podeMandar())) {
          try {
            await enviarPartesNoGrupo(textoDoBomDia(quarta).split('\n\n'));
            estado = { ...estado, bomDiaEnviado: quarta };
            gravar(estado);
            log('bom dia de segunda mandado');
          } catch (err) {
            log(`bom dia de segunda não saiu (tenta de novo no próximo minuto): ${(err as Error).message}`);
          }
        }
        estado = await umaVolta(now, estado, {
          lerLista: (n) => estadoDaSemana(db, n),
          enviar: (texto: string) => enviarNoGrupo(texto),
          editarLista: (lista) => listasVivas.trocar(grupoId, lista, new Date()),
          podeMandar,
          gravar: (e) => gravarEstado(arquivoEstado, e),
          log,
        });
      });
    }
    estavaDentro = dentro;
    // Sempre 60 s, também fora da janela (só confere o relógio): um timer longo atrasaria a
    // abertura depois do Mac dormir, porque o tempo dormindo não conta para o setTimeout.
    await new Promise((r) => setTimeout(r, VOLTA_MS));
  }
}

const modo = process.argv.includes('--ensaio') ? ensaio : process.argv.includes('configurar') ? configurar : laco;
modo().then(
  () => {
    if (modo !== laco) process.exit(0);
  },
  (err) => {
    const e = err as NodeJS.ErrnoException;
    if (['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'ENETUNREACH', 'EHOSTUNREACH'].includes(e?.code ?? '')) {
      parar(`${hora(new Date())} Sem internet (ou o servidor não respondeu): ${e.code}. O robô para e liga de novo sozinho.`);
    }
    parar(`Erro inesperado: ${e?.stack ?? err}`);
  },
);
