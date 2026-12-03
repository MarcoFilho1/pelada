// Os pedidos dos organizadores sobre mensalistas, em português comum → um pedido. Tudo puro: não
// depende da IA (ela só entra no que não couber aqui). O que não é claramente de mensalista devolve
// `null` e segue o caminho normal ("tira o Caio" é a lista da semana; "tira o Caio dos mensalistas" é aqui).
import { normalizarNome } from '@/domain/nome';
import { SEM_DATA } from '@/domain/mensalidade';
import { dataDe } from '@/domain/tempo';

export type Pedido =
  | { tipo: 'mensalistas' | 'quem_falta' | 'total' | 'lembrar' | 'parar' | 'voltar_lembretes' | 'tirar_devedores' | 'interessados' | 'quanto' | 'desfazer' | 'ajuda' | 'explica' | 'solta_lista' | 'segura_lista' | 'divulgar' }
  /** Acertar o mês; o valor e a data podem vir na mesma frase. */
  | { tipo: 'organizar'; valor?: string; ate?: string }
  /** Para depois: lembrar quem falta, mandar os mensalistas ou um aviso no grupo. */
  | { tipo: 'agendar'; oque: 'lembrar' | 'divulgar' | 'aviso'; quando: string; texto?: string }
  | { tipo: 'agenda' | 'desagendar' }
  /** Um aviso escrito, no grupo. */
  | { tipo: 'aviso'; texto: string }
  /** Parar (ou voltar) de mostrar antes de mandar no grupo. */
  | { tipo: 'previas'; mostrar: boolean }
  /** Abrir o mês; a frase pode já trazer o valor e a data ("por 44, até dia 10"). */
  | { tipo: 'abrir'; valor?: string; ate?: string }
  /** A data limite da mensalidade: 'sexta', 'dia 10', 'sem data'. */
  | { tipo: 'prazo'; ate: string }
  /** `certo`: a frase fala da mensalidade; sem isso, "Caio pagou" pode ser a diária. */
  | { tipo: 'pagou' | 'nao_pagou'; nomes: string[]; certo: boolean; mes?: number }
  /** `presenca` (só ao tirar): na pelada da semana, joga como diarista ou sai da lista também. */
  | { tipo: 'dispensa' | 'tirar' | 'botar'; nomes: string[]; presenca?: 'joga' | 'nao_joga' }
  | { tipo: 'pausar'; nomes: string[]; ate: string }
  | { tipo: 'trocar'; sai: string; entra: string; presenca?: 'joga' | 'nao_joga' }
  | { tipo: 'quer' | 'nao_quer' | 'historico' | 'recebedor'; nome: string }
  | { tipo: 'valor'; valor: string };

/** Até quantos nomes num pedido. */
export const MAX_NOMES = 16;

const ARTIGO = /^(?:o|a|os|as|do|da|dos|das|de|pro|pra|para)\s+/iu;

/** "o Caio, a Ana e João" → ['Caio', 'Ana', 'João']. */
export function lerNomes(texto: string): string[] {
  return texto
    .split(/\s*[,;]\s*|\s+e\s+/iu)
    .map((n) => {
      let s = n.trim();
      while (ARTIGO.test(s)) s = s.replace(ARTIGO, '');
      return s.replace(/[\s.!?]+$/u, '').trim();
    })
    .filter(Boolean)
    .slice(0, MAX_NOMES);
}

