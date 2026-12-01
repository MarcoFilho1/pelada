// A fila do robô: decidir e gravar (banco, estado) é sempre uma coisa por vez. O que sai da frente é o
// ENVIO da resposta: cada mensagem "digita" por segundos, e a de uma conversa não pode segurar a decisão
// da outra. Dentro da mesma conversa tudo continua em ordem (a seguinte só começa depois que a anterior saiu).
// (O ZapGate ainda manda uma mensagem por vez no número inteiro; aqui só não se espera por ele para decidir.)

/** Solta a vez enquanto `envio` acontece e a retoma depois (com ou sem erro). */
export type ForaDaVez = <T>(envio: () => Promise<T>) => Promise<T>;

export class Fila {
  private ocupada = false;
  private esperando: (() => void)[] = [];
  private conversas = new Map<string, Promise<unknown>>();
  private abertas = 0;
  private aoVagar: (() => void)[] = [];

  private pegar(naFrente = false): Promise<void> {
    if (!this.ocupada) {
      this.ocupada = true;
      return Promise.resolve();
    }
    return new Promise((ok) => (naFrente ? this.esperando.unshift(ok) : this.esperando.push(ok)));
  }

  private soltar(): void {
    const proximo = this.esperando.shift();
    if (proximo) proximo();
    else this.ocupada = false;
  }

  /** Uma tarefa inteira na vez dela (rotinas, comprovantes). */
  async naVez<T>(tarefa: () => Promise<T>): Promise<T> {
    this.abertas++;
    await this.pegar();
    try {
      return await tarefa();
    } finally {
      this.soltar();
      this.fechou();
    }
  }

  /** Uma mensagem: espera as anteriores da mesma conversa, decide na vez dela e manda fora da vez. */
  naConversa<T>(conversa: string, tarefa: (fora: ForaDaVez) => Promise<T>): Promise<T> {
    this.abertas++;
    const rodar = async () => {
      await this.pegar();
      const fora: ForaDaVez = async (envio) => {
        this.soltar();
        try {
          return await envio();
        } finally {
          // Quem acabou de mandar termina o que começou antes de outra decisão.
          await this.pegar(true);
        }
      };
      try {
        return await tarefa(fora);
      } finally {
        this.soltar();
        this.fechou();
      }
    };
    const antes = this.conversas.get(conversa) ?? Promise.resolve();
    const r = antes.then(rodar, rodar);
    const fim = r.catch(() => {});
    this.conversas.set(conversa, fim);
    void fim.then(() => {
      if (this.conversas.get(conversa) === fim) this.conversas.delete(conversa);
    });
    return r;
  }

  private fechou(): void {
    this.abertas--;
    if (this.abertas === 0) for (const ok of this.aoVagar.splice(0)) ok();
  }

  /** Nada em andamento, nem esperando envio. */
  vazia(): Promise<void> {
    return this.abertas === 0 ? Promise.resolve() : new Promise((ok) => this.aoVagar.push(ok));
  }
}
