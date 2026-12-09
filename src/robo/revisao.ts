// Auto-revisão: o robô conversa com a revisão agendada (Claude Code) e com o script de merge por
// arquivos numa pasta de troca. Aqui só a leitura desses arquivos e os textos para o dono.
//   resultado.json  a revisão escreve no fim (sempre: nada, pr ou falhou)
//   pendente.json   revisão com PR esperando o "pode mergear"
//   mergeando.json  o "pode mergear" chegou e o script de merge está rodando
//   merge.json      o script de merge escreve no fim (ok ou falhou)
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { DB } from '@/db/client';
import { normalizarNome } from '@/domain/nome';
import { dataDe, diaMes } from '@/domain/tempo';
import { apagarRecado, gravarRecado, lerRecado, tirarRecado } from '@/server/ponte-do-robo';

export type Problema = { vi: string; corrigi: string };
export type ResultadoDaRevisao = { quando: string; status: 'nada' | 'pr' | 'falhou' | 'resumo' | 'esperando'; vezes?: number; achou?: number; noAr?: number; pr?: number; url?: string; problemas?: Problema[]; motivo?: string; desde?: string };
export type ResultadoDoMerge = { quando: string; status: 'ok' | 'falhou'; pr: number; motivo?: string };

const HORA_MS = 3_600_000;
const ESPERA_DO_MERGE_MS = 45 * 60_000;

/** Só a frase "pode mergear" (sem ligar para acento, caixa, espaços e ponto no fim). */
export function ehPodeMergear(texto: string): boolean {
  return normalizarNome(texto).replace(/[!.\s]+/g, ' ').trim() === 'pode mergear';
}

/** "decisão: quer sim, mas sem spam" → o que o dono decidiu; `null`: não é resposta a uma decisão. */
export function lerDecisao(texto: string): string | null {
  return /^\s*decis[ãa]o\s*[:–-]\s*(\S[\s\S]*)$/iu.exec(texto)?.[1].trim() ?? null;
}

const PEDE_DECISAO = /^\s*isso precisa da tua decis[ãa]o\s*[:,–-]?\s*/iu;

/** Sem o ponto do fim: no WhatsApp ninguém põe. */
const solto = (t: string) => t.trim().replace(/\.$/, '');

/** De que dia são as conversas revistas, para quem lê agora. A revisão começa às 23h e pode virar o dia. */
export function diaDaRevisao(quando: string, now: Date): string {
  const fim = new Date(quando).getTime();
  if (!Number.isFinite(fim)) return 'hoje';
  const dia = dataDe(new Date(fim - 4 * HORA_MS));
  if (dia === dataDe(now)) return 'hoje';
  if (dia === dataDe(new Date(now.getTime() - 24 * HORA_MS))) return 'ontem';
  return diaMes(dia);
}

/** O resumo do dia: "Hoje olhei as conversas 6 vezes, achei 2 coisas, 1 já tá no ar". */
function textoDoResumoDaRevisao(r: ResultadoDaRevisao): string {
  const { vezes = 0, achou = 0, noAr = 0 } = r;
  if (!vezes) return 'Hoje não teve conversa nova pra eu olhar';
  const olhei = `Hoje olhei as conversas ${vezes} ${vezes === 1 ? 'vez' : 'vezes'}`;
  if (!achou) return `${olhei} e não achei nada pra arrumar`;
  const espera = achou - noAr;
  return `${olhei}, achei ${achou} ${achou === 1 ? 'coisa' : 'coisas'}, ${[noAr ? `${noAr} já tá no ar` : '', espera > 0 ? `${espera} ${espera === 1 ? 'espera' : 'esperam'} o teu *pode mergear*` : ''].filter(Boolean).join(' e ')}`;
}