/** Palavras que não são o nome de ninguém: a frase não é um comando, é conversa. */
const NAO_E_NOME = new Set([
  'quem', 'todos', 'todo', 'toda', 'tudo', 'ninguem', 'alguem', 'ele', 'ela', 'eles', 'elas', 'eu', 'ja', 'voce', 'galera', 'pessoal', 'qual', 'quais', 'quanto', 'quantos', 'se', 'sera', 'que', 'nao', 'isso', 'esse', 'essa', 'mais',
]);
/** Palavras de frase ("Ana disse", "Caio nunca", "Caio machucou hoje"): com elas no meio, não é só o nome. */
const DE_FRASE = new Set([
  'nunca', 'nem', 'disse', 'falou', 'acho', 'acha', 'nao', 'que', 'talvez', 'hoje', 'ontem', 'amanha', 'so', 'somente', 'apenas', 'vai', 'ainda', 'quase', 'sempre', 'ja', 'jura', 'garante', 'garantiu', 'avisou', 'mas', 'porem', 'se', 'quando', 'tambem', 'tbm', 'mesmo', 'me', 'te', 'lhe', 'pagou', 'pagaram', 'confirmado', 'confirmou',
]);
const saoNomes = (nomes: string[]) =>
  nomes.length > 0 &&
  nomes.every((n) => {
    const ps = normalizarNome(n).split(' ');
    return n.length <= 40 && ps.length <= 4 && !/[?:"\n]/u.test(n) && !NAO_E_NOME.has(ps[0]) && !ps.some((p) => DE_FRASE.has(p));
  });

const SEMANA = ['domingo', 'segunda', 'terca', 'quarta', 'quinta', 'sexta', 'sabado'];

/** "sexta", "amanhã", "dia 10", "10/12" → 'YYYY-MM-DD' (sempre de hoje em diante); `null` se não entendeu. */
export function lerData(texto: string, now: Date): string | null {
  const t = normalizarNome(texto).replace(/^(?:a|o|ate|proxima|proximo)\s+/u, '').replace(/-feira$/u, '').trim();
  const hoje = dataDe(now);
  const base = new Date(`${hoje}T12:00:00Z`);
  const mais = (d: number) => new Date(base.getTime() + d * 86_400_000).toISOString().slice(0, 10);
  if (t === 'hoje') return hoje;
  if (t === 'amanha') return mais(1);
  const sem = SEMANA.indexOf(t);
  if (sem >= 0) return mais((sem - base.getUTCDay() + 7) % 7 || 7);
  const m = /^(?:dia\s+)?(\d{1,2})(?:\/(\d{1,2}))?$/.exec(t);
  if (!m) return null;
  const dia = Number(m[1]);
  const monta = (ano: number, mes: number) => {
    const d = new Date(Date.UTC(ano, mes - 1, dia, 12));
    return d.getUTCMonth() === mes - 1 && d.getUTCDate() === dia ? d.toISOString().slice(0, 10) : null;
  };
  const [ano, mes] = hoje.split('-').map(Number);
  let data = monta(ano, m[2] ? Number(m[2]) : mes);
  if (data && data < hoje) data = m[2] ? monta(ano + 1, Number(m[2])) : mes === 12 ? monta(ano + 1, 1) : monta(ano, mes + 1);
  return data;
}

const SIM = new Set([
  'sim', 's', 'ss', 'pode', 'pode sim', 'sim pode', 'pode ser', 'ok', 'okay', 'blz', 'beleza', 'fechado', 'fechou', 'concordo', 'concordo sim', 'isso mesmo', 'confirmo', 'confirma', 'confirmado',
  'isso', 'isso ai', 'isso msm', 'isso mermo', 'sim isso', 'exato', 'correto', 'marca', 'pode marcar', 'manda ver', 'pode mandar', 'pode fazer', 'faz', 'vai', 'dale', 'bora sim', 'sim bora', 'sim pode', 'sim por favor', 'sim pfv', 'ss pode', 'pode abrir sim', 'pode colocar', 'pode botar', 'pode tirar sim', 'claro', 'com certeza', 'uhum', 'aham', 'bora', 'de acordo', 'perfeito', 'positivo', 'ta bom', 'ta certo', 'certo', 'sim mensalidade', 'pode abrir', 'pode tirar', 'pode lembrar', 'sim pode tirar', '👍', '👍🏻', '👍🏼', '👍🏽', '👍🏾', '👍🏿', '✅',
]);
const NAO = new Set(['nao', 'n', 'nn', 'nao concordo', 'nao pode', 'nao precisa', 'deixa', 'deixa quieto', 'deixa pra la', 'cancela', 'cancelar', 'melhor nao', 'nao faz', 'nao faca', 'negativo', 'nao mensalidade', 'nao tira', '👎']);
/** "Não por enquanto": não faz agora, e o robô pode perguntar de novo. */
const DEPOIS = new Set(['agora nao', 'ainda nao', 'espera', 'espera um pouco', 'depois', 'mais tarde', 'amanha']);

const comPalavras = (s: string) => new Set(s.split(' '));
/** Como uma resposta começa quando concorda. */
const CONCORDA = comPalavras('sim exatamente perfeitamente correto positivamente afirmativo obvio logico ss s pode certo isso exato beleza blz ok okay fechado fechou manda mande envia envie claro bora perfeito confirmo confirma confirmado aham uhum dale positivo tranquilo');
/** Só para recado: de quem se fala. */
const DE_QUEM = ['pra', 'pro', 'para', 'ele', 'ela'];
/**
 * O que pode vir junto sem mudar o sentido ("sim, pode enviar", "manda aí mano"). Outra ação ("pode tirar
 * ele") não: a pergunta pode ser sobre outra coisa.
 */
const JUNTO = comPalavras('sim exatamente perfeitamente correto perfeito afirmativo obvio logico exato fechado fechou isso beleza ss pode certo certinho isso exato beleza blz ok manda mande mandar envia envie enviar faz fazer abre abrir confirma confirmar ai la agora ja assim mesmo msm mermo entao por favor pf pfv pfvr mano vei boy po irmao cara tranquilo ta bom claro que dale sem problema problemas com certeza vai bora');
const RECUSA = comPalavras('nao n nn');
const JUNTO_DA_RECUSA = comPalavras('nao n nn precisa manda mande mandar envia envie enviar faz fazer abre abrir deixa quieto isso ai la agora ainda assim mano vei boy po obrigado valeu quero pra pro ele ela o a');

/**
 * O "sim" e o "não" ditos do jeito da pessoa ("sim, pode enviar", "não manda não"). Só vale a frase inteira:
 * uma palavra de fora ("mas", "muda", um nome, um número) ou um "?" e já não é resposta clara.
 * `nomes`: os que a pergunta citou e podem aparecer ("manda pro Pepe").
 */
export function simNatural(texto: string, nomes: string[] = []): 'sim' | 'nao' | null {
  if (texto.includes('?')) return null;
  const citados = new Set(nomes.length ? [...DE_QUEM, 'o', 'a', ...nomes.flatMap((n) => normalizarNome(n).split(' '))] : []);
  const p = normalizarNome(texto).replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter(Boolean);
  // "Agora sim, pode mandar" / "pronto, manda".
  if (p.length > 2 && ['agora', 'entao', 'pronto'].includes(p[0])) p.shift();
  // Uma palavra só: as que bastam já estão na lista fechada; "manda" sozinho só responde a um recado.
  if (p.length === 1 && /^(?:exatamente|perfeitamente|afirmativo|certinho|logico|obvio)$/.test(p[0])) return 'sim';
  if (p.length === 1) return nomes.length && /^(?:manda|mande|envia|envie)$/.test(p[0]) ? 'sim' : null;
  if (!p.length || p.length > 9) return null;
  if (RECUSA.has(p[0])) return p.every((x) => JUNTO_DA_RECUSA.has(x) || citados.has(x)) ? 'nao' : null;
  return CONCORDA.has(p[0]) && p.every((x) => CONCORDA.has(x) || JUNTO.has(x) || citados.has(x)) ? 'sim' : null;
}

export type RespostaLida = { tipo: 'sim' | 'nao' | 'depois' } | { tipo: 'sim_menos' | 'sim_so'; nomes: string[] };

/** A resposta a uma pergunta do robô: sim, não, "agora não", sim com exceções ("menos o João") ou só alguns ("só o João"); `null`: não é clara. */
export function lerResposta(texto: string): RespostaLida | null {
  const t = normalizarNome(texto).replace(/[.!,]+$/gu, '').replace(/\s*,\s*/gu, ' ').trim();
  if (SIM.has(t)) return { tipo: 'sim' };
  if (NAO.has(t)) return { tipo: 'nao' };
  if (DEPOIS.has(t)) return { tipo: 'depois' };
  const natural = simNatural(texto);
  if (natural) return { tipo: natural };
  const m = /^(.+?)[,\s]+(?:mas|menos|exceto|porem)\s+(.+)$/iu.exec(texto.trim().replace(/[.!]+$/u, ''));
  if (!m || !SIM.has(normalizarNome(m[1]).replace(/,/g, ' ').trim())) return null;
  // "mas só tira o João" / "mas tira só o João" / "mas só o João": só essas pessoas.
  if (/(?:^|\s)(?:s[óo]|somente|apenas)(?:\s|$)/iu.test(m[2])) {
    const so = m[2].replace(/(?:^|\s)(?:s[óo]|somente|apenas)(?=\s|$)/giu, ' ').trim();
    // "só não tira o João" é uma exceção; qualquer outra negação junto fica sem entender.
    const negado = /^(?:n[ãa]o|deixa|sem)\s/iu.test(so);
    const nomesSo = lerNomes(so.replace(/^(?:(?:n[ãa]o|deixa|deixe|sem|tira|tirar|cobra|cobrar|lembra|lembrar)\s+)+/iu, ''));
    return saoNomes(nomesSo) ? { tipo: negado ? 'sim_menos' : 'sim_so', nomes: nomesSo } : null;
  }
  // "mas tira o João" sem "não" nem "deixa" não diz se é exceção: melhor perguntar.
  if (/^(?:tira|tirar|cobra|cobrar|lembra|lembrar)\s/iu.test(m[2])) return null;
  const resto = m[2]
    .replace(/^(?:(?:deixa|deixe|sem|n[ãa]o|tira|tirar|cobra|cobrar|lembra|lembrar|menos)\s+)+/iu, '')
    .replace(/\s+(?:quiet[oa]s?|de fora|fora|em paz|por enquanto|de lado|pra l[áa])$/iu, '');
  const nomes = lerNomes(resto);
  return saoNomes(nomes) ? { tipo: 'sim_menos', nomes } : null;
}

/** O nome na resposta a "de quem é este comprovante?": "é do João", "foi o João", "João". `nenhum`: não é mensalidade. */
export function lerDeQuem(texto: string): { nome: string } | 'nenhum' | null {
  const t = normalizarNome(texto).replace(/[.!]+$/u, '').trim();
  if (/^(?:ignora|ignore|de ninguem|ninguem|nao e (?:de )?mensalidade|nao e de mensalista|e diaria|nao)$/u.test(t)) return 'nenhum';
  const m = /^((?:é|e|foi|esse é|esse e|eh)\s+)?(?:(?:d[eoa]|o|a)\s+)?(.+?)[.!]*$/iu.exec(texto.trim());
  return m && saoNomes([m[2].trim()]) ? { nome: m[2].trim() } : null;
}

const MESES = ['janeiro', 'fevereiro', 'marco', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
/** 'novembro' → 11; `undefined` se não é mês. */
export const numeroDoMes = (t: string | undefined): number | undefined => {
  const i = MESES.indexOf(normalizarNome(t ?? ''));
  return i < 0 ? undefined : i + 1;
};
const MENS = '(?:a |o |da |de |do |na )?(?:mensalidades?|m[êe]s|mensal)(?: d[eo] (?<mes>\\p{L}+))?';

/** Pedidos que só mostram: podem vir como pergunta. */
const SO_MOSTRA = new Set<Pedido['tipo']>(['mensalistas', 'quem_falta', 'total', 'interessados', 'quanto', 'historico', 'ajuda', 'explica']);

/** A frase → pedido, ou `null` se não é claramente sobre mensalistas. Pergunta ("o Caio pagou?") nunca muda nada. */
export function interpretarMensalistas(original: string): Pedido | null {
  // Conversa antes do pedido ("na vdd o Renan não pagou", "mano, tira o Caio dos mensalistas") não é nome.
  const texto = original.replace(/^\s*(?:(?:na vdd|na verdade|ali[áa]s|vei|v[ée]i|mano|boy|olha|ent[ãa]o|ah|opa|ei|oi|per[aá]i?|pera a[íi]|rapaz|po|p[ôo]|mas|ent|tipo|bald(?:inho)?|e a[íi])[\s,.:;!-]+)+/iu, '');
  // Mensagens juntadas ("João confirmado" e depois "Caio pagou") não são um comando só.
  if (texto.trim().includes('\n')) return null;
  const p = lerPedido(texto);
  return p && texto.includes('?') && !SO_MOSTRA.has(p.tipo) ? null : p;
}

function lerPedido(texto: string): Pedido | null {
  const bruto = texto.trim().replace(/\s+/g, ' ').replace(/[\s.!?]+$/u, '');
  const n = normalizarNome(bruto);
  if (!n || n.length > 200) return null;
  const nomesDe = (s: string) => {
    const l = lerNomes(s);
    return saoNomes(l) ? l : null;
  };
  let m: RegExpExecArray | null;

  if (/^(?:pode )?(?:soltar?|solte|libera|liberar) (?:ja )?a lista(?: d[ea] quarta| da semana)?(?: agora| ja)?$/u.test(n)) return { tipo: 'solta_lista' };
  if (/^(?:pode )?(?:segurar?|segure) a lista(?: d[ea] quarta| da semana)?(?: ai| por enquanto)?$/u.test(n)) return { tipo: 'segura_lista' };
  if (!texto.includes('?') && /(?:^| )(?:organizar|organiza|acertar|acerta|fechar|montar|definir|comecar|arrumar)(?: |$)/u.test(n) && /(?:^| )mensalistas(?:[ .,;:!]|$)/u.test(n) && !/(?:^| )nao(?:[ ,.]|$)/u.test(n) && n.split(' ').length <= 40) return { tipo: 'organizar', ...valorEPrazoNaFrase(texto) };
  if (!texto.includes('?') && /(?:^| )(?:manda|mande|mandar|posta|poste|avisa|avise|divulga|divulgue)(?: |$)/u.test(n) && /(?:^| )grupo(?: |$)/u.test(n) && (/(?:^| )(?:mensalistas?|mensalidade)(?: |$)/u.test(n) || (/(?:^| )lista(?: |$)/u.test(n) && /(?:^| )(?:pagar|pagando|pagarem|paguem)(?: |$)/u.test(n) && !/(?:^| )(?:diari\p{L}*|presenca|quarta)(?: |$)/u.test(n))) && !/(?:^| )nao(?: |$)/u.test(n) && n.split(' ').length <= 25) return { tipo: 'divulgar' };
  if (/^(?:me )?explica(?:r)? (?:melhor )?(?:ai )?(?:isso )?(?:d[aeo]s? |os |as )?(?:mensalistas?|mensalidades?|comandos)(?: ai)?$/u.test(n) || /^como (?:e que )?funcionam? (?:isso )?(?:d[aeo]s? |os |as |a )?(?:mensalistas?|mensalidades?)$/u.test(n)) return { tipo: 'explica' };
  if (/^ajuda (?:com |d[aeo]s? |n[ao]s? )?(?:os |as |a )?(?:mensalistas?|mensalidades?)$/u.test(n)) return { tipo: 'ajuda' };
  if (/^(?:ver |mostra |mostrar |lista d[eo]s? |quem sao os |quais sao os )?(?:os )?mensalistas(?: do mes| desse mes| de \p{L}+)?$/u.test(n)) return { tipo: 'mensalistas' };
  if (/^quem (?:ainda )?(?:falta|nao pagou|deve|ta devendo|esta devendo)(?: pagar)? (?:a |o |da |do )?(?:mensalidade|mes|mensal)(?: d[eo] \p{L}+)?$/u.test(n)) return { tipo: 'quem_falta' };
  if (/^quem (?:ja )?pagou (?:a |o )?(?:mensalidade|mes)$/u.test(n) || n === 'quem falta pagar' || n === 'situacao da mensalidade' || n === 'mensalidade' || n === 'mensalidades') return { tipo: 'quem_falta' };
  if (/^quanto (?:ja )?(?:entrou|recebeu|deu|arrecadou|arrecadamos|recebemos)(?: (?:de |da |com a )?mensalidades?)?(?: (?:n?este|n?esse|do|no) mes)?$/u.test(n)) return { tipo: 'total' };

  const prazo = /^(?:muda|mudar|troca|bota|coloca|poe|deixa)?\s*(?:a |o )?(?:data limite|data|prazo|limite|vencimento) d[ae] mensalidade (?:pra|para|pro|e|eh|ate|no|fica)\s*(?:o |a )?(.+)$/u.exec(n);
  if (prazo) return { tipo: 'prazo', ate: prazo[1] };
  if (/^(?:tira|deixa|bota|mensalidade)?\s*(?:a )?(?:mensalidade )?(?:sem data limite|sem prazo|a data limite da mensalidade)$/u.test(n)) return { tipo: 'prazo', ate: 'sem data' };
  if (/^(?:o que|oq|quais) (?:ta|esta|tem|voce tem|tu tem|tao) (?:agendado|marcado|programado)s?$|^(?:ver )?(?:a )?agenda$|^agendados$/u.test(n)) return { tipo: 'agenda' };
  if (/^(?:cancela|cancelar|tira|apaga|desmarca|desagenda)(?:r)? (?:o |os |esse |esses |tudo que ta )?(?:lembretes?|avisos?|agendamentos?|agendados?|agendado)(?: agendados?)?(?: de .+)?$/u.test(n)) return { tipo: 'desagendar' };
  if (/^(?:pode )?(?:manda|mandar|envia|enviar) (?:direto|sem (?:me )?perguntar)(?: no grupo)?$|^nao precisa (?:mais )?(?:me )?perguntar(?: antes)?(?: de mandar)?(?: no grupo)?$/u.test(n)) return { tipo: 'previas', mostrar: false };
  if (/^(?:me )?(?:pergunta|pergunte|mostra|mostre)(?: sempre)? antes de (?:mandar|enviar)(?: no grupo)?$/u.test(n)) return { tipo: 'previas', mostrar: true };
  const lembra = /^(?:me )?(?:lembra|lembre|lembrar|cobra|cobre|cobrar|avisa|avise) (?:o pessoal|a galera|o povo|todo mundo|eles|geral|quem (?:ainda )?(?:falta|deve|nao pagou)|a turma)(?: (?:d[ae] )?(?:mensalidade|mes|pagar|de pagar))? ((?:amanha|hoje|segunda|terca|quarta|quinta|sexta|sabado|domingo|dia \d|as \d|daqui|na |no |depois de amanha).*)$/u.exec(n);
  if (lembra) return { tipo: 'agendar', oque: 'lembrar', quando: lembra[1] };
  const abre = /^(?:pode abrir|abre|abrir|abra|comeca|comecar|inicia|iniciar) a (?:cobranca da )?mensalidade(?: (?:de|do) \p{L}+)?(?:,? (?:por|a|com|valor(?: de)?) (?:r\$ ?)?(\d{1,4}(?:[.,]\d{1,2})?)(?: reais| conto)?)?(?:,? (?:e )?(sem (?:data|prazo|limite)(?: limite)?|(?:ate|pra|para) .+))?$/u.exec(n);
  if (abre) return { tipo: 'abrir', ...(abre[1] ? { valor: abre[1] } : {}), ...(abre[2] ? { ate: abre[2] } : {}) };
  if (/^(?:lembra|lembre|lembrar|cobra|cobre|cobrar) (?:quem (?:ainda )?(?:falta|nao pagou|deve)|os que faltam)(?: (?:pagar )?(?:a |o )?(?:mensalidade|mes))?(?: no grupo)?$/u.test(n)) return { tipo: 'lembrar' };
  if (/^(?:para|pare|parar) (?:de )?(?:cobrar|lembrar|com os lembretes|os lembretes) ?(?:a |da )?mensalidade$/u.test(n)) return { tipo: 'parar' };
  if (/^(?:volta|volte|voltar) a (?:cobrar|lembrar) a mensalidade$/u.test(n)) return { tipo: 'voltar_lembretes' };
  if (/^(?:tira|tire|tirar|remove|remover|remova) (?:todo mundo que |os que |quem )(?:ainda )?nao (?:pagou|pagaram)(?: (?:a |o )?(?:mensalidade|mes))?(?: d[oa]s? mensalistas?)?$/u.test(n)) return { tipo: 'tirar_devedores' };
  if (/^(?:quem (?:quer|ta querendo|pediu pra) (?:ser|virar) mensalista|interessados(?: em ser mensalistas?)?|fila de mensalistas?)$/u.test(n)) return { tipo: 'interessados' };
  if (/^quanto (?:.+ )?(?:paga|fica|custa|sai|pagaria)(?: .+)? (?:pra|para) (?:entrar|virar mensalista|ser mensalista)(?: agora| hoje)?$/u.test(n)) return { tipo: 'quanto' };
  if (/^(?:desfaz|desfaca|desfazer) (?:a |o |isso d[ao] )?(?:ultima (?:mudanca )?(?:d[ao]s? )?)?(?:mensalidade|mensalistas?)$/u.test(n)) return { tipo: 'desfazer' };

  if ((m = /^(?:a )?mensalidade (?:custa|[ée]|vale|vai ser|passa a ser|agora [ée])(?: de)? (.+)$/iu.exec(bruto)) && /\d/.test(m[1])) return { tipo: 'valor', valor: m[1].trim() };
  if ((m = /^o valor da mensalidade (?:[ée]|vai ser)(?: de)? (.+)$/iu.exec(bruto)) && /\d/.test(m[1])) return { tipo: 'valor', valor: m[1].trim() };
  if ((m = /^quem recebe (?:o pix )?(?:da mensalidade )?[ée] (?:o |a )?(.+)$/iu.exec(bruto))) return { tipo: 'recebedor', nome: m[1].trim() };
  if ((m = /^hist[óo]rico (?:d[eoa] )?(.+)$/iu.exec(bruto)) && saoNomes([m[1].trim()])) return { tipo: 'historico', nome: m[1].trim() };

  if ((m = /^(?:troca|troque|trocar) (.+?) (?:por|pelo|pela) (.+?) n?[oa]s mensalistas$/iu.exec(bruto))) {
    const [sai] = nomesDe(m[1]) ?? [];
    const [entra] = nomesDe(m[2]) ?? [];
    if (sai && entra) return { tipo: 'trocar', sai, entra };
  }
  if ((m = /^(?:tira|tire|tirar|remove|remover|remova) (.+?) (?:d[aeo]s? )(?:lista d[eo]s? )?mensalistas?$/iu.exec(bruto))) {
    const nomes = nomesDe(m[1]);
    if (nomes) return { tipo: 'tirar', nomes };
  }
  if ((m = /^(?:bota|bote|botar|p[õo]e|coloca|coloque|colocar|adiciona|adicione|adicionar|p[ôo]r) (.+?) (?:de|como|n[oa]s?|na lista de|entre os) (?:lista d[eo]s? )?mensalistas?$/iu.exec(bruto))) {
    const nomes = nomesDe(m[1]);
    if (nomes) return { tipo: 'botar', nomes };
  }
  if ((m = /^(.+?) n[ãa]o quer(?:em)? mais (?:ser|virar) mensalistas?$/iu.exec(bruto))) {
    const [nome] = nomesDe(m[1]) ?? [];
    if (nome) return { tipo: 'nao_quer', nome };
  }
  if ((m = /^(.+?) quer(?:em)? (?:ser|virar) mensalistas?$/iu.exec(bruto))) {
    const [nome] = nomesDe(m[1]) ?? [];
    if (nome) return { tipo: 'quer', nome };
  }
  if ((m = /^n[ãa]o (?:cobra|cobre|cobrar|lembra|lembre) (.+?) at[ée] (.+)$/iu.exec(bruto))) {
    const nomes = nomesDe(m[1]);
    if (nomes) return { tipo: 'pausar', nomes, ate: m[2].trim() };
  }
  if ((m = new RegExp(`^(?:dispensa|dispense|dispensar) (.+?)(?: (?:d?este|d?esse|n?este|n?esse|do|no) m[êe]s| ${MENS}(?: d?este m[êe]s)?)$`, 'iu').exec(bruto))) {
    const nomes = nomesDe(m[1]);
    if (nomes) return { tipo: 'dispensa', nomes };
  }
  if ((m = new RegExp(`^(.+?) (?:ainda )?n[ãa]o (?:pagou|pagaram)(?<certo> ${MENS})?$`, 'iu').exec(bruto))) {
    const nomes = nomesDe(m[1]);
    if (nomes) return { tipo: 'nao_pagou', nomes, certo: !!m.groups?.certo, ...(m.groups?.mes ? { mes: numeroDoMes(m.groups.mes) ?? 0 } : {}) };
  }
  if ((m = new RegExp(`^(.+?) (?:j[áa] )?(?:pagou|pagaram)(?<certo> ${MENS})?$`, 'iu').exec(bruto))) {
    const nomes = nomesDe(m[1]);
    if (nomes) return { tipo: 'pagou', nomes, certo: !!m.groups?.certo, ...(m.groups?.mes ? { mes: numeroDoMes(m.groups.mes) ?? 0 } : {}) };
  }
  return null;
}

/** No grupo, depois da marcação: "quero ser mensalista". */
/**
 * No grupo: pedido de sair (ou de tirar alguém) dos mensalistas. Nunca é a lista de presença. `nome: null`: a própria
 * pessoa. `null`: é outra coisa ("não me tira dos mensalistas", pergunta, só comentário).
 */
export function pedeParaSairDosMensalistas(texto: string): { nome: string | null; presenca: 'joga' | 'nao_joga' | null } | null {
  if (texto.includes('?')) return null;
  const t = normalizarNome(texto).replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/gu, ' ').trim();
  const lugar = '(?:(?:d[aeo]s?|na|no|pra|para) )?(?:lista )?(?:d[aeo]s? )?(?:mensalistas?|mensalidade|mensal)';
  const antes = '(?:(?:pode|entao|opa|por favor|ei|boa|mano|vei|bald|baldinho|e|eu|ja|agora|ai) )*';
  const presenca = /(?:^| )nao (?:vou|jogo|vou jogar)(?: \S+)? quarta|nem (?:jogo|vou) quarta|tambem nao (?:jogo|vou)/u.test(t) ? ('nao_joga' as const) : /mas (?:vou|jogo|quero jogar|vou jogar)|jogo (?:quarta|como diarista)|como diarista/u.test(t) ? ('joga' as const) : null;
  const eu =
    new RegExp(`^${antes}(?:me (?:tira|tire|tirar|remove|remova|remover|exclui)|(?:tira|remove) eu) ${lugar}(?: |$)`, 'u').test(t) ||
    new RegExp(`^${antes}(?:(?:quero|queria|vou|preciso|gostaria de) )?(?:sair|saio|sai) ${lugar}(?: |$)`, 'u').test(t) ||
    new RegExp(`^${antes}nao (?:quero|vou|posso|consigo)(?: mais)? (?:ser|ficar|continuar|seguir)(?: (?:de|como|sendo))? mensalista(?: |$)`, 'u').test(t) ||
    new RegExp(`^${antes}(?:cancela|cancele|cancelar) (?:a )?minha (?:mensalidade|vaga de mensalista)(?: |$)`, 'u').test(t);
  if (eu) return { nome: null, presenca };
  const outro = new RegExp(`^${antes}(?:tira|tire|tirar|remove|remova|remover) (?:[oa] )?(\\p{L}+(?: \\p{L}+){0,2}?) (?:d[aeo]s? )(?:lista )?(?:d[aeo]s? )?(?:mensalistas?|mensalidade|mensal)(?: |$)`, 'u').exec(t);
  return outro && !['nao', 'me', 'todo', 'todos', 'quem', 'alguem', 'isso'].includes(outro[1].split(' ')[0]) ? { nome: outro[1], presenca } : null;
}

export function querSerMensalista(texto: string): boolean {
  const t = normalizarNome(texto).replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/gu, ' ').trim();
  if (/^(?:eu )?(?:quero|queria|gostaria de|posso|vou) (?:ser|virar|entrar (?:de|como)) mensalista(?: tambem| tbm)?(?: (?:esse|este|do|no|de|desse|deste) (?:mes|janeiro|fevereiro|marco|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro))?$/u.test(t)) return true;
  return /^(?:pode |por favor )?(?:me (?:bota|bote|coloca|coloque|poe|ponha|adiciona|adicione|inclui|add)|(?:bota|coloca|adiciona) eu|(?:quero|vou) entrar) (?:de |como |nos? |na (?:lista )?(?:d[eo]s? )?|na )?mensalistas?(?: tambem| tbm)?(?: (?:esse|este|do|no|de|desse|deste) (?:mes|janeiro|fevereiro|marco|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro))?$/u.test(t);
}

