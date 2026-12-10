// O robô falando com o WhatsApp pelo ZapGate (em vez da Baileys): mesma interface `WhatsApp`.
//
// O ZapGate roda à parte (serviço próprio no Mac) e mantém a conexão. Ele passa cada envio pelas
// regras anti-ban (só responde a quem escreveu, grupos e organizadores liberados em
// `allow_initiate`, limites, horário de silêncio, SAIR) e entrega o que chega por webhook assinado.
// Aqui o robô só: abre um servidorzinho local para o webhook, traduz os eventos para
// `MensagemRecebida` e manda pela API.
import { createServer, type Server } from 'node:http';
import { ZapGate, ZapGateError, createWebhookHandler, type MessageReceived, type SessionStatus } from './zapgate';
import type { MensagemRecebida } from './responder';
import { ErroFatalWhatsApp, type Grupo, type WhatsApp } from './whatsapp';
import { Ditas } from './citacao';
import { comEsperaDoLimite, EnvioIncerto, ErroDeLimite, type TipoDeLimite } from './limite';

export type OpcoesMotor = {
  /** Ex.: http://127.0.0.1:8787 */
  url: string;
  /** Chave da API do ZapGate (escopos read + send). */
  chave: string;
  /** Sessão no zapgate.toml (padrão "pelada"). */
  sessao: string;
  /** Porta local do webhook (o zapgate.toml aponta `[sessions.webhook] url` para ela). */
  portaWebhook: number;
  /** Segredo do webhook (o mesmo do zapgate.toml). */
  segredoWebhook: string;
  /** Desiste se a sessão não estiver conectada neste tempo. Sem valor: espera o quanto for. */
  prazoMs?: number;
  log: (linha: string) => void;
  aoFalhar?: (erro: ErroFatalWhatsApp) => void;
  aoReceber?: (mensagem: MensagemRecebida) => void;
  /** Mensagem atrasada: só para saber que existiu; nunca se responde sozinho. */
  aoAtrasada?: (mensagem: MensagemRecebida) => void;
  /** Conectou, ao ligar: desde quando (null: não sei). */
  aoLigar?: (conectadoDesde: Date | null) => void;
  /** A conexão caiu ou voltou. */
  aoMudar?: (conectado: boolean) => void;
  /** Uma mensagem saiu. */
  aoEnviar?: () => void;
  /** O que saiu, com o id de cada mensagem (para editar depois). */
  aoSair?: (conversa: string, textos: string[], ids: string[]) => void;
};

/** Quanto um envio espera o ZapGate reconectar depois de uma queda curta. */
const ESPERA_RECONEXAO_MS = 60_000;

/** Estados em que a sessão parou de vez no ZapGate (precisa de gente). */
const PARADOS = new Set(['wrong_number', 'logged_out', 'replaced', 'banned', 'failed']);

const MSG_PARADO: Record<string, string> = {
  wrong_number: 'O ZapGate está ligado a outro número. Pareie de novo o número do robô: `zapgate pair pelada`.',
  logged_out: 'O WhatsApp desconectou o ZapGate. Pareie de novo: `zapgate pair pelada`.',
  replaced: 'Outra conexão com este número tomou o lugar do ZapGate. Veja e rode `zapgate resume pelada`.',
  banned: 'O WhatsApp baniu o número do robô.',
  failed: 'O ZapGate parou com um erro que reconectar não resolve (veja o log dele).',
};

/** "5583...@s.whatsapp.net" → "5583..."; LID e grupo → null. */
function telefone(endereco: string | undefined | null): string | null {
  const m = /^(\d+)@s\.whatsapp\.net$/.exec(endereco ?? '');
  return m ? m[1] : null;
}

const usuario = (endereco: string) => endereco.slice(0, endereco.indexOf('@'));

/** Mensagens que chegam com mais que isso de atraso (reconexão, sincronização) são ignoradas. */
export const ATRASO_MAXIMO_S = 600;