/** As mensagens para o dono, uma por parte, como alguém contaria no WhatsApp. */
export function avisoDaRevisao(r: ResultadoDaRevisao, now: Date): string[] {
  const dia = diaDaRevisao(r.quando, now);
  const de = /\d/.test(dia) ? `do dia ${dia}` : `de ${dia}`;
  if (r.status === 'nada') return [`Dei uma olhada nas conversas ${de} e não achei nada pra arrumar`];
  if (r.status === 'resumo') return [textoDoResumoDaRevisao(r)];
  // A revisão não roda com um PR dela esperando: sem este lembrete, ela ficou parada 5 dias sem ninguém saber (04–09/12).
  if (r.status === 'esperando') {
    const desde = r.desde && Number.isFinite(new Date(r.desde).getTime()) ? ` desde ${diaMes(dataDe(new Date(r.desde)))}` : '';
    return [`Tô sem olhar as conversas${desde}: a correção de lá ainda espera o teu *pode mergear*`, `Ela tá aqui: ${r.url ?? `PR #${r.pr}`}`, 'Enquanto ela não entra, eu não reviso mais nada'];
  }
  if (r.status === 'falhou') return [`Não consegui olhar as conversas ${de}`, `O motivo: ${solto(r.motivo ?? 'não sei dizer')}`];
  const problemas = r.problemas ?? [];
  const varios = problemas.length > 1;
  return [
    `Dei uma olhada nas conversas ${de} e achei ${varios ? `${problemas.length} coisas` : 'uma coisa'} pra melhorar`,
    ...problemas.flatMap((p, i) => [
      `${varios ? `${i + 1}. ` : ''}${solto(p.vi)}`,
      PEDE_DECISAO.test(p.corrigi) ? `Essa eu não mexi, precisa da tua decisão: ${solto(p.corrigi.replace(PEDE_DECISAO, ''))}` : `${varios ? 'Essa eu já arrumei: ' : 'Já arrumei: '}${solto(p.corrigi)}`,
    ]),
    ...(problemas.some((p) => PEDE_DECISAO.test(p.corrigi)) ? ['Pra decidir, responde *decisão:* e o que tu quer, que eu levo pra próxima revisão'] : []),
    `${varios ? 'As correções tão' : 'A correção tá'} aqui: ${r.url ?? `PR #${r.pr}`}`,
    'Se tiver bom, responde *pode mergear*',
  ];
}

/** `noCelular`: o robô roda num celular e a correção chega pela atualização automática, não na hora. */
export function avisoDoMerge(r: ResultadoDoMerge, noCelular = false): string[] {
  if (r.status !== 'ok') return ['Não consegui juntar a correção, ficou tudo como estava', `O motivo: ${solto(r.motivo ?? 'não sei dizer')}`, ...(r.pr > 0 && !/refeita/u.test(r.motivo ?? '') ? ['Quer que eu tente de novo? Responde *pode mergear*'] : [])];
  return ['Pronto, juntei a correção', noCelular ? 'Daqui a pouco já tô usando' : 'Já tô usando'];
}

function valido(v: unknown): v is ResultadoDaRevisao {
  if (!v || typeof v !== 'object') return false;
  const r = v as Partial<ResultadoDaRevisao>;
  if (r.status === 'nada' || r.status === 'falhou') return true;
  if (r.status === 'esperando') return typeof r.pr === 'number';
  if (r.status === 'resumo') return [r.vezes, r.achou, r.noAr].every((n) => Number.isInteger(n) && n! >= 0);
  return r.status === 'pr' && typeof r.pr === 'number' && Array.isArray(r.problemas) && r.problemas.every((p) => typeof p?.vi === 'string' && typeof p?.corrigi === 'string');
}

export class CaixaDaRevisao {
  constructor(
    private readonly pasta: string,
    private readonly agora: () => Date,
  ) {}

  private caminho(nome: string) {
    return join(this.pasta, nome);
  }

  private lerJson(nome: string): unknown {
    return JSON.parse(readFileSync(this.caminho(nome), 'utf8'));
  }

  /** Lê e consome o resultado novo da revisão; com PR, ele fica pendente esperando o "pode mergear". */
  novoResultado(): ResultadoDaRevisao | null {
    if (!existsSync(this.caminho('resultado.json'))) return null;
    let lido: unknown = null;
    try {
      lido = this.lerJson('resultado.json');
    } catch {
      lido = null;
    }
    rmSync(this.caminho('resultado.json'), { force: true });
    if (!valido(lido)) return { quando: this.agora().toISOString(), status: 'falhou', motivo: 'o resultado da revisão veio ilegível' };
    if (lido.status === 'pr') writeFileSync(this.caminho('pendente.json'), JSON.stringify(lido));
    return lido;
  }

  /** O aviso não saiu: o resultado volta para o arquivo e a próxima volta tenta de novo. */
  devolverResultado(r: ResultadoDaRevisao): void {
    writeFileSync(this.caminho('resultado.json'), JSON.stringify(r));
  }

  /** O aviso do merge não saiu: volta para o arquivo e a próxima volta tenta de novo. */
  devolverMerge(r: ResultadoDoMerge): void {
    writeFileSync(this.caminho('merge.json'), JSON.stringify(r));
  }

  /** O "pode mergear" chegou: o PR pendente passa a "mergeando"; sem pendente, `null`. */
  comecarMerge(): number | null {
    if (!existsSync(this.caminho('pendente.json'))) return null;
    let pr: number | undefined;
    try {
      pr = (this.lerJson('pendente.json') as ResultadoDaRevisao).pr;
    } catch {
      pr = undefined;
    }
    if (typeof pr !== 'number') {
      rmSync(this.caminho('pendente.json'), { force: true });
      return null;
    }
    writeFileSync(this.caminho('mergeando.json'), JSON.stringify({ pr, desde: this.agora().toISOString() }));
    rmSync(this.caminho('pendente.json'), { force: true });
    return pr;
  }

  /** O fim do merge (ou o aviso de que ele não respondeu em 45 min); senão `null`. */
  resultadoDoMerge(): ResultadoDoMerge | null {
    if (existsSync(this.caminho('merge.json'))) {
      let r: ResultadoDoMerge | null = null;
      try {
        r = this.lerJson('merge.json') as ResultadoDoMerge;
      } catch {
        r = null;
      }
      rmSync(this.caminho('merge.json'), { force: true });
      rmSync(this.caminho('mergeando.json'), { force: true });
      return r && typeof r.pr === 'number' ? r : { quando: this.agora().toISOString(), status: 'falhou', pr: 0, motivo: 'o resultado do merge veio ilegível' };
    }
    if (!existsSync(this.caminho('mergeando.json'))) return null;
    let m: { pr?: number; desde?: string } = {};
    try {
      m = this.lerJson('mergeando.json') as typeof m;
    } catch {
      m = {};
    }
    const desde = m.desde ? new Date(m.desde).getTime() : 0;
    if (this.agora().getTime() - desde < ESPERA_DO_MERGE_MS) return null;
    rmSync(this.caminho('mergeando.json'), { force: true });
    return { quando: this.agora().toISOString(), status: 'falhou', pr: m.pr ?? 0, motivo: 'o merge não respondeu em 45 min' };
  }
}

/**
 * A mesma caixa, com o banco no lugar da pasta: é a que o robô usa quando roda num celular, longe
 * do Mac da revisão. Cada arquivo da pasta vira um recado de mesmo nome (sem o ".json").
 * A diferença está no "pode mergear": aqui o robô não roda script nenhum, só deixa o recado
 * 'pedido', que o Mac lê e atende.
 */
export class CaixaNoBanco {
  constructor(
    private readonly db: DB,
    private readonly agora: () => Date,
  ) {}

  private async ler<T>(nome: string): Promise<T | null> {
    const texto = await lerRecado(this.db, nome);
    if (texto === null) return null;
    try {
      return JSON.parse(texto) as T;
    } catch {
      return null;
    }
  }

  private gravar(nome: string, valor: unknown): Promise<void> {
    return gravarRecado(this.db, nome, JSON.stringify(valor), this.agora());
  }

  async novoResultado(): Promise<ResultadoDaRevisao | null> {
    const texto = await tirarRecado(this.db, 'resultado');
    if (texto === null) return null;
    let lido: unknown = null;
    try {
      lido = JSON.parse(texto);
    } catch {
      lido = null;
    }
    if (!valido(lido)) return { quando: this.agora().toISOString(), status: 'falhou', motivo: 'o resultado da revisão veio ilegível' };
    if (lido.status === 'pr') await this.gravar('pendente', lido);
    return lido;
  }

  devolverResultado(r: ResultadoDaRevisao): Promise<void> {
    return this.gravar('resultado', r);
  }

  devolverMerge(r: ResultadoDoMerge): Promise<void> {
    return this.gravar('merge', r);
  }

  /** O "pode mergear" chegou: o PR pendente vira o recado 'pedido' para o Mac; sem pendente, `null`. */
  async comecarMerge(): Promise<number | null> {
    const pendente = await this.ler<ResultadoDaRevisao>('pendente');
    if (!pendente) return null;
    await apagarRecado(this.db, 'pendente');
    if (typeof pendente.pr !== 'number') return null;
    const desde = this.agora().toISOString();
    await this.gravar('mergeando', { pr: pendente.pr, desde });
    await this.gravar('pedido', { pr: pendente.pr, desde });
    return pendente.pr;
  }

  async resultadoDoMerge(): Promise<ResultadoDoMerge | null> {
    const texto = await tirarRecado(this.db, 'merge');
    if (texto !== null) {
      const juntando = await this.ler<{ pr?: number }>('mergeando');
      await apagarRecado(this.db, 'mergeando');
      let r: ResultadoDoMerge | null = null;
      try {
        r = JSON.parse(texto) as ResultadoDoMerge;
      } catch {
        r = null;
      }
      // Não juntou: o "pode mergear" continua valendo para tentar de novo (se não chegou revisão mais nova).
      const pr = r?.pr ?? juntando?.pr;
      if (r?.status === 'falhou' && typeof pr === 'number' && pr > 0 && !/refeita/u.test(r.motivo ?? '') && (await lerRecado(this.db, 'pendente')) === null) {
        await this.gravar('pendente', { quando: this.agora().toISOString(), status: 'pr', pr, problemas: [] } satisfies ResultadoDaRevisao);
      }
      return r && typeof r.pr === 'number' ? r : { quando: this.agora().toISOString(), status: 'falhou', pr: 0, motivo: 'o resultado do merge veio ilegível' };
    }
    const m = await this.ler<{ pr?: number; desde?: string }>('mergeando');
    if (!m) return null;
    const desde = m.desde ? new Date(m.desde).getTime() : 0;
    if (this.agora().getTime() - desde < ESPERA_DO_MERGE_MS) return null;
    await apagarRecado(this.db, 'mergeando');
    await apagarRecado(this.db, 'pedido');
    return { quando: this.agora().toISOString(), status: 'falhou', pr: m.pr ?? 0, motivo: 'o merge não respondeu em 45 min' };
  }
}
