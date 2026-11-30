// Chamar o robô pelo apelido no grupo ("Bald, me confirma na pelada"), sem precisar marcar. Só vale no
// começo da mensagem: o apelido no meio de uma conversa é gente falando dele, não com ele.

export const APELIDO_PADRAO = 'Bald';

/** `ROBO_CHAMADO`: outro apelido, ou `0` para desligar. */
export function apelidoDoEnv(env: Record<string, string | undefined>): string | null {
  const v = env.ROBO_CHAMADO?.trim();
  if (v === '0') return null;
  return v || APELIDO_PADRAO;
}

const escapar = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * A mensagem sem o apelido, se ela começa por ele (com "ei", "oi", "fala"… antes, ou não); `null` se não
 * chama o robô. Só o apelido ("Bald?") fica como está: vira conversa, não a lista.
 */
export function chamouPeloApelido(texto: string, apelido: string | null): string | null {
  if (!apelido) return null;
  const m = new RegExp(`^\\s*(?:(?:ei|oi|ol[áa]|opa|fala|salve|[oôó]|e a[íi]|bom dia|boa tarde|boa noite)[\\s,!]+)?@?${escapar(apelido)}(?![\\p{L}\\p{N}_])(?:\\s+ball(?![\\p{L}\\p{N}_]))?[\\s,:;.!?–-]*`, 'iu').exec(texto);
  if (!m) return null;
  return texto.slice(m[0].length).trim() || texto.trim();
}
