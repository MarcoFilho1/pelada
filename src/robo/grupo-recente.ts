// O que se falou no grupo nas últimas 24 horas (nome e texto, nunca telefone) e o que era com o robô e
// ficou sem resposta: ele estava fora do ar, quieto depois de conectar, ou no limite. Ele nunca responde
// isso sozinho (mensagem velha disparando resposta já custou um número): só quando um organizador pede.
import { readFileSync, renameSync, writeFileSync } from 'node:fs';

const DIA_MS = 24 * 3_600_000;
const MAX_FALAS = 200;
const MAX_LETRAS = 300;
/** A conversa do grupo que vai junto de cada pergunta ao robô no grupo (ver `conversaDesdeAUltimaResposta`). */
export const CONTEXTO_MIN = 15;
export const CONTEXTO_MAX = 80;
export const CONTEXTO_MS = 12 * 3_600_000;
/** Uma resposta esperando o "certo" do organizador deixa de segurar a pergunta depois disto. */
const OFERTA_MS = 2 * 3_600_000;

export type FalaRecente = { id: string; quem: string; texto: string; quando: number; comEle: boolean; respondida: boolean; n?: number };
type Guardado = { proximo: number; falas: FalaRecente[]; oferta: { texto: string; ns: number[]; quando: number } | null };

const limpa = (t: string) => t.replace(/\s+/g, ' ').trim();

export class GrupoRecente {
  private g: Guardado = { proximo: 1, falas: [], oferta: null };

  constructor(private readonly arquivo?: string) {
    if (!arquivo) return;
    try {
      const lido = JSON.parse(readFileSync(arquivo, 'utf8')) as Guardado;
      if (Array.isArray(lido.falas) && typeof lido.proximo === 'number') this.g = { proximo: lido.proximo, falas: lido.falas, oferta: lido.oferta ?? null };
    } catch {
      // Primeira vez, ou arquivo ruim: começa vazio.
    }
  }

  private gravar(now: number): void {
    this.g.falas = this.g.falas.filter((f) => now - f.quando < DIA_MS).slice(-MAX_FALAS);
    if (!this.arquivo) return;
    try {
      writeFileSync(`${this.arquivo}.novo`, JSON.stringify(this.g), { mode: 0o600 });
      renameSync(`${this.arquivo}.novo`, this.arquivo);
    } catch (err) {
      console.error(`falas do grupo não gravaram: ${(err as Error).message}`);
    }
  }

  ouviu(f: { id?: string; quem: string | null; texto: string; quando: Date; comEle: boolean }, now: Date): void {
    const texto = limpa(f.texto).slice(0, MAX_LETRAS);
    if (!texto || (f.id && this.g.falas.some((x) => x.id === f.id))) return;
    this.g.falas.push({ id: f.id ?? '', quem: (f.quem?.trim() || 'alguém').slice(0, 40), texto, quando: f.quando.getTime(), comEle: f.comEle, respondida: false, ...(f.comEle ? { n: this.g.proximo++ } : {}) });
    this.g.falas.sort((a, b) => a.quando - b.quando);
    this.gravar(now.getTime());
  }

  /** O robô respondeu a esta mensagem. */
  respondeu(id: string | undefined, now: Date): void {
    const f = id ? this.g.falas.find((x) => x.id === id) : undefined;
    if (!f) return;
    f.respondida = true;
    this.gravar(now.getTime());
  }

  /** `comOferta`: também as que têm resposta esperando o "certo" (para trocar o texto dela). */
  semResposta(now: Date, comOferta = false): (FalaRecente & { n: number })[] {
    const oferta = !comOferta && this.g.oferta && now.getTime() - this.g.oferta.quando < OFERTA_MS ? this.g.oferta.ns : [];
    return this.g.falas.filter((f): f is FalaRecente & { n: number } => f.comEle && !f.respondida && f.n !== undefined && !oferta.includes(f.n) && now.getTime() - f.quando < DIA_MS);
  }

  ultimas(now: Date, quantas = 30): FalaRecente[] {
    return this.g.falas.filter((f) => now.getTime() - f.quando < DIA_MS).slice(-quantas);
  }

  /**
   * O que se falou desde a última resposta do robô no grupo (sem a mensagem `semId`, a que ele está respondendo):
   * no mínimo as últimas `CONTEXTO_MIN` falas, no máximo `CONTEXTO_MAX`, e nada mais velho que `CONTEXTO_MS`.
   */
  conversaDesdeAUltimaResposta(now: Date, semId?: string): FalaRecente[] {
    const recentes = this.g.falas.filter((f) => now.getTime() - f.quando < CONTEXTO_MS && (!semId || f.id !== semId));
    let ultima = -1;
    for (let i = recentes.length - 1; i >= 0; i--) if (recentes[i].respondida) { ultima = i; break; }
    const desde = recentes.length - (ultima + 1);
    return recentes.slice(-Math.min(CONTEXTO_MAX, Math.max(CONTEXTO_MIN, desde)));
  }

  /** Texto escrito para responder às falas `ns`; vira resposta quando sair no grupo. */
  ofereceu(texto: string, ns: number[], now: Date): void {
    this.g.oferta = { texto: limpa(texto), ns, quando: now.getTime() };
    this.gravar(now.getTime());
  }

  /** Saiu no grupo: se era a resposta oferecida, as perguntas dela ficam respondidas. */
  saiu(texto: string, now: Date): void {
    const o = this.g.oferta;
    const primeira = o && limpa(o.texto).slice(0, 40);
    if (!o || !primeira || !limpa(texto).startsWith(primeira)) return;
    for (const f of this.g.falas) if (f.n !== undefined && o.ns.includes(f.n)) f.respondida = true;
    this.g.oferta = null;
    this.gravar(now.getTime());
  }

  /** O organizador não quis mandar: as perguntas voltam a ficar sem resposta. */
  desistiu(now: Date): void {
    if (!this.g.oferta) return;
    this.g.oferta = null;
    this.gravar(now.getTime());
  }
}