/** Todos os comandos, em mensagens curtas, para quem cuida dos mensalistas. */
export const AJUDA_MENSALISTAS = [
  'Pode falar comigo do seu jeito, mas essas frases sempre funcionam',
  'Pra ver como tá: *mensalistas*, *quem falta pagar o mês*, *quanto entrou este mês* ou *histórico do Caio*',
  'Quando alguém paga: *Caio pagou a mensalidade*, ou *Caio e João pagaram a mensalidade*',
  'Se marcou errado, *Caio não pagou*. E *dispensa o Caio este mês* quando ele não precisa pagar',
  'Pra cobrar: *abre a mensalidade de dezembro*, *lembra quem falta*, *não cobra o Caio até sexta* e *para de cobrar a mensalidade*',
  'Pra mexer na lista: *bota o Caio de mensalista*, *tira o Caio dos mensalistas*, *troca o Caio pelo João nos mensalistas* e *tira quem não pagou*',
  'Sobre vaga: *o João quer ser mensalista*, *quem quer ser mensalista* e *quanto o João paga pra entrar*',
  'O valor muda com *a mensalidade custa 44*, e *desfaz a mensalidade* volta a última mudança',
  'Nas mudanças mais sérias eu mostro o que vou fazer e espero o seu *sim*',
  'Esqueceu? Manda *ajuda mensalistas*',
];

