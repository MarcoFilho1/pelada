// Chamar o robô pelo apelido no grupo ("Bald, me confirma na pelada"), sem precisar marcar. Vale no
// começo ou no fim da mensagem ("pode me confirmar, baldinho"): no meio, é gente falando dele, não com ele.

import { normalizarNome } from '@/domain/nome';

export const APELIDOS_PADRAO = ['Bald', 'Baldinho'];

/** `ROBO_CHAMADO`: outros apelidos, separados por vírgula, ou `0` para desligar. */
export function apelidosDoRobo(env: Record<string, string | undefined>): string[] {
  if (env.ROBO_CHAMADO?.trim() === '0') return [];
  const lista = (env.ROBO_CHAMADO ?? '').split(',').map((a) => a.trim()).filter(Boolean);
  return lista.length ? lista : APELIDOS_PADRAO;
}

/**
 * Quem responde a uma mensagem do robô pedindo a própria presença ("pode me confirmar", "me tira da lista")
 * fala com ele, mesmo sem marcar. Só a frase inteira: "me tira do sério" e "não me confirma" são conversa.
 */
export function pedeAPropriaPresenca(texto: string): boolean {
  const t = normalizarNome(texto).replace(/[^\p{L}\s?]/gu, ' ').replace(/\s+/g, ' ').trim();
  return /^(?:pode |entao |opa |por favor )*(?:(?:me (?:confirma|confirme|confirmar|bota|bote|botar|coloca|coloque|colocar|poe|adiciona|adicione|adicionar|tira|tire|tirar|remove|remova|remover))|(?:confirma|confirme|confirmar|adiciona|adicionar|remove|remover) eu)(?: (?:na|da|pra|para|de|essa|nessa|dessa) ?(?:a |essa )?(?:lista|pelada|quarta|semana|presenca)(?: feira)?)*(?: (?:ai|la|tbm|tambem|por favor|pf|pfv|mano|vei|po|boy|k{2,}))*$/u.test(t);
}

const escapar = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Antes do apelido, estas palavras mostram que falam DELE ("o gol do Bald", "cadê o Baldinho", "esse é o Bald"). */
const FALAM_DELE = /(?:^|\s)(?:o|a|os|as|do|da|de|no|na|pro|pra|para|pelo|com|sem|e|ou|é|eh|era|foi|esse|este|aquele|desse|meu|seu|teu|nosso|um|que|igual|tipo|chama|chamado|cad[êe]|chamar|falar|fala|fala com|mais)$/iu;

/**
 * A mensagem sem o apelido, se ela começa por ele (com "ei", "oi", "fala"… antes, ou não); `null` se não
 * chama o robô. Só o apelido ("Bald?") fica como está: vira conversa, não a lista.
 */
export function chamouPeloApelido(texto: string, apelidos: string[]): string | null {
  if (!apelidos.length) return null;
  // Uma aspa ou pontuação que escapou no começo ('"bald, ...') não tira o chamado.
  const m = new RegExp(`^[\\s"'“”‘’«».,;:*_~-]*(?:(?:ei|oi|ol[áa]|opa|fala|salve|[oôó]|e a[íi]|bom dia|boa tarde|boa noite)[\\s,!]+)?@?(?:${apelidos.map(escapar).join('|')})(?![\\p{L}\\p{N}_])(?:\\s+ball(?![\\p{L}\\p{N}_]))?[\\s,:;.!?–-]*`, 'iu').exec(texto);
  if (!m) {
    const f = new RegExp(`(?<![\\p{L}\\p{N}_@])(?:${apelidos.map(escapar).join('|')})(?:\\s+ball)?(?:\\s+(?:por favor|pfv?|a[íi]|k{2,}))*[\\s.!?,;:]*$`, 'iu').exec(texto);
    if (!f) return null;
    const antes = texto.slice(0, f.index);
    const pedido = antes.replace(/[\s,;:–-]+$/u, '');
    // Com vírgula antes ("me confirma, o Bald" não; "me confirma, Bald" sim), ou sem palavra que mostre que falam dele.
    if (!pedido || FALAM_DELE.test(pedido)) return null;
    // A pergunta continua pergunta: "quem vai, baldinho?".
    return /\?/u.test(f[0]) && !pedido.endsWith('?') ? `${pedido}?` : pedido;
  }
  return texto.slice(m[0].length).trim() || texto.trim();
}
