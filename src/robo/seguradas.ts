// As mensagens que chegam enquanto o robô está quieto (calma.ts). Ficam no disco, para um reinício não as
// perder, e saem na ordem em que chegaram, com um respiro entre as do grupo: soltas todas juntas, viravam
// uma rajada logo depois de conectar.
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import type { MensagemRecebida } from './responder';

/** Mais velha que isto não se responde sozinho: fica no que o grupo falou, para o organizador pedir. */
export const VALIDADE_DA_SEGURADA_MS = 20 * 60_000;
const MAX = 60;

export class Seguradas {
  private lista: MensagemRecebida[] = [];

  constructor(private readonly arquivo?: string) {
    if (!arquivo) return;
    try {
      const lido = JSON.parse(readFileSync(arquivo, 'utf8')) as (Omit<MensagemRecebida, 'quando'> & { quando: string })[];
      this.lista = lido.map((m) => ({ ...m, quando: new Date(m.quando) })).filter((m) => typeof m.texto === 'string' && !Number.isNaN(m.quando.getTime()));
    } catch {
      // Nada guardado.
    }
  }

  private gravar(): void {
    if (!this.arquivo) return;
    try {
      writeFileSync(`${this.arquivo}.novo`, JSON.stringify(this.lista), { mode: 0o600 });
      renameSync(`${this.arquivo}.novo`, this.arquivo);
    } catch (err) {
      console.error(`mensagens seguradas não gravaram: ${(err as Error).message}`);
    }
  }

  get tem(): boolean {
    return this.lista.length > 0;
  }

  guardar(m: MensagemRecebida): void {
    if (m.id && this.lista.some((x) => x.id === m.id)) return;
    this.lista.push(m);
    this.lista.sort((a, b) => a.quando.getTime() - b.quando.getTime());
    this.lista = this.lista.slice(-MAX);
    this.gravar();
  }

  /** As próximas a tratar juntas: todas as do mesmo privado, ou uma do grupo. As velhas saem sem resposta. */
  proximas(now: Date, aoDescartar?: (velhas: MensagemRecebida[]) => void): MensagemRecebida[] {
    const velhas = this.lista.filter((m) => now.getTime() - m.quando.getTime() >= VALIDADE_DA_SEGURADA_MS);
    if (velhas.length) {
      this.lista = this.lista.filter((m) => !velhas.includes(m));
      aoDescartar?.(velhas);
    }
    const primeira = this.lista[0];
    const vez = !primeira ? [] : primeira.privado ? this.lista.filter((m) => m.privado && m.grupoId === primeira.grupoId) : [primeira];
    this.lista = this.lista.filter((m) => !vez.includes(m));
    this.gravar();
    return vez;
  }
}