/**
 * Evento `message.received` do ZapGate → mensagem do robô (mesma forma que vinha da Baileys).
 * `eu`: os endereços do robô (telefone e LID), para tirar a marcação dele do texto.
 *
 * Devolve `null` para o que o robô não deve tratar: sem texto, ou **atrasada** (enviada há mais de
 * 10 minutos). Um comando antigo ("anotar", "sai fulano") que chega depois de uma reconexão não
 * deve mexer na lista agora — foi um disparo assim, com mensagens antigas, que baniu o número.
 */
export function lerEventoDoZapGate(m: MessageReceived, eu: string[], agoraS = Date.now() / 1000, ditas?: Ditas): MensagemRecebida | null {
  // Foto ou PDF (comprovante de Pix): entra mesmo sem legenda; o resto sem texto, não.
  const midia =
    m.media?.media_id && (m.media.kind === 'image' || m.media.kind === 'document')
      ? { id: m.media.media_id, tipo: m.media.kind === 'image' ? ('imagem' as const) : ('documento' as const), mime: m.media.mime ?? null }
      : undefined;
  if (m.text == null && !midia) return null;
  if (agoraS - m.timestamp > ATRASO_MAXIMO_S) return null;
  const doRobo = new Set(eu.map(usuario));
  const outros = new Set(m.mentions.filter((j) => !eu.includes(j)).map(usuario));
  // No texto a marcação aparece como "@<usuário>": a do robô sai; a de outra pessoa vira "@alguém".
  const textoLimpo = (m.text ?? '').replace(/@(\d+)/g, (inteiro, u: string) => (doRobo.has(u) ? ' ' : outros.has(u) ? '@alguém' : inteiro));
  const privado = !m.is_group;
  return {
    grupoId: m.chat,
    // Citou uma mensagem que o robô mandou: vale mesmo que o WhatsApp mostre o robô por outro endereço.
    respondeAoRobo: m.replies_to_me === true || ditas?.texto(m.reply_to) !== undefined,
    ...(ditas?.texto(m.reply_to) !== undefined ? { citou: ditas.texto(m.reply_to) } : {}),
    remetenteTelefone: telefone(m.sender) ?? telefone(m.sender_alt),
    remetenteNome: m.push_name?.trim() || null,
    // As quebras de linha ficam (o "importar" lê os times linha a linha); espaços repetidos viram um.
    texto: textoLimpo
      .split('\n')
      .map((l) => l.replace(/\s+/g, ' ').trim())
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim(),
    mencionaORobo: m.mentions_me,
    quando: new Date(m.timestamp * 1000),
    id: m.id,
    remetente: m.sender,
    ...(midia ? { midia } : {}),
    ...(m.reply_to && m.replies_to_me !== true && ditas?.texto(m.reply_to) === undefined ? { citaOutro: true } : {}),
    ...(privado ? { privado: true } : {}),
  };
}

const LIMITES: Record<string, TipoDeLimite> = { rate_limited: 'minuto', hourly_limit: 'hora', daily_limit: 'dia' };

/** Recusa por limite de envio → `ErroDeLimite` (o `responder` espera e tenta de novo); o resto, `null`. */
export function erroDeLimite(err: unknown): ErroDeLimite | null {
  if (!(err instanceof ZapGateError) || !LIMITES[err.code]) return null;
  return new ErroDeLimite(explicarErro(err), LIMITES[err.code], (err.retryAfter ?? 60) * 1000);
}

/** O ZapGate aceita de 2 a 5 partes, nenhuma vazia. */
export const MAX_PARTES = 5;

/**
 * As partes em envios que o ZapGate aceita: sem vazias e até 5 por envio. Passando disso, mais de um
 * envio, um depois do outro: nunca junta duas partes numa mensagem só. Uma parte sozinha vira texto simples.
 */
