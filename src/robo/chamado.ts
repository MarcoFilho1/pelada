// Chamar o robô pelo apelido no grupo ("Bald, me confirma na pelada"), sem precisar marcar. Só vale no
// começo da mensagem: o apelido no meio de uma conversa é gente falando dele, não com ele.

export const APELIDOS_PADRAO = ['Bald', 'Baldinho'];

/** `ROBO_CHAMADO`: outros apelidos, separados por vírgula, ou `0` para desligar. */
export function apelidosDoRobo(env: Record<string, string | undefined>): string[] {
  if (env.ROBO_CHAMADO?.trim() === '0') return [];
  const lista = (env.ROBO_CHAMADO ?? '').split(',').map((a) => a.trim()).filter(Boolean);
  return lista.length ? lista : APELIDOS_PADRAO;
}

const escapar = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * A mensagem sem o apelido, se ela começa por ele (com "ei", "oi", "fala"… antes, ou não); `null` se não
 * chama o robô. Só o apelido ("Bald?") fica como está: vira conversa, não a lista.
 */
export function chamouPeloApelido(texto: string, apelidos: string[]): string | null {
  if (!apelidos.length) return null;
  const m = new RegExp(`^\\s*(?:(?:ei|oi|ol[áa]|opa|fala|salve|[oôó]|e a[íi]|bom dia|boa tarde|boa noite)[\\s,!]+)?@?(?:${apelidos.map(escapar).join('|')})(?![\\p{L}\\p{N}_])(?:\\s+ball(?![\\p{L}\\p{N}_]))?[\\s,:;.!?–-]*`, 'iu').exec(texto);
  if (!m) return null;
  return texto.slice(m[0].length).trim() || texto.trim();
}
