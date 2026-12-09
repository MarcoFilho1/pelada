// Memória do privado de cada organizador: as falas das últimas 24 horas (para "troca o Caio pelo Jonas", "isso" e
// "e aquela lista?" fazerem sentido, inclusive o que o robô mandou sem ninguém perguntar) e as últimas mudanças na
// lista feitas por ali (para o "desfazer", por 30 minutos). As falas ficam num arquivo só deste aparelho, para
// reiniciar ou atualizar o robô não apagar a conversa; o telefone não vai inteiro para lá.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { diaMes, dataDe } from '@/domain/tempo';
import { VALIDADE_DO_FIO_MS, type Espera } from './fio';
import type { FotoDaPresenca } from '@/server/presencas';

/** Uma fala da conversa, como vai para a IA. */
export type Fala = { papel: 'user' | 'assistant'; texto: string };
type FalaGuardada = Fala & { quando: number };

/** Como a presença de um jogador estava antes de uma mudança feita pelo robô. */
export type Desfazer = { peladaId: number; jogadorId: number; nome: string; antes: FotoDaPresenca };

/** Falas com mais de 24 horas não entram mais. */
export const VALIDADE_CONVERSA_MS = 24 * 60 * 60_000;
/** O desfazer vale por 30 minutos. */
export const VALIDADE_DESFAZER_MS = 30 * 60_000;
/** As últimas 24 falas (da pessoa e do robô). */
export const MAX_FALAS = 24;
/** Cada fala vai cortada (a lista e os times inteiros ocupariam tokens à toa). */
export const MAX_TEXTO_FALA = 700;
/** A conversa do grupo, como se fosse mais uma. */
const GRUPO = 'grupo';
export const VALIDADE_DO_GRUPO_MS = 12 * 60 * 60_000;
export const MAX_FALAS_DO_GRUPO = 20;
/** Quantas mensagens com mudança na lista dá para desfazer, da mais nova para a mais velha. */
export const MAX_DESFAZER = 5;

type Recado = Extract<Espera, { tipo: 'recado' }>;

type Conversa = { falas: FalaGuardada[]; desfazer: { quando: number; mudancas: Desfazer[] }[] };

const cortar = (t: string) => (t.length > MAX_TEXTO_FALA ? `${t.slice(0, MAX_TEXTO_FALA - 1)}…` : t);
/** O mesmo organizador, com ou sem 55 e com ou sem o 9: os 8 últimos dígitos. */
const chaveDe = (quem: string) => quem.replace(/\D/g, '').slice(-8) || quem;
const hora = (ms: number, now: Date) => {
  const d = new Date(ms);
  const hm = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Recife', hour: '2-digit', minute: '2-digit' }).format(d);
  return dataDe(d) === dataDe(now) ? hm : `${diaMes(dataDe(d))} ${hm}`;
};

export class ConversasPrivadas {
  private esperas = new Map<string, { espera: Espera; ate: number }>();

  /** O robô perguntou algo a este organizador: a próxima mensagem pode ser a resposta. */
  esperar(quem: string, espera: Espera, now: Date): void {
    this.esperas.set(chaveDe(quem), { espera, ate: now.getTime() + VALIDADE_DO_FIO_MS });
  }

  /** Tira e devolve o que se esperava (vale para uma mensagem só). */
  tirarEspera(quem: string, now: Date): Espera | null {
    const k = chaveDe(quem);
    const e = this.esperas.get(k);
    this.esperas.delete(k);
    return e && now.getTime() < e.ate ? e.espera : null;
  }

  private recados = new Map<string, { recado: Recado; de: object; ate: number }>();

  /** O recado mostrado e não resolvido: a conversa pode passar por outro assunto antes do "pode mandar". `de`: a mensagem que o pediu. */
  guardarRecado(quem: string, recado: Recado, de: object, now: Date): void {
    this.recados.set(chaveDe(quem), { recado, de, ate: now.getTime() + VALIDADE_DO_FIO_MS });
  }

  recado(quem: string, now: Date): { recado: Recado; de: object } | null {
    const g = this.recados.get(chaveDe(quem));
    return g && now.getTime() < g.ate ? g : null;
  }

  largarRecado(quem: string): void {
    this.recados.delete(chaveDe(quem));
  }

  private conversas = new Map<string, Conversa>();

