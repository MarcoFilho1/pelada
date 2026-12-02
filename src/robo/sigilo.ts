// O que se combina entre os organizadores não aparece no grupo da pelada: sorteios refeitos, propostas, votos, notas.
// A IA do grupo nem recebe isso (a memória é outra); aqui fica a resposta a quem pergunta, sem confirmar nem negar.
import { normalizarNome } from '@/domain/nome';

const ORGANIZADORES = '(?:org|organizacao|organizador(?:es)?|adms?|admins?|administrador(?:es)?|administracao)';
const MEXERAM = '(?:refez|refiz\\w*|repeti\\w*|manipul\\w*|roub\\w*|armad\\w*|arranj\\w*|compr(?:ad|ou)\\w*|marmelada|descart\\w*|ajeit\\w*|escondid\\w*)';
const COMBINAM = '(?:combin|decid|falaram|falam|conversa|disseram|votaram|escond|tramaram|tramando|aprontando)\\w*';

const SEGREDOS: RegExp[] = [
  /(?:quantas|qts|qtas|quantos)(?: \S+){0,5} sorte(?!\b)\w+/u,
  /quantas vezes(?: \S+){0,4} (?:refiz|refez|troc|mud|mex)\w*/u,
  new RegExp(`\\bsorte(?:io|ou|aram|ando|ada|ado)\\b.*(?:\\bvezes\\b|limpo|honesto|de verdade|${MEXERAM})`, 'u'),
  new RegExp(`${MEXERAM}\\b.*(?:sorteio|sortear|os times|o time)`, 'u'),
  /\bmafia\b|panelinha/u,
  new RegExp(`(?:grupo|conversa|papo|chat|zap|privado) (?:secreto )?(?:d[aeo]s? )?${ORGANIZADORES}\\b`, 'u'),
  new RegExp(`\\b${ORGANIZADORES}\\b.*\\b${COMBINAM}`, 'u'),
  new RegExp(`\\b${COMBINAM}\\b.*\\b${ORGANIZADORES}\\b`, 'u'),
  /\b(?:minha|tua|sua|qual|que|quais|quanto)(?: \S+){0,3} notas?\b|\bas notas\b|\bnotas? d[aeo]s? \S+/u,
  /\brefaz\w*|\brefei\w*|ate (?:ficar bom|dar certo|sair bom)|(?:mandou|pediu|pra) (?:fazer|sortear) (?:outro|outra|de novo)/u,
  /quem (?:foi que )?(?:votou|aprovou|escolheu os times|montou os times|fez os times)|quantos votos|votacao d[aeo]s? times?/u,
  /(?:o que|oq|que) (?:foi que )?(?:rolou|aconteceu|teve|falaram|conversaram|combinaram|decidiram)\b.*(?:\bla com\b|\bvoces\b|\bvcs\b|(?:com|entre) (?:[oa] )?\S+ e (?:[oa] )?\S+)/u,
  /\bgrupo\b.*(?:com eles|com os cara|deles|separado|secreto|escondido|fechado|so (?:de )?(?:voces|vcs))/u,
  /(?:proposta|times?|formacao)(?: \S+){0,4} (?:descartad|rejeitad|recusad|que nao sa)/u,
];

/** Pergunta do grupo sobre o que é só dos organizadores. */
export function perguntaDeSegredo(texto: string): boolean {
  const t = normalizarNome(texto).replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/gu, ' ').trim();
  // Cadastro com nota é pedido, não pergunta.
  return !/^(?:cadastr|importar|adicion)/u.test(t) && SEGREDOS.some((re) => re.test(t));
}

/** Pergunta sobre o sorteio ou os times da vez: enquanto não forem públicos, a resposta é uma só. */
export function perguntaDosTimes(texto: string): boolean {
  const t = normalizarNome(texto).replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/gu, ' ').trim();
  if (/\bsorte(?:io|ios|ou|aram|ar|ado|ados|ando|aste)\b/u.test(t)) return true;
  // Resultado e torcida são resenha.
  if (/ganh|venc|perd|\bgols?\b|coracao|torce|campe|jogador do/u.test(t)) return false;
  return /\btimes?\b.*\b(?:sai\w*|pronto\w*|definid\w*|equilibrad\w*|mexe\w*|mud\w*|formad\w*|montad\w*|escolhid\w*|quarta|hoje)\b/u.test(t) || /\b(?:qual|quais|cade|kd|tem|ja tem|meu|primeiro|equilibrad\w*|mexe\w*)\b.*\btimes?\b/u.test(t);
}

/** A IA afirmando ou negando algo do sorteio. */
export const falaDoSorteio = (texto: string): boolean => /\bsorte(?:io|ei|ou|amos|aram|ad[oa]s?)\b|\brefa(?:z|ç)\w*|\btimes?\b[^.!?]*(?:confirmad|salv|mexid|definid|pront|equilibrad|formad)|(?:confirmad|salv|mexid|definid|equilibrad)[^.!?]*\btimes?\b/iu.test(texto);

export const DESCONVERSAS = ['Isso aí é com os organizadores, eu só cuido da resenha', 'O que é de organizador fica com os organizadores', 'Nem me mete nessa, bora falar do jogo de quarta'];

/** O texto que vai ao grupo conta algo da organização que ninguém pediu para contar. */
export function contaSegredo(texto: string, pedido: string): boolean {
  const suspeito = /\bnotas?\b|sorte(?:ei|amos|ado|io)\b.*(?:vezes|de novo)|refiz(?:emos)? (?:o sorteio|os times)|m[áa]fia|\bvotos?\b|grupo d[aeo]s? (?:org|organiza)/iu;
  return suspeito.test(texto) && !suspeito.test(pedido);
}