export function lotesParaEnvio(partes: string[]): (string | string[])[] {
  const cheias = partes.map((p) => p.trim()).filter(Boolean);
  const lotes: (string | string[])[] = [];
  for (let i = 0; i < cheias.length; i += MAX_PARTES) {
    const lote = cheias.slice(i, i + MAX_PARTES);
    lotes.push(lote.length === 1 ? lote[0] : lote);
  }
  return lotes;
}

/** Quanto o segundo envio de uma fala comprida espera o limite por minuto liberar. */
const ESPERA_ENTRE_LOTES_MS = 70_000;

/** Explica em português uma recusa do ZapGate (o que fazer, se algo). */
export function explicarErro(err: unknown): string {
  if (!(err instanceof ZapGateError)) return (err as Error).message;
  const motivo: Record<string, string> = {
    receive_only: 'o envio está desligado no ZapGate (ligue no painel: http://127.0.0.1:8787/panel/)',
    recipient_not_allowed: 'essa conversa não está liberada no ZapGate (privado só para a lista, outro robô, ou grupo que ele não lê)',
    loop_suspected: 'essa conversa responde mais rápido que uma pessoa, várias vezes seguidas (outro robô?); pausada por algumas horas',
    hourly_limit: 'limite de mensagens por hora (o aquecimento reduz os limites nas duas primeiras semanas)',
    daily_limit: 'limite de mensagens do dia',
    first_contact_limit: 'limite de conversas novas',
    not_a_reply: 'a conversa não escreveu antes e não está em allow_initiate',
    offline_message: 'a mensagem chegou atrasada; o ZapGate não deixa responder automaticamente',
    opted_out: 'a pessoa pediu para sair',
    quiet_hours: 'horário de silêncio',
    cautious_mode: 'modo cauteloso (sinais de risco): só respostas',
    not_connected: 'o ZapGate não está conectado agora',
    duplicate_content: 'o mesmo texto acabou de ir para esta conversa',
  };
  return `zapgate recusou (${err.code}): ${motivo[err.code] ?? err.message}`;
}

async function esperarConectado(wa: ZapGate, prazoMs: number | undefined, log: (l: string) => void): Promise<SessionStatus> {
  const fim = prazoMs ? Date.now() + prazoMs : Infinity;
  let avisou = false;
  for (;;) {
    const st = await wa.status().catch((e: unknown) => {
      if (!avisou) log(`zapgate ainda não responde (${(e as Error).message}); esperando...`);
      avisou = true;
      return null;
    });
    if (st?.state === 'connected') return st;
    if (st && PARADOS.has(st.state)) throw new ErroFatalWhatsApp(MSG_PARADO[st.state] ?? `ZapGate: sessão ${st.state}`);
    if (Date.now() > fim) throw new Error(`ZapGate: a sessão não conectou a tempo (estado: ${st?.state ?? 'sem resposta'})`);
    await new Promise((r) => setTimeout(r, 2000));
  }
}

const INCERTO = 'O servidor do WhatsApp não confirmou a mensagem a tempo; ela pode ter saído.';
/** O pedido foi, a confirmação não veio: a mensagem pode ter saído. (Sem conseguir falar com o ZapGate, não saiu.) */
const semResposta = (err: unknown) => err instanceof ZapGateError && (err.code === 'no_ack' || err.code === 'timeout');

/** Quantos avisos do ZapGate já tratados ficam na lembrança, para um repetido não valer duas vezes. */
const LEMBRAR_EVENTOS = 500;
/** O ZapGate espera 15 s pela confirmação: a pergunta sobre o estado não pode passar disso. */
const ESPERA_DO_ESTADO_MS = 5_000;

/** Um aviso de estado com mais que isto já pode não valer. */
const AVISO_VELHO_MS = 2 * 60_000;
/** Tempo para a confirmação do aviso sair antes de o robô parar. */
const CONFIRMAR_ANTES_MS = 200;
const avisoVelho = (at: string) => !(Date.now() - new Date(at).getTime() < AVISO_VELHO_MS);

