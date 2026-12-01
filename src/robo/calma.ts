// A calma do robô: ninguém conecta o WhatsApp e sai mandando mensagem no mesmo segundo. Depois de
// conectar (aparelho novo, ou muito tempo fora) ele fica de 3 a 8 minutos quieto; e entre um aviso e
// outro que ele mesmo começa, deixa passar alguns minutos. Queda curta de internet não conta.
const MIN = 60_000;
export const QUIETO_MIN_MS = 3 * MIN;
export const QUIETO_MAX_MS = 8 * MIN;
/** Fora do ar por menos que isto é só a internet oscilando. */
export const FORA_MS = 10 * MIN;
export const ENTRE_AVISOS_MIN_MS = 2 * MIN;
export const ENTRE_AVISOS_MAX_MS = 5 * MIN;

export class Calma {
  private quietoAte = 0;
  private avisoDepoisDe = 0;
  private caiuEm: number | null = null;
  private soReiniciou = false;

  constructor(private readonly rng: () => number = Math.random) {}

  private entre(min: number, max: number) {
    return min + Math.round(this.rng() * (max - min));
  }

  /** O que guardar no disco: o robô esteve no ar até agora, e até quando ele fica quieto. */
  guardar(now: Date): { ultimaVez: number; quietoAte: number } | null {
    return this.caiuEm === null ? { ultimaVez: now.getTime(), quietoAte: this.quietoAte } : null;
  }

  /** Antes de ligar: se o programa só reiniciou (fora por menos de 10 minutos), não recomeça a calma. */
  voltou(antes: { ultimaVez: number; quietoAte: number } | null, now: Date): void {
    if (!antes || !Number.isFinite(antes.ultimaVez) || !Number.isFinite(antes.quietoAte)) return;
    const fora = now.getTime() - antes.ultimaVez;
    if (fora < 0 || fora >= FORA_MS) return;
    this.soReiniciou = true;
    // A calma que estava valendo continua até o fim dela (nunca mais do que uma inteira).
    this.quietoAte = Math.min(antes.quietoAte, now.getTime() + QUIETO_MAX_MS);
  }

  /** Ao ligar: `conectadoDesde` é quando o WhatsApp conectou (o robô pode só ter reiniciado). */
  ligou(conectadoDesde: Date | null, now: Date): void {
    if (this.soReiniciou) {
      this.soReiniciou = false;
      return;
    }
    const desde = conectadoDesde?.getTime() ?? now.getTime();
    this.quietoAte = Math.max(this.quietoAte, Math.min(desde, now.getTime()) + this.entre(QUIETO_MIN_MS, QUIETO_MAX_MS));
  }

  /** A conexão mudou de estado enquanto o robô estava ligado. */
  mudou(conectado: boolean, now: Date): void {
    if (!conectado) {
      this.caiuEm ??= now.getTime();
      return;
    }
    if (this.caiuEm !== null && now.getTime() - this.caiuEm >= FORA_MS) this.ligou(now, now);
    this.caiuEm = null;
  }

  /** Quanto falta para poder falar (0: já pode). */
  falta(now: Date): number {
    return Math.max(0, this.quietoAte - now.getTime());
  }

  /** Pode começar um aviso agora? */
  podeAvisar(now: Date): boolean {
    return this.falta(now) === 0 && now.getTime() >= this.avisoDepoisDe;
  }

  /** Um aviso acabou de sair: o próximo espera um pouco. */
  avisou(now: Date): void {
    this.avisoDepoisDe = now.getTime() + this.entre(ENTRE_AVISOS_MIN_MS, ENTRE_AVISOS_MAX_MS);
  }
}