/** O jeito simples de explicar, um exemplo de cada; a lista inteira é a AJUDA_MENSALISTAS. */
export const COMO_FUNCIONA = [
  'Bora, é bem simples, pode falar comigo normal',
  'Pra saber quem pagou e quem não pagou, manda *quem falta pagar o mês*',
  'Quando alguém te pagar, manda *Caio pagou a mensalidade* que eu marco',
  'Pra eu cobrar o pessoal no grupo, manda *lembra quem falta*',
  'Pra pôr ou tirar gente, *bota o Caio de mensalista* ou *tira o Caio dos mensalistas*',
  'Se fizer algo errado, *desfaz a mensalidade* volta como tava',
  'Antes de mexer em coisa séria eu te pergunto, e só faço com o teu *sim*',
  'E no grupo é só começar com Bald ou Baldinho que eu respondo, nem precisa marcar',
  'Quer ver tudo que dá pra fazer? Manda *ajuda mensalistas*',
];

/** Quem não entendeu a explicação ganha um exemplo, não a mesma lista. */
export const UM_EXEMPLO = [
  'Deixa eu te dar um exemplo',
  'Digamos que o Caio te pagou: tu me manda *Caio pagou a mensalidade* e eu marco',
  'Se bater a dúvida de quem falta, manda *quem falta pagar o mês* e eu te digo os nomes',
  'Quer que eu cobre essa galera? Manda *lembra quem falta* e eu aviso no grupo',
  'Qual parte ficou confusa?',
];