/** Abre o webhook local e espera a sessão conectada no ZapGate. */
export async function conectarMotor(op: OpcoesMotor): Promise<WhatsApp> {
  const wa = new ZapGate({ baseUrl: op.url, apiKey: op.chave, session: op.sessao });
  let eu: string[] = [];
  let fatal: ErroFatalWhatsApp | null = null;
  // O que saiu há pouco, para saber qual mensagem a pessoa citou.
  const ditas = new Ditas();
  const falhar = (e: ErroFatalWhatsApp) => {
    if (fatal) return;
    fatal = e;
    op.aoFalhar?.(e);
  };

  const estadoAgora = (): Promise<SessionStatus | null> =>
    Promise.race([wa.status().catch(() => null), new Promise<null>((ok) => setTimeout(() => ok(null), ESPERA_DO_ESTADO_MS).unref())]);
  // O ZapGate entrega pelo menos uma vez: o mesmo aviso de novo (a confirmação se perdeu, ou demorou) não
  // pode rodar o comando duas vezes. Um que falhou não conta: ele tem de poder voltar.
  const tratados = new Map<string, Promise<void>>();
  const umaVezSo = (id: string, tratar: () => Promise<void>): Promise<void> => {
    const antes = tratados.get(id);
    if (antes) return antes;
    const agora = tratar();
    tratados.set(id, agora);
    agora.catch(() => tratados.delete(id));
    while (tratados.size > LEMBRAR_EVENTOS) tratados.delete(tratados.keys().next().value!);
    return agora;
  };

  const servidor: Server = createServer(
    createWebhookHandler({
      secret: op.segredoWebhook,
      onEvent: (evento) => umaVezSo(evento.id, async () => {
        if (evento.session !== op.sessao) return;
        switch (evento.type) {
          case 'message.received': {
            // Sem o LID do robô (início, ou o motor ainda não sabia), a marcação dele ficaria no texto.
            if (!eu.some((e) => e.endsWith('@lid'))) {
              const st = await estadoAgora();
              if (st) eu = [st.own_address, st.own_lid].filter((e): e is string => !!e);
            }
            const m = lerEventoDoZapGate(evento.data, eu, Date.now() / 1000, ditas);
            if (m) op.aoReceber?.(m);
            else if (evento.data.text != null) {
              const atrasada = lerEventoDoZapGate(evento.data, eu, evento.data.timestamp, ditas);
              if (atrasada) op.aoAtrasada?.(atrasada);
              op.log(`mensagem ${evento.data.id} ignorada: chegou atrasada (enviada há mais de 10 min)`);
            } else if (!evento.data.is_group) {
              op.log(`mensagem ${evento.data.id} no privado ignorada: sem texto (${evento.data.media?.kind ?? 'tipo sem texto'})`);
            }
            break;
          }
          case 'session.state':
            if (PARADOS.has(evento.data.state)) {
              // O ZapGate entrega em ordem e repete até confirmar: este aviso pode ser de horas atrás, de
              // antes de conectarem de novo. Vale o estado de agora; e a confirmação sai antes de parar,
              // senão o mesmo aviso volta para sempre e as mensagens ficam presas atrás dele.
              const agora = await estadoAgora();
              const parado = agora ? PARADOS.has(agora.state) : !avisoVelho(evento.at);
              if (!parado) {
                op.log(`ZapGate: aviso velho ignorado (${evento.data.state})`);
                break;
              }
              const motivo = MSG_PARADO[agora?.state ?? evento.data.state] ?? evento.data.state;
              setTimeout(() => falhar(new ErroFatalWhatsApp(motivo)), CONFIRMAR_ANTES_MS);
            } else if (evento.data.state === 'disconnected' && avisoVelho(evento.at)) {
              // A queda já passou: não conta como queda de agora.
              break;
            } else {
              op.aoMudar?.(evento.data.state === 'connected');
              op.log(`ZapGate: sessão ${evento.data.state}${evento.data.reason ? ` (${evento.data.reason})` : ''}`);
            }
            break;
          case 'session.risk':
            op.log(`ZapGate: risco ${evento.data.level} (${evento.data.signal})`);
            break;
          default:
            break;
        }
      }),
      onError: (e) => op.log(`webhook do ZapGate: ${(e as Error).message}`),
    }),
  );
  await new Promise<void>((ok, erro) => {
    servidor.once('error', erro);
    servidor.listen(op.portaWebhook, '127.0.0.1', () => ok());
  });

  try {
    const st = await esperarConectado(wa, op.prazoMs, op.log);
    eu = [st.own_address, st.own_lid].filter((e): e is string => !!e);
    const desde = st.connected_since ? new Date(st.connected_since) : null;
    op.aoLigar?.(desde && !Number.isNaN(desde.getTime()) ? desde : null);
    op.log(`ZapGate conectado (${st.own_address}); envio: ${st.sending}.`);
    if (st.sending === 'receive_only') op.log('Atenção: o envio está desligado no ZapGate. Para ligar: painel em http://127.0.0.1:8787/panel/ › Regras › Envio');
  } catch (err) {
    servidor.close();
    throw err;
  }

  const guardarSaida = (conversa: string, ids: (string | undefined)[], textos: string[]) => {
    ditas.guardar(ids, textos);
    op.aoSair?.(conversa, textos, ids.filter((i): i is string => !!i));
  };

  /** Um envio (texto simples ou até 5 partes), acompanhado até sair. */
  const enviarUm = async (conversa: string, envio: string | string[], cancelar?: () => boolean): Promise<'enviada' | 'cancelada'> => {
    if (fatal) throw fatal;
    let ref: string;
    try {
      const opcoes = { wait: 'queued' as const };
      ref = (Array.isArray(envio) ? await wa.sendParts(conversa, envio, opcoes) : await wa.sendText(conversa, envio, opcoes)).ref;
    } catch (err) {
      throw erroDeLimite(err) ?? (semResposta(err) ? new EnvioIncerto(INCERTO) : new Error(explicarErro(err)));
    }
    // Acompanha até sair; se a pessoa escrever de novo antes, cancela no ZapGate.
    const fim = Date.now() + 180_000;
    let tentouCancelar = false;
    while (Date.now() < fim) {
      if (!tentouCancelar && cancelar?.()) {
        tentouCancelar = true;
        // Cancelar falhou (rede): segue acompanhando; a mensagem pode sair normalmente.
        if (await wa.cancel(ref).catch(() => false)) return 'cancelada';
      }
      const st = await wa.message(ref).catch(() => null);
      if (st?.status === 'acked' || st?.status === 'delivered' || st?.status === 'read') {
        op.aoEnviar?.();
        guardarSaida(conversa, st.parts?.length ? st.parts : [st.id], Array.isArray(envio) ? envio : [envio]);
        return 'enviada';
      }
      if (st?.status === 'failed') throw new Error(`zapgate: a mensagem falhou (${(st as { error?: { code?: string } }).error?.code ?? '?'})`);
      await new Promise((ok) => setTimeout(ok, 300));
    }
    throw new EnvioIncerto(INCERTO);
  };

  return {
    async gruposChamados(nome: string): Promise<Grupo[]> {
      const grupos = await wa.groups(nome);
      return grupos
        .filter((g) => g.name === nome)
        .map((g) => ({ id: g.address, nome: g.name, participantes: g.participants ?? 0 }));
    },
    async enviar(conversa: string, texto: string, opcoes?: { inteiro?: boolean }): Promise<void> {
      if (fatal) throw fatal;
      // Só resolve quando o servidor do WhatsApp confirma (wait=ack é o padrão). O ZapGate lê,
      // pensa e digita antes, e quebra respostas longas em partes: pode levar mais de um minuto,
      // então espera até 3. Sem `clientRef`: repetir o mesmo texto é legítimo (duas pessoas
      // perguntando a mesma coisa); o ZapGate só recusa o mesmo texto para a mesma conversa em 2 min.
      const tentar = async () => {
        const r = await wa.sendText(conversa, texto, { timeoutS: 180, ...(opcoes?.inteiro ? { style: 'whole' as const } : {}) });
        guardarSaida(conversa, r.parts?.length ? r.parts : [r.id], [texto]);
      };
      try {
        await tentar();
        op.aoEnviar?.();
      } catch (err) {
        // Queda curta: como a Baileys fazia, espera reconectar (até 1 min) e tenta mais uma vez.
        // Só quando nada saiu (não conectado); sem confirmação, a mensagem pode ter saído.
        const limite = erroDeLimite(err);
        if (limite) throw limite;
        if (semResposta(err)) throw new EnvioIncerto(INCERTO);
        if (!(err instanceof ZapGateError && err.code === 'not_connected')) throw new Error(explicarErro(err));
        try {
          await esperarConectado(wa, ESPERA_RECONEXAO_MS, op.log);
          await tentar();
        } catch (err2) {
          if (semResposta(err2)) throw new EnvioIncerto(INCERTO);
          throw new Error(explicarErro(err2));
        }
      }
    },
    async conversaDoTelefone(tel: string): Promise<string | null> {
      const r = await wa.lookup(tel);
      return r.exists ? (r.address ?? null) : null;
    },
    // O próprio ZapGate mostra "digitando…" pelo tempo que uma pessoa levaria, antes de cada parte.
    async digitando(): Promise<void> {},
    // Um texto ou várias partes (uma mensagem cada, uma só no limite). Cancela no ZapGate se
    // `cancelar()` ficar verdadeiro antes da 1ª sair.
    async enviarCancelavel(conversa: string, texto: string | string[], cancelar?: () => boolean): Promise<'enviada' | 'cancelada'> {
      const [primeiro = '', ...resto] = Array.isArray(texto) ? lotesParaEnvio(texto) : [texto];
      const r = await enviarUm(conversa, primeiro, cancelar);
      if (r === 'cancelada') return r;
      // O começo já saiu: o resto vai até o fim, e uma falha aqui não pode fazer quem chamou repetir tudo.
      for (const lote of resto) {
        try {
          await comEsperaDoLimite(() => enviarUm(conversa, lote), { maximoMs: ESPERA_ENTRE_LOTES_MS });
        } catch (err) {
          console.error(`zapgate: o fim de uma mensagem em partes não saiu (${(err as Error).message})`);
          break;
        }
      }
      return 'enviada';
    },
    async baixarMidia(id: string): Promise<{ bytes: Buffer; mime: string }> {
      const r = await wa.downloadMedia(id);
      return { bytes: Buffer.from(await r.arrayBuffer()), mime: r.headers.get('content-type') ?? 'application/octet-stream' };
    },
    // A lista de presença e a dos mensalistas. O ZapGate conta a edição como uma mensagem nos limites.
    async editar(conversa: string, mensagemId: string, texto: string): Promise<void> {
      if (fatal) throw fatal;
      try {
        await wa.edit(conversa, mensagemId, texto, { timeoutS: 180 });
      } catch (err) {
        if (semResposta(err)) throw new EnvioIncerto(INCERTO);
        throw new Error(explicarErro(err));
      }
    },
    // Só o ✅ do comprovante usa isto. Passa pelas mesmas regras do ZapGate (tem limite próprio por hora)
    // e espera só ser aceita na fila, não o ack.
    async reagir(conversa: string, mensagemId: string, emoji: string): Promise<void> {
      if (fatal) throw fatal;
      try {
        await wa.react(conversa, mensagemId, emoji, { wait: 'queued' });
      } catch (err) {
        throw new Error(explicarErro(err));
      }
    },
    async fechar(): Promise<void> {
      await new Promise<void>((ok) => servidor.close(() => ok()));
    },
  };
}
