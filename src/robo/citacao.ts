// Responder (citar) a uma mensagem do robô no grupo é falar com ele, sem precisar marcar. Menos quando
// é só reação ("kkk", "valeu", emoji). Citando a lista ou o Pix, todo mundo comenta: aí só vale pergunta
// ou pedido. Sem saber o que foi citado (mensagem de antes de ele reiniciar), também.
import { levenshtein, normalizarNome } from '@/domain/nome';
import { pedeAPropriaPresenca } from './chamado';
import { interpretar } from './comandos';

/** Os textos que o robô mandou há pouco, pelo id no WhatsApp. Só na memória. */
export class Ditas {
  private porId = new Map<string, string>();
  constructor(private readonly max = 500) {}

  guardar(ids: (string | undefined)[], textos: string[]): void {
    const validos = ids.filter((i): i is string => !!i);
    validos.forEach((id, i) => {
      // Uma mensagem por parte; se o número não bate, o texto inteiro vale para todas.
      this.porId.set(id, validos.length === textos.length ? textos[i] : textos.join('\n\n'));
    });
    while (this.porId.size > this.max) this.porId.delete(this.porId.keys().next().value!);
  }

  texto(id: string | undefined): string | undefined {
    return id ? this.porId.get(id) : undefined;
  }
}

const limpo = (t: string) => normalizarNome(t).replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();

const VAZIAS = new Set(
  'valeu vlw obrigado obrigada brigado brigada ok okay blz beleza show boa top massa tmj legal certo fechou fechado oxe eita vei mano joia perfeito amem isso sim nao s n ss nn bald baldinho robo entendi entendido bom dia tarde noite muito demais e tbm tambem po boy sei'.split(' '),
);
const RISADA = /^(?:k+|(?:ha|he|hi|rs|hua|ua)+h?|rs+)$/u;

/** Só reação: emoji, risada, "valeu", "ok". */
export function ehSoReacao(texto: string): boolean {
  if (texto.includes('?')) return !limpo(texto);
  return limpo(texto).split(' ').every((p) => !p || VAZIAS.has(p) || RISADA.test(p));
}

/** O robô perguntou se a pessoa vai (quem falta confirmar). */
const PERGUNTOU_SE_VAI = /v(?:ai|ão) quarta\?|dizer se v(?:ai|ão)(?:\n|$)|v(?:ai|ão) ou não v(?:ai|ão)|não perder a vaga|ainda não vi /iu;
/** "sim", "vou", "não vou" a essa pergunta. */
export function respondeSeVai(texto: string, citou: string | undefined): boolean {
  return !!citou && PERGUNTOU_SE_VAI.test(citou.split('\n')[0]) && /^(?:(?:eu )?(?:nao )?vou|sim|nao|s|n|ss|nn|to dentro|to fora|confirmado|pode confirmar)$/u.test(limpo(texto));
}

const VERBOS_DE_PEDIDO = 'manda|mandar|mostra|mostrar|explica|explicar|diz|dizer|confirma|confirmar|bota|botar|coloca|colocar|poe|tira|tirar|retira|retirar|retire|adiciona|adicionar|remove|remover|sorteia|sortear|avisa|avisar|lembra|lembrar|troca|trocar|atualiza|atualizar|corrige|corrigir|mande|mostre|explique|confirme|bote|coloque|ponha|tire|adicione|remova|sorteie|avise|lembre|troque|atualize|corrija'.split('|');
const PEDIDO = new RegExp(`^(?:pode )?(?:me )?(?:${VERBOS_DE_PEDIDO.join('|')}) `, 'u');
/** "confirma o Caio", "me manda a lista" (mas não "me tira do sério"). Recebe o texto já limpo. */
function comecaComPedido(t: string): boolean {
  return PEDIDO.test(t) && !/^me (?:tira|bota|tire|bote) do /u.test(t);
}
/** Uma letra a mais, a menos ou trocada no verbo do começo ("confirms", "confirmaa") vira o verbo certo. */
function semErroNoVerbo(t: string): string {
  const [primeira, ...resto] = t.split(' ');
  if (primeira.length < 6 || !resto.length) return t;
  const certo = VERBOS_DE_PEDIDO.find((v) => v.length >= 6 && levenshtein(primeira, v) === 1);
  return certo ? [certo, ...resto].join(' ') : t;
}

/** Pergunta ou pedido claro: comando, "?", "vou", "me confirma", "manda…". */
export function ehPerguntaOuPedido(texto: string): boolean {
  // "Essa semana tô out", "nessa quarta não vou": o quando no começo não muda o pedido.
  const t = limpo(texto).replace(/^(?:essa|nessa|esta|nesta) (?:semana|quarta)(?: feira)? /u, '');
  if (!t) return false;
  if (texto.includes('?') || pedeAPropriaPresenca(texto)) return true;
  if (/^(?:nao|eu nao)(?: |$)/u.test(t)) return /^(?:eu )?nao vou(?: (?:na|pra|essa|quarta|poder|conseguir|jogar|hoje|mais|ir).*)?$/u.test(t);
  if (/^(?:eu )?(?:vou|to dentro|tou dentro|to fora|tou fora|to out|tou out)(?: (?:na|pra|essa|nessa|semana|quarta|jogar|hoje|sim|ir).*)?$/u.test(t)) return true;
  if (/^(?:quem|quando|onde|qual|quais|quantos?|quantas?|que horas|como|cade|por que|porque|pq) /u.test(t)) return true;
  if (/ serio$/u.test(t)) return false;
  // O pedido pode vir depois de um aviso ("Beto não vai, remove ele"): cada pedaço entre vírgula ou ponto conta.
  const pedacos = texto.split(/[,.;!\n]+/u).map(limpo).filter(Boolean);
  if (pedacos.some((p) => comecaComPedido(p) || comecaComPedido(semErroNoVerbo(p)))) return true;
  const tipo = interpretar(texto).tipo;
  return tipo !== 'pergunta' && tipo !== 'recusa' && tipo !== 'sim';
}

const LISTA_OU_PIX = /^\s*1\. /mu;
const PIX = /\bpix\b|comprovante|foi diária|mensalidade/iu;

const RESPOSTA_CURTA = /^(?:isso|sim|s|ss|nao|n|nn|pode|exato|exatamente|esse|essa|certo|correto|claro|positivo)(?: (?:mesmo|sim|ai|pode|isso|deixa|vei|mano|po|boy|cara|bald|baldinho|por favor|pfv|esse|essa|ele|ela))*$/u;

/** "Isso", "sim", "pode", "não" citando uma pergunta do robô ("Tirar o Beto de novo?"): é a resposta, não reação. */
export function respondePerguntaDoRobo(texto: string, citou: string | undefined): boolean {
  if (!citou || !citou.includes('?') || LISTA_OU_PIX.test(citou) || PIX.test(citou)) return false;
  return RESPOSTA_CURTA.test(limpo(texto));
}

/** Quem citou o robô (sem marcar) fala com ele? */
export function citacaoPedeResposta(texto: string, citou: string | undefined): boolean {
  if (respondeSeVai(texto, citou) || pedeAPropriaPresenca(texto) || respondePerguntaDoRobo(texto, citou)) return true;
  if (ehSoReacao(texto)) return false;
  if (citou === undefined || LISTA_OU_PIX.test(citou) || PIX.test(citou)) return ehPerguntaOuPedido(texto);
  return true;
}