const QUER = new Set(['manda', 'mande', 'mandar', 'envia', 'enviar', 'mostra', 'mostrar', 'quero', 'queria', 'pode', 'bora', 'sim', 'ss', 'claro', 'opa', 'show', 'demoro', 'demorou', 'blz', 'beleza', 'explica', 'diz', 'vai']);
const ENFEITE = new Set(['me', 'ai', 'mano', 'vei', 'veio', 'boy', 'po', 'pow', 'os', 'comandos', 'comando', 'tudo', 'todos', 'por', 'favor', 'pf', 'pfv', 'ver', 'eu', 'isso', 'bald', 'baldinho', 'logo', 'entao', 'ta', 'la', 'ne', 'uai', 'oxe', 'irmao', 'cara', 'amigo']);

/** "me manda ai mano", "quero ver", "bora": quer os comandos que o robô acabou de oferecer. Outra palavra no meio: é outro pedido. */
export function querOsComandos(texto: string): boolean {
  if (/(?:^| )(?:manda|mande|mandar|quero|envia|mostra)(?: |$)[\s\S]*(?:^| )comandos(?: |$)/u.test(normalizarNome(texto)) && !/(?:^| )nao(?: |$)/u.test(normalizarNome(texto))) return true;
  if (texto.includes('?')) return false;
  const ps = normalizarNome(texto).replace(/[^\p{L}\s]/gu, ' ').split(/\s+/).filter((p) => p && !/^(?:k{2,}|(?:ha|rs){2,})$/u.test(p));
  return ps.some((p) => QUER.has(p)) && ps.every((p) => QUER.has(p) || ENFEITE.has(p));
}