  /** `arquivo`: onde as falas ficam entre um reinício e outro (sem ele, só na memória). */
  constructor(private readonly arquivo?: string) {
    if (!arquivo || !existsSync(arquivo)) return;
    try {
      const lido = JSON.parse(readFileSync(arquivo, 'utf8')) as Record<string, FalaGuardada[]>;
      for (const [k, falas] of Object.entries(lido)) {
        if (Array.isArray(falas)) this.conversas.set(k, { falas: falas.filter((f) => typeof f?.texto === 'string' && typeof f?.quando === 'number' && (f.papel === 'user' || f.papel === 'assistant')), desfazer: [] });
      }
    } catch {
      // Arquivo estragado: começa sem memória (perder a conversa não para o robô).
    }
  }

  private gravar(now: Date): void {
    if (!this.arquivo) return;
    const temporario = `${this.arquivo}.${process.pid}.tmp`;
    try {
      const guardar = Object.fromEntries([...this.conversas].map(([k, c]) => [k, c.falas.filter((f) => now.getTime() - f.quando < VALIDADE_CONVERSA_MS)]).filter(([, f]) => f.length));
      mkdirSync(dirname(this.arquivo), { recursive: true, mode: 0o700 });
      writeFileSync(temporario, JSON.stringify(guardar), { mode: 0o600 });
      renameSync(temporario, this.arquivo);
    } catch (err) {
      console.error(`memória do privado não gravou: ${(err as Error).message}`);
    }
  }

  private abrir(quem: string): Conversa {
    const k = chaveDe(quem);
    const c = this.conversas.get(k) ?? { falas: [], desfazer: [] };
    this.conversas.set(k, c);
    return c;
  }

  /** As falas anteriores, da mais velha para a mais nova; as da pessoa com a hora na frente. */
  historico(quem: string, now: Date, validade = VALIDADE_CONVERSA_MS): Fala[] {
    const falas = (this.conversas.get(chaveDe(quem))?.falas ?? []).filter((f) => now.getTime() - f.quando < validade);
    return falas.map((f) => ({ papel: f.papel, texto: f.papel === 'user' ? `[${hora(f.quando, now)}] ${f.texto}` : f.texto }));
  }

  private por(quem: string, falas: FalaGuardada[], now: Date): void {
    const c = this.abrir(quem);
    c.falas.push(...falas.map((f) => ({ ...f, texto: cortar(f.texto) })));
    c.falas = c.falas.filter((f) => now.getTime() - f.quando < VALIDADE_CONVERSA_MS).slice(-MAX_FALAS);
    this.gravar(now);
  }

  /** Guarda a pergunta e a resposta mandada; mantém só as últimas `MAX_FALAS`. */
  registrar(quem: string, pergunta: string, resposta: string, now: Date): void {
    if (!pergunta.trim() || !resposta.trim()) return;
    this.por(quem, [{ papel: 'user', texto: pergunta, quando: now.getTime() }, { papel: 'assistant', texto: resposta, quando: now.getTime() }], now);
  }

  /** No grupo: quem falou, o que pediu e o que o robô respondeu (só o que ele respondeu). */
  registrarGrupo(nome: string, pergunta: string, resposta: string, now: Date): void {
    if (!pergunta.trim() || !resposta.trim()) return;
    this.por(GRUPO, [{ papel: 'user', texto: `${nome}: ${pergunta}`.slice(0, 220), quando: now.getTime() }, { papel: 'assistant', texto: resposta.slice(0, 300), quando: now.getTime() }], now);
  }

  /** As últimas respostas no grupo, das últimas 12 horas. */
  historicoDoGrupo(now: Date): Fala[] {
    return this.historico(GRUPO, now, VALIDADE_DO_GRUPO_MS).slice(-MAX_FALAS_DO_GRUPO);
  }

  /** O que o robô mandou sem a pessoa perguntar (aviso, pergunta do mês): faz parte da conversa. */
  registrarRobo(quem: string, partes: string[], now: Date): void {
    const texto = partes.join('\n').trim();
    if (texto) this.por(quem, [{ papel: 'assistant', texto, quando: now.getTime() }], now);
  }

  /** As mudanças na lista de uma mensagem (desfeitas juntas). */
  guardarDesfazer(quem: string, mudancas: Desfazer[], now: Date): void {
    if (!mudancas.length) return;
    const c = this.abrir(quem);
    c.desfazer.push({ quando: now.getTime(), mudancas });
    if (c.desfazer.length > MAX_DESFAZER) c.desfazer.shift();
  }

  /** Tira e devolve as mudanças da última mensagem que mexeu na lista (até 30 minutos); `null` se não tem. */
  tirarDesfazer(quem: string, now: Date): Desfazer[] | null {
    const ultimo = this.conversas.get(chaveDe(quem))?.desfazer.pop();
    return ultimo && now.getTime() - ultimo.quando < VALIDADE_DESFAZER_MS ? ultimo.mudancas : null;
  }
}
