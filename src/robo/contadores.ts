// Os contadores do robô que um reinício não pode zerar: tetos do dia e avisos já dados. Sem eles no disco,
// 6 reinícios seguidos viraram 6 avisos de bateria iguais (01/12).
import { readFileSync, renameSync, writeFileSync } from 'node:fs';

export class Contadores {
  private v: Record<string, unknown> = {};

  constructor(private readonly arquivo?: string) {
    if (!arquivo) return;
    try {
      const lido = JSON.parse(readFileSync(arquivo, 'utf8')) as unknown;
      if (lido && typeof lido === 'object' && !Array.isArray(lido)) this.v = lido as Record<string, unknown>;
    } catch {
      // Primeira vez, ou arquivo ruim: começa do zero.
    }
  }

  ler<T>(nome: string): T | undefined {
    return this.v[nome] as T | undefined;
  }

  gravar(nome: string, valor: unknown): void {
    this.v[nome] = valor;
    if (!this.arquivo) return;
    try {
      writeFileSync(`${this.arquivo}.novo`, JSON.stringify(this.v), { mode: 0o600 });
      renameSync(`${this.arquivo}.novo`, this.arquivo);
    } catch (err) {
      console.error(`contadores não gravaram: ${(err as Error).message}`);
    }
  }
}