/** "acrescenta que…", "fala também que…": mais uma frase no que vai ao grupo. */
export function lerAcrescimo(texto: string): string | null {
  const m = /^\s*(?:e\s+)?(?:(?:acrescenta|adiciona|completa|p[õo]e|bota|coloca)(?:\s+(?:tamb[ée]m|tbm|a[íi]|junto|mais))?|(?:fala|diz|avisa|pede)\s+(?:tamb[ée]m|tbm))(?:\s+que)?\s*[:,]?\s+([\s\S]{4,300})$/iu.exec(texto);
  if (!m) return null;
  const t = m[1].trim().replace(/[.]$/u, '');
  return t.charAt(0).toUpperCase() + t.slice(1);
}

/** "mostra como vai ficar", "manda o texto". */
/** "mostra a lista", "mostra quem falta": é a lista mesmo, não a prévia do que vai ao grupo. */
const QUER_A_LISTA = /(?:^| )(?:lista|mensalistas|quem (?:falta|pagou|ja pagou|deve)|presenca|confirmados)(?: |$)/u;
export const querVer = (texto: string): boolean => !QUER_A_LISTA.test(normalizarNome(texto).replace(/[?!.,]+/gu, ' ')) && /(?:^| )(?:mostra|como (?:vai ficar|fica|vai sair)|ver (?:o texto|antes|como)|qual (?:o )?texto|manda o texto)(?: |$)/u.test(normalizarNome(texto).replace(/[?!.]+$/u, ''));

