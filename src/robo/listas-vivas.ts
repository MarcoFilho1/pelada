// A última lista mandada em cada conversa, para editar no lugar em vez de reenviar. O WhatsApp só deixa
// editar por 15 minutos; passado o prazo (ou sem o ZapGate saber editar), quem chama manda de novo.
import type { Contadores } from './contadores';
import { EnvioIncerto } from './limite';

/** Com folga dos 14 minutos do ZapGate. */
export const PODE_EDITAR_MS = 13 * 60_000;

export type Lista = { id: string; tipo: string; quando: number; texto: string };

/** "presenca:02/12" ou "mensalistas:dezembro", se o texto é (ou termina com) uma lista. */
export function listaNoTexto(texto: string): { tipo: string; lista: string } | null {
  const m = /(?:^|\n\n)(Pelada (\d{2}\/\d{2}) - [\s\S]+|Mensalistas de (\p{L}+)(?: - [^\n]*)?\n\n1\.[\s\S]+)$/u.exec(texto.trim());
  return m ? { tipo: m[2] ? `presenca:${m[2]}` : `mensalistas:${m[3]}`, lista: m[1] } : null;
}

export class ListasVivas {
  /** Por conversa e tipo de lista. */
  private vivas: Record<string, Lista>;

  constructor(
    private readonly guardado: Pick<Contadores, 'ler' | 'gravar'>,
    private readonly editar: (conversa: string, id: string, texto: string) => Promise<void>,
    private readonly log: (linha: string) => void,
  ) {
    this.vivas = guardado.ler<Record<string, Lista>>('listasVivas') ?? {};
  }

  private gravar(): void {
    this.guardado.gravar('listasVivas', this.vivas);
  }

  /** Uma mensagem saiu: se tinha lista, é ela que se edita daqui em diante. */
  saiu(conversa: string, textos: string[], ids: string[], now: Date): void {
    if (textos.length !== ids.length) return;
    for (const [i, texto] of textos.entries()) {
      const l = listaNoTexto(texto);
      if (l) this.vivas[`${conversa}|${l.tipo}`] = { id: ids[i], tipo: l.tipo, quando: now.getTime(), texto: l.lista };
    }
    for (const [k, v] of Object.entries(this.vivas)) if (now.getTime() - v.quando >= PODE_EDITAR_MS) delete this.vivas[k];
    this.gravar();
  }

  /** As listas que ainda dá para editar. */
  abertas(now: Date): (Lista & { conversa: string })[] {
    return Object.entries(this.vivas)
      .filter(([, v]) => now.getTime() - v.quando < PODE_EDITAR_MS)
      .map(([k, v]) => ({ ...v, conversa: k.slice(0, k.indexOf('|')) }));
  }

  /** A lista da conversa passa a mostrar `texto`; `false`: não deu para editar, mande uma nova. */
  async trocar(conversa: string, texto: string, now: Date): Promise<boolean> {
    const l = listaNoTexto(texto);
    if (!l) return false;
    const k = `${conversa}|${l.tipo}`;
    const viva = this.vivas[k];
    if (!viva || now.getTime() - viva.quando >= PODE_EDITAR_MS) return false;
    if (viva.texto === l.lista) return true;
    try {
      await this.editar(conversa, viva.id, l.lista);
    } catch (err) {
      // Pode ter saído: mandar a lista de novo a mostraria duas vezes.
      if (!(err instanceof EnvioIncerto)) {
        this.log(`lista não editada (${(err as Error).message})`);
        // Limite ou texto repetido passam: a mesma mensagem ainda se edita depois.
        if (!/duplicate_content|rate_limited|_limit|not_connected/.test((err as Error).message)) {
          delete this.vivas[k];
          this.gravar();
        }
        return false;
      }
    }
    // Se no meio saiu uma lista nova, é ela que vale.
    if (this.vivas[k]?.id === viva.id) this.vivas[k] = { ...viva, texto: l.lista };
    this.gravar();
    this.log(`lista editada no lugar (${l.tipo})`);
    return true;
  }
}