/** "não quero mexer agora", "depois vejo isso", "outra hora". */
export function agoraNao(texto: string): boolean {
  const t = normalizarNome(texto);
  return t.split(/\s+/).length <= 8 && !/\d/u.test(t) && /(?:^| )(?:nao quero|agora nao|depois (?:eu |a gente )?(?:vejo|ve|vemos|falo|falamos)|outra hora|mais tarde|deixa (?:pra la|quieto|pra depois)|amanha (?:eu )?vejo|(?:quando |ao )?(?:eu )?chegar (?:em casa|do trabalho|la) (?:eu )?(?:vejo|olho|resolvo|falo))(?: |$|[.!])/u.test(t);
}

/** Um valor dito solto ("é 44 msm", "bota 50", "n, deixa 44"); `null`: não é só um valor. */
export function valorSolto(texto: string): string | null {
  const t = normalizarNome(texto).replace(/[.!]+$/u, '').replace(/,(?!\d)/gu, ' ').replace(/\s+/gu, ' ').trim();
  const m = /^(?:(?:n|nao|e|eh|sao|fica|deixa|vai ser|bota|coloca|poe|custa|pode ser|uns|por|no|de|entao|melhor|mantem) )*(?:r\$ ?)?(\d{1,4}(?:[.,]\d{1,2})?)(?: (?:reais|real|conto|contos|pila|por mes|cada|mesmo|msm|mermo|entao|ta|ok|pra cada))*$/u.exec(t);
  return m ? m[1] : null;
}

/** A data limite que a pessoa disse: 'sexta', 'até dia 10', 'sem data'. `null`: não entendi. */
export function lerPrazo(texto: string, now: Date): string | null {
  const t = normalizarNome(texto).replace(/[.!]+$/u, '').trim();
  if (/(?:^| )(?:sem (?:data|limite|prazo)|nao (?:tem|precisa(?: de)?|coloca|bota|poe) (?:data|limite|prazo)|quando (?:puder|der)|livre)(?: |$)/u.test(t) || /^(?:sem|nenhuma|nao precisa)$/u.test(t)) return SEM_DATA;
  // "pode ser até sexta", "bota pro dia 10", "no dia 5 msm": o pedaço que é uma data.
  const limpo = t.replace(/^(?:(?:pode ser|bota|coloca|poe|deixa|marca|ate|acho que|entao|vamos|a data|data|e|limite|no|na|o|a|pro|pra|para|com)\s+)+/u, '').replace(/\s+(?:msm|mesmo|ta bom|pfv?|por favor|ok|blz|entao)$/u, '').trim();
  return lerData(limpo, now) ?? dataNoMeio(t, now);
}

/** A data dita no meio da frase ("o pagamento é até quarta dia 02/12"); duas diferentes, ou uma pergunta, não valem. */
function dataNoMeio(t: string, now: Date): string | null {
  if (t.includes('?') || /(?:^| )nao(?: |$)/u.test(t) || t.split(/\s+/).length > 20) return null;
  const achar = (re: RegExp) => [...new Set([...t.matchAll(re)].map((x) => lerData(x[1], now)))];
  // O dia escrito vale mais que o nome dele: "quarta dia 02/12" é 02/12.
  for (const re of [/(?:^|[^\d/])(\d{1,2}\/\d{1,2})(?![\d/])/gu, /(?:^| )(dia \d{1,2})(?![\d/])/gu, /(?:^| )(domingo|segunda|terca|quarta|quinta|sexta|sabado|hoje|amanha)(?=[ ,.-]|$)/gu]) {
    const datas = achar(re);
    if (datas.length) return datas.length === 1 ? datas[0] : null;
  }
  return null;
}

/** O valor e a data ditos no meio de um pedido: "o valor é 44 e vai até quarta". */
export function valorEPrazoNaFrase(texto: string): { valor?: string; ate?: string } {
  const t = normalizarNome(texto).replace(/\s+/gu, ' ');
  const valor = /(?:valor|mensalidade|custa|custando|por|r\$)(?: (?:e|eh|de|da|do|dos|mensalistas|fica|vai|ser|dezembro|janeiro|r\$))* ?(?:r\$ ?)?(\d{2,3}(?:[.,]\d{1,2})?)(?![\d/]| de \p{L})/u.exec(t)?.[1] ?? /(?:^|[ $])(\d{2,3}(?:[.,]\d{1,2})?) (?:reais|conto|contos|pila)(?= |$|[.,!])/u.exec(t)?.[1];
  const ate = /(?:^| )(?:ate|vence(?: n[oa]| em)?|limite(?: e| eh)?)(?: (?:o|a|no|na))? ((?:proxim[ao] )?(?:domingo|segunda|terca|quarta|quinta|sexta|sabado|amanha|hoje|dia \d{1,2}|\d{1,2}\/\d{1,2}))(?= |$|[.,!])/u.exec(t)?.[1] ?? (/(?:^| )sem (?:data|limite|prazo)/u.test(t) ? 'sem data' : undefined);
  return { ...(valor ? { valor } : {}), ...(ate ? { ate } : {}) };
}

/** A resposta a "solto a lista agora ou espero?". `null`: não diz qual das duas. */
export function lerRespostaDaLista(texto: string): 'solta' | 'segura' | null {
  const t = normalizarNome(texto).replace(/[^\p{L}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
  // "me manda a lista" é o pedido de ver a lista aqui.
  if (!t || t.split(' ').length > 10 || /^(?:me |nos )?(?:manda|mostra|ve|ver) (?:ai )?(?:a )?lista/u.test(t)) return null;
  const segura = /(^| )(?:espera|espere|esperar|segura|segure|segurar|depois|mais tarde|ainda nao|agora nao|nao solta|nao manda|nao mande|para|pare|nao|deixa)( |$)/u.test(t);
  const solta = /(^| )(?:solta|solte|soltar|libera|manda|mande|mandar|continua|continue|agora|pode)( |$)/u.test(t);
  if (segura && solta) return /^(?:nao|agora nao|ainda nao|pode (?:segurar|esperar|deixar)|por agora)|(^| )nao (?:solta|manda|mande)|segura|espera/u.test(t) ? 'segura' : null;
  return segura ? 'segura' : solta ? 'solta' : null;
}

/** "não tô entendendo nada, me explica melhor". */
export function naoEntendeu(texto: string): boolean {
  const t = normalizarNome(texto);
  return /(^| )nao (?:to |tou |estou )?entend/u.test(t) || /(^| )explica/u.test(t) || /(^| )como assim( |$|\?)/u.test(t) || /confuso/u.test(t);
}

/** Legenda de um comprovante encaminhado: nenhuma, ou só o nome de quem pagou. */
export function legendaEhNome(texto: string): boolean {
  const t = texto.trim();
  if (!t) return true;
  return interpretarMensalistas(t) === null && lerResposta(t) === null && t.split(/\s+/).length <= 4 && typeof lerDeQuem(t) === 'object' && lerDeQuem(t) !== null;
}
