// A conversa sobre mensalistas com quem cuida deles (no privado): comandos, confirmações e as perguntas
// que o robô faz por conta própria. O banco guarda tudo; aqui ficam as regras de conversa e os textos.
import type { DB } from '@/db/client';
import { diaDoVencimento, interessadosDoMes, listaDoMesAberto, listaDoMesFechado } from './lista-mensalistas';
import { SEM_DATA, vencimentoDe, lerValor, mesDaVez, mesDeEntrada, mesSeguinte, primeiraQuarta, reais } from '@/domain/mensalidade';
import { acharJogador, normalizarNome, sugerirNome } from '@/domain/nome';
import { dataDe, diaMes, inicioJogo, MAX_MENSALISTAS, nomeDoMes, prazoMensalista, proximaQuarta } from '@/domain/tempo';
import { listarJogadores } from '@/server/jogadores';
import * as M from '@/server/mensalidades';
import { idDaPeladaDaData } from '@/server/pelada';
import { gravarRecado, lerRecado } from '@/server/ponte-do-robo';
import { agendar, lerAgendados, lerQuando, quandoEmTexto, tirarAgendados } from './agendados';
import { juntarNomes } from './foto';
import { interpretarMensalistas, lerData, lerDeQuem, lerAcrescimo, lerResposta, querVer, agoraNao, lerPrazo, lerRespostaDaLista, naoEntendeu, numeroDoMes, valorSolto, querOsComandos, AJUDA_MENSALISTAS, COMO_FUNCIONA, UM_EXEMPLO, type Pedido, type RespostaLida } from './mensalistas-comandos';

type Pessoa = { jogadorId: number; nome: string };

/** O que o robô vai fazer quando vier o "sim" (guardado no banco, já com os ids). */
export type Acao =
  | { acao: 'abrir'; mes: string; fora: Pessoa[]; vence?: string; quem?: string; visto?: boolean; extra?: string }
  /** Combinando a data limite antes de abrir (e avisar o grupo). */
  | { acao: 'prazo'; mes: string; fora: Pessoa[]; quem: string }
  /** `visto`: quem manda na pelada já viu e aprovou o que vai ao grupo; `extra`: uma frase a mais. */
  | { acao: 'lembrar' | 'divulgar'; mes: string; visto?: boolean; extra?: string }
  | { acao: 'aviso'; partes: string[]; visto?: boolean; extra?: string }
  | { acao: 'agendar'; oque: 'lembrar' | 'divulgar' | 'aviso'; em: string; partes?: string[]; visto?: boolean; extra?: string }
  | { acao: 'lembrete_marcado'; mes: string; dia: string; hora: number }
  | { acao: 'pagou' | 'nao_pagou' | 'dispensa'; mes: string; pessoas: Pessoa[] }
  /** `pago`: entra já com o mês pago (pagou a mensalidade sem estar na lista). */
  | { acao: 'botar'; mes: string; pessoas: Pessoa[]; pago?: boolean }
  | { acao: 'tirar'; mes: string; pessoas: Pessoa[]; porNaoPagar: boolean; presenca?: 'joga' | 'nao_joga' }
  | { acao: 'trocar'; mes: string; sai: Pessoa; entra: Pessoa; presenca?: 'joga' | 'nao_joga' }
  /** Vários pedidos na mesma mensagem: um "sim" só. */
  | { acao: 'varias'; acoes: Acao[] }
  | { acao: 'comandos' }
  /** Esperando o valor da mensalidade para seguir (abrir o mês). */
  | { acao: 'valor'; mes: string; fora: Pessoa[]; vence?: string; abrir: boolean; recebedor?: string }
  /** Um pedido que ficou faltando um pedaço (qual Caio, qual mês, até quando): a resposta completa e segue. */
  | { acao: 'completar'; pedido: Pedido; falta: 'nome' | 'divida' | 'mes' | 'ate'; errado?: string; sugestao?: string }
  | { acao: 'lista'; mes: string; quarta: string }
  | { acao: 'desfazer'; id: number }
  | { acao: 'de_quem'; mes: string; comprovante: number };

/** `grupo`: a mesma pergunta feita aos dois; quem responde primeiro vale. */
export type Pergunta = { acao: Acao; texto: string; grupo: string | null; ate: string; /** Um próximo passo que o robô ofereceu: não segura as perguntas do mês. */ oferta?: boolean; /** Onde a pergunta foi feita (`Gestor.local`). */ local?: string };

/** `local`: a conversa de onde fala ('' quando cada um tem a sua). Com o grupo de organização, a pergunta é uma só, e vale onde foi feita. */
export type Gestor = { indice: number; nome: string; local?: string };

export type Dependencias = {
  db: DB;
  /** Quantos cuidam dos mensalistas (as posições 0..n-1). */
  gestores: number;
  /** Qual deles é o dono da pelada (quem decide se a lista sai); sem dizer, o último. */
  dono?: number;
  /** O grupo de organização, se está valendo: o `local` dele; os avisos vão para lá, uma vez só. */
  org?: () => string | null;
  pixChave: string | null;
  /** Manda no grupo, em mensagens curtas (lança se não saiu). */
  enviarGrupo: (partes: string[]) => Promise<void>;
  /** Manda no privado de quem cuida (lança se não saiu). */
  enviarGestor: (indice: number, partes: string[], op?: { esperar?: boolean }) => Promise<void>;
  /** Quem não pagou e jogou na primeira quarta entra na cobrança dos diaristas. */
  /** `false`: a cobrança daquela noite já deu lugar a outra. */
  cobrarDiaria: (data: string, pessoas: Pessoa[]) => boolean;
  naoCobrarDiaria: (data: string, ids: number[]) => void;
  /** A diária aberta da pessoa: se deve, se pagou, ou `null` se não tem. */
  diariaDe: (nome: string) => { nome: string; situacao: 'falta' | 'paga' } | null;
  marcarDiaria: (nome: string, now: Date) => string;
  log: (linha: string) => void;
  rng?: () => number;
};

const VALIDADE_COMANDO_MS = 30 * 60_000;
const mesCurto = (mes: string) => nomeDoMes(mes).split(' ')[0];
const nomes = (ps: { nome: string }[]) => juntarNomes(ps.map((p) => p.nome));
const plural = (n: number, um: string, varios: string) => (n === 1 ? um : varios);

/** Quem deve: aberta e sem pausa valendo hoje. */
export const devedores = (m: M.MesAberto) => m.itens.filter((i) => i.situacao === 'aberta');
export const cobraveis = (m: M.MesAberto, now: Date) => devedores(m).filter((i) => !i.pausadaAte || i.pausadaAte < dataDe(now));
const pagos = (m: M.MesAberto) => m.itens.filter((i) => i.situacao === 'paga');
const soma = (l: { valorCentavos: number }[]) => l.reduce((s, i) => s + i.valorCentavos, 0);

/** Como está o mês, em mensagens curtas (como alguém contaria no WhatsApp). */
export function partesDaSituacao(m: M.MesAberto): string[] {
  const pg = pagos(m);
  const dv = devedores(m);
  const de = (x: M.Situacao) => m.itens.filter((i) => i.situacao === x);
  const partes = [pg.length ? `Da mensalidade de ${mesCurto(m.mes)} já ${plural(pg.length, 'pagou', 'pagaram')} ${pg.length}: ${nomes(pg)}` : `Da mensalidade de ${mesCurto(m.mes)} ninguém pagou ainda`];
  partes.push(dv.length ? `${plural(dv.length, 'Falta', 'Faltam')} ${nomes(dv)}` : 'Não falta ninguém');
  if (de('dispensada').length) partes.push(`${nomes(de('dispensada'))} não ${plural(de('dispensada').length, 'paga', 'pagam')} esse mês`);
  if (de('retirada').length) partes.push(`${nomes(de('retirada'))} ${plural(de('retirada').length, 'saiu', 'saíram')} da lista sem pagar`);
  partes.push(`Entrou ${reais(soma(pg))} de ${reais(soma(pg) + soma(dv))}`);
  return partes;
}

/** A chamada que fecha a cobrança dos mensalistas no grupo (pedido dos organizadores). */
export const chamadaDoMes = (mes: string) => `Galera, vamos garantir o horário da nossa pelada nesse mês de ${mesCurto(mes)}`;

/** Os mensalistas do mês no grupo: a lista (quem pagou ✅, quem falta ⏳, o valor e o prazo), o Pix, o comprovante e a chamada. */
export function partesDaDivulgacao(m: M.MesAberto, chave: string | null, now: Date, interessados: string[] = []): string[] {
  const lista = listaDoMesAberto(m, interessados, now);
  return devedores(m).length ? [lista, ...(chave ? [`${reais(m.valorCentavos)} no Pix ${chave}`] : []), 'Quando pagar, manda o comprovante aqui', chamadaDoMes(m.mes)] : [lista];
}

export function partesDaAbertura(m: M.MesAberto, chave: string | null, now: Date, interessados: string[] = []): string[] {
  return [`Pessoal, abriu a mensalidade de ${mesCurto(m.mes)}`, listaDoMesAberto(m, interessados, now), ...(chave ? [`${reais(m.valorCentavos)} no Pix ${chave}`] : []), 'Quando pagar, manda o comprovante aqui'];
}

export function partesDoLembrete(m: M.MesAberto, faltam: Pessoa[], chave: string | null, now: Date): string[] {
  const hoje = dataDe(now);
  const prazo = m.vencimento === SEM_DATA ? 'Ainda dá tempo' : hoje === m.vencimento ? 'Hoje é o último dia' : hoje < m.vencimento ? `Vai até ${diaDoVencimento(m)}` : `Venceu dia ${diaMes(m.vencimento)}`;
  return [
    `Da mensalidade de ${mesCurto(m.mes)} ${plural(faltam.length, 'falta', 'faltam')} ${nomes(faltam)}`,
    `${prazo}, ${reais(m.valorCentavos)}${chave ? ` no Pix ${chave}` : ''}`,
    'Manda o comprovante aqui quando pagar',
  ];
}

/** "quarta, 02/12", "dia 10/12" ou "sem data". */
const diaCurto = (d: string, mes: string) => (d === SEM_DATA ? 'sem data' : d === primeiraQuarta(mes) ? `quarta, ${diaMes(d)}` : `dia ${diaMes(d)}`);

export const APRESENTACAO = [
  'Fala, tudo certo? Tô de volta',
  'Aprendi umas coisas novas, te conto rapidinho',
  'No grupo nem precisa mais me marcar, é só começar com Bald ou Baldinho',
  'E agora eu cuido dos mensalistas',
  'Aviso quem pagou e quem falta, lembro o pessoal no grupo e leio os comprovantes',
  'Quem não pagar e jogar a primeira do mês entra como diarista',
  'Não tiro ninguém da lista sem o sim de um de vocês, e dá pra desfazer',
  'Quer que eu te mande os comandos?',
];

/** A apresentação já conta as novidades até este dia (as seções do NOVIDADES.md). */
export const DIA_DA_APRESENTACAO = '2026-11-30';

/** O que mudou numa atualização: até 5 mensagens curtas. */
export function partesDasNovidades(linhas: string[]): string[] {
  const soltas = linhas.map((l) => l.trim().replace(/\.$/, '')).filter(Boolean);
  const cabe = soltas.length <= 4 ? soltas : [...soltas.slice(0, 3), 'O resto tá no app, em Ajustes'];
  return cabe.length ? ['Me atualizei, te conto o que mudou', ...cabe] : [];
}

export const TEXTO_SO_GESTOR = 'Isso é com quem cuida dos mensalistas';
export const TEXTO_PERGUNTE_DE_NOVO = 'Não peguei, é sim ou não?';

/** Pedidos que podem vir juntos na mesma mensagem. */
const JUNTAVEIS = new Set<Acao['acao']>(['tirar', 'botar', 'trocar', 'pagou', 'nao_pagou', 'dispensa']);

/** Perguntas que esperam um dado, e não um sim ou não. */
const ESPERAM_DADO = new Set<Acao['acao']>(['lista', 'prazo', 'valor', 'completar']);
/** De quanto em quanto tempo o robô volta a oferecer o lembrete no grupo à mesma pessoa. */
const ENTRE_OFERTAS_MS = 2 * 3_600_000;

/** O que vai ao grupo e passa antes por quem manda na pelada. */
const VAO_AO_GRUPO = new Set<Acao['acao']>(['abrir', 'lembrar', 'divulgar', 'aviso', 'agendar']);
type Envio = Extract<Acao, { acao: 'lembrar' | 'divulgar' | 'aviso' }>;
const ehEnvio = (a: Acao): a is Envio => a.acao === 'lembrar' || a.acao === 'divulgar' || a.acao === 'aviso';
/** O texto livre de um envio: as partes do aviso, ou o "e falando…" da lista e do lembrete. */
const textoLivre = (a: Envio): string[] => [...(a.acao === 'aviso' ? a.partes : []), ...(a.extra ? a.extra.split('\n') : [])].filter((x) => x.trim());
/**
 * Dois envios ao grupo pedidos na mesma mensagem viram um só (02/12: cada prévia apagava a anterior).
 * A lista dos mensalistas engole o resto (ela já diz quem falta, então o lembrete sai); o lembrete engole
 * o aviso; dois avisos se somam. O texto livre vira o "e falando…" de quem ficou.
 */
export function juntarEnvios(a: Envio, b: Envio): Envio {
  const visto = b.visto ?? a.visto;
  const extra = (base: Envio, outro: Envio) => {
    const linhas = [...(base.extra ? base.extra.split('\n') : []), ...textoLivre(outro)];
    return linhas.length ? { extra: [...new Set(linhas)].join('\n') } : {};
  };
  const com = (x: Envio) => ({ ...x, ...(visto ? { visto } : {}) });
  if (a.acao === 'aviso' && b.acao === 'aviso') return com({ acao: 'aviso', partes: [...new Set([...a.partes, ...b.partes])], ...(a.extra || b.extra ? { extra: [a.extra, b.extra].filter(Boolean).join('\n') } : {}) });
  for (const tipo of ['divulgar', 'lembrar'] as const) {
    const base = b.acao === tipo ? b : a.acao === tipo ? a : null;
    if (base) {
      const outro = base === b ? a : b;
      // Lista e lembrete do mesmo tipo: fica o último, com o texto livre dos dois.
      return com({ ...base, ...extra(base, outro) } as Envio);
    }
  }
  return com(b);
}
/** Sem acento, caixa e pontuação: para não mandar duas vezes a mesma frase na mesma mensagem. */
const chaveDaFrase = (t: string) => t.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const semRepetir = (partes: string[], extra: string[]) => {
  const ja = new Set(partes.map(chaveDaFrase));
  return extra.filter((x) => {
    const k = chaveDaFrase(x);
    if (!k || ja.has(k)) return false;
    ja.add(k);
    return true;
  });
};
/** Depois de tantos "certo" seguidos do mesmo tipo, o robô não pergunta mais. */
export const APRENDE_COM = 3;
type Previas = Record<string, { seguidas: number; direto?: boolean }>;
const PREVIAS = 'previas-do-grupo';

const naoAchei = (texto: string, candidatos: Pessoa[]) => {
  const s = sugerirNome(texto, candidatos);
  return s ? `Não achei "${texto}". Você quis dizer ${s.nome}?` : `Não achei "${texto}"`;
};

export type Novidades = { dia: string; linhas: string[] };

export class Mensalistas {
  /** Quem fez a última mudança por aqui (o "desfaz" sozinho vale para ela até mexerem na lista da semana). */
  private desfazDe = new Set<number>();
  /** Por que a última mensagem ao grupo não saiu. */
  private ultimaFalhaNoGrupo = '';

  /** Quantas perguntas já fiz a cada um, e a quem a última coisa que eu disse foi uma pergunta minha. */
  private perguntas = new Map<number, number>();
  private ultimaFoiPergunta = new Map<number, string>();
  /** A quem foi a última pergunta (no grupo de organização, o mesmo índice é de todos). */
  private perguntadoA = new Map<number, string>();

  /** O nome que não deu para resolver no pedido de agora. */
  private duvidaDeNome: { errado: string; sugestao?: string } | null = null;
  /** O que faltou no pedido de agora, se não foi o nome. */
  private faltou: 'divida' | 'mes' | 'ate' | null = null;
  /** Como a resposta de agora termina: oferece o próximo passo, só diz o que esperar, ou acaba aí. */
  private fim: 'passo' | 'espera' | null = null;
  /** De que mensagem veio a última pergunta de confirmação. */
  private perguntadaEm = new Map<number, number>();
  /** Quem acabou de aprovar pela terceira vez seguida. */
  private aprendeu = new Set<number>();
  private ofereciLembrar = new Map<number, number>();
  /** Perguntas já retomadas depois de outro assunto (uma vez cada). */
  private retomadas = new Map<number, string>();

  /** Quantas vezes disseram "sim" a quem pediu um valor (a frase muda). */
  private semValor = new Map<number, number>();
  /** Quando expliquei os comandos a cada um (para quem responde que não entendeu). */
  private explicou = new Map<number, number>();

  constructor(private readonly d: Dependencias) {}

  private get org(): string | null {
    return this.d.org?.() ?? null;
  }

  private marcarPergunta(indice: number, local = this.org ?? ''): void {
    this.perguntas.set(indice, (this.perguntas.get(indice) ?? 0) + 1);
    this.ultimaFoiPergunta.set(indice, local);
  }

  private noAviso(): { local?: string } {
    return this.org ? { local: this.org } : {};
  }

  /** A última coisa que eu disse nesta conversa foi uma pergunta minha. */
  private daVez(g: Gestor): boolean {
    return this.ultimaFoiPergunta.get(g.indice) === (g.local ?? '');
  }

  /** Antes de tratar uma mensagem; o número volta em `respondeu`. */
  quantasPerguntas(indice: number): number {
    return this.perguntas.get(indice) ?? 0;
  }

  /**
   * Respondi a esta pessoa: se não foi com uma pergunta nova, um "sim" solto já não é para a antiga.
   * No grupo de organização a pergunta é de todos: responder outro organizador, de outro assunto, não tira a vez de quem pediu.
   */
  respondeu(indice: number, antes: number, local = '', quem?: string): void {
    if (this.quantasPerguntas(indice) !== antes) {
      if (quem) this.perguntadoA.set(indice, quem);
      else this.perguntadoA.delete(indice);
      return;
    }
    const outro = !!quem && !!this.perguntadoA.get(indice) && this.perguntadoA.get(indice) !== quem;
    if (this.ultimaFoiPergunta.get(indice) === local && !outro) this.ultimaFoiPergunta.delete(indice);
  }

  /** O robô mandou outra coisa no privado dos organizadores (times, bateria, Pix). */
  falouOutraCoisa(): void {
    this.ultimaFoiPergunta.clear();
  }

  /** A pessoa mexeu na lista da semana: o "desfaz" sozinho volta a ser da lista. */
  mexeuNaLista(indice: number): void {
    this.desfazDe.delete(indice);
  }

  // ---- Entrada -------------------------------------------------------------------

  /** Mensagem no privado de quem cuida: as partes da resposta, ou `null` se não é sobre mensalistas. */
  async tratar(texto: string, g: Gestor, now: Date, op: { temTimes?: boolean } = {}): Promise<string[] | null> {
    const antes = this.quantasPerguntas(g.indice);
    this.fim = null;
    const r = await this.tratarSemConduzir(texto, g, now, op);
    return r && this.conduzir(r, g, now, antes);
  }

  private async tratarSemConduzir(texto: string, g: Gestor, now: Date, op: { temTimes?: boolean }): Promise<string[] | null> {
    const p = await this.perguntaAberta(g.indice, now);
    // Pedindo "os comandos" com todas as letras, vale mesmo depois de outro assunto.
    if (p?.acao.acao === 'comandos' && querOsComandos(texto) && (/comandos/iu.test(texto) || (this.daVez(g) && !op.temTimes))) {
      return this.responder(p, { tipo: 'sim' }, g, now);
    }
    // "Não quero mexer nisso agora": larga o assunto, sem insistir.
    if (p && this.daVez(g) && ['valor', 'prazo', 'abrir', 'completar'].includes(p.acao.acao) && !p.grupo && agoraNao(texto)) {
      await M.apagarPergunta(this.d.db, String(g.indice));
      return ['Beleza, sem pressa', p.acao.acao === 'completar' ? 'Quando quiser é só falar' : 'Quando quiser abrir é só falar *abre a mensalidade*'];
    }
    // Vendo o que vai ao grupo: mostra o texto, ou acrescenta uma frase.
    if (p && VAO_AO_GRUPO.has(p.acao.acao) && this.daVez(g) && !op.temTimes) {
      if (querVer(texto)) {
        this.marcarPergunta(g.indice, g.local ?? '');
        return [...(await this.textoDoGrupo(p.acao, now)), 'Envio assim?'];
      }
      const mais = lerAcrescimo(texto);
      if (mais && p.acao.acao !== 'abrir') {
        await this.esquecerPrevia(this.tipoDaPrevia(p.acao), now);
        return this.confirmar({ ...p.acao, extra: [('extra' in p.acao && p.acao.extra) || '', mais].filter(Boolean).join('\n') } as Acao, g, now, undefined, p.grupo);
      }
    }
    // Mudou o valor na hora de confirmar ("n, deixa 44"): vale o novo, e a pergunta volta com ele.
    if (p?.acao.acao === 'abrir' && this.daVez(g)) {
      const v = valorSolto(texto);
      if (v && lerValor(v) !== null) {
        const a = p.acao;
        await M.definirValor(this.d.db, lerValor(v)!, now);
        return [`Anotei, ${reais(lerValor(v)!)} por mês`, ...(await this.confirmar(a, g, now, undefined, p.grupo))];
      }
    }
    // Um "sim" para uma pergunta que pede um dado: repete o que falta, em vez de virar outro assunto.
    if (p && (p.acao.acao === 'valor' || p.acao.acao === 'completar') && this.daVez(g) && !op.temTimes && lerResposta(texto)?.tipo === 'sim' && !(p.acao.acao === 'completar' && p.acao.sugestao)) {
      this.marcarPergunta(g.indice, g.local ?? '');
      const vezes = (this.semValor.get(g.indice) ?? 0) + 1;
      this.semValor.set(g.indice, vezes);
      if (p.acao.acao !== 'valor') return [p.texto];
      return [vezes % 2 ? `Só falta o valor: quanto fica a mensalidade de ${mesCurto(p.acao.mes)}?` : 'Me manda só o número, tipo 44'];
    }
    if (p?.acao.acao === 'completar' && this.daVez(g)) {
      const novo = await this.completar(p.acao, texto, now);
      if (novo) {
        await M.apagarPergunta(this.d.db, String(g.indice));
        return this.executarSemConduzir(novo, g, now);
      }
      if (lerResposta(texto)?.tipo === 'nao') {
        await M.apagarPergunta(this.d.db, String(g.indice));
        return ['Beleza, deixa pra lá'];
      }
    }
    if (p?.acao.acao === 'valor') {
      const daVez = this.daVez(g);
      const v = lerValor(valorSolto(texto) ?? texto);
      if (daVez && v !== null) return this.executarSemConduzir({ tipo: 'valor', valor: String(v / 100).replace('.', ',') }, g, now);
      if (daVez && lerResposta(texto)?.tipo === 'nao') {
        await M.apagarPergunta(this.d.db, String(g.indice));
        return ['Beleza, quando quiser a gente vê isso'];
      }
    }
    if (p?.acao.acao === 'prazo') {
      const daVez = this.daVez(g);
      const t = normalizarNome(texto).replace(/[.!]+$/u, '').trim();
      const r = lerResposta(texto);
      const quando = lerPrazo(texto, now) ?? (daVez && (r?.tipo === 'sim' || /^(?:essa|isso|quarta mesmo)/u.test(t)) ? vencimentoDe(p.acao.mes, now) : null);
      if (quando && (daVez || /data|prazo|limite/iu.test(texto))) return this.abrirCom(p.acao, quando, g, now);
      if (daVez && r?.tipo === 'nao') return this.confirmar({ ...p.acao }, g, now, 'Então qual data eu coloco? Pode ser um dia (*dia 10*, *sexta*) ou *sem data*', null);
    }
    if (p?.acao.acao === 'lista') {
      const r = lerRespostaDaLista(texto);
      const daLista = /lista/iu.test(texto);
      if (r && (this.daVez(g) || daLista) && !(op.temTimes && !daLista) && !interpretarMensalistas(texto)) return this.decidirLista(p.acao.mes, p.acao.quarta, r, g, now);
      if (!r && this.daVez(g) && lerResposta(texto)?.tipo === 'sim') {
        this.marcarPergunta(g.indice, g.local ?? '');
        return ['Sim pra qual? Solto a lista *agora* ou *espero*?'];
      }
    }
    // Um "sim" solto em outra conversa, com uma pergunta que pede um dado: diz qual é e onde está.
    if (p && ESPERAM_DADO.has(p.acao.acao) && (p.local ?? '') !== (g.local ?? '') && /^(?:sim|nao|s|n|pode|ok|certo)$/u.test(normalizarNome(texto).replace(/[.!]+$/u, '').trim())) {
      return [p.local === this.org && this.org ? 'Tenho uma pergunta aberta lá no grupo' : 'Tenho uma pergunta aberta no privado', p.texto];
    }
    const explicadoHa = now.getTime() - (this.explicou.get(g.indice) ?? 0);
    if (explicadoHa < 30 * 60_000 && naoEntendeu(texto) && !interpretarMensalistas(texto)) {
      this.explicou.delete(g.indice);
      return UM_EXEMPLO;
    }
    if (p && !ESPERAM_DADO.has(p.acao.acao)) {
      const t = normalizarNome(texto).replace(/[.!]+$/u, '').trim();
      const explicito = /^(?:sim|nao) mensalidade$/.test(t);
      const daVez = this.daVez(g);
      if (p.acao.acao === 'de_quem') {
        const quem = lerDeQuem(texto);
        const m = await M.lerMes(this.d.db, p.acao.mes);
        // Um nome solto ou um "não" só valem logo depois da pergunta; "é do Caio" e "ignora", a qualquer hora.
        const claro = quem === 'nenhum' ? t !== 'nao' : /^(?:é|eh|foi|esse é)\s/iu.test(texto.trim());
        if (quem && (daVez || claro) && (quem === 'nenhum' || this.achar(quem.nome, m?.itens ?? []))) return this.responderDeQuem(p.acao, quem, g, now);
      } else {
        const r = lerResposta(texto);
        if (r) {
          // Com times esperando o voto (ou para mandar), um "sim" solto serviria para os dois.
          if (op.temTimes && !explicito && (r.tipo === 'sim' || r.tipo === 'nao')) {
            return ['Tenho duas coisas esperando a sua resposta', 'É pros times ou pra mensalidade? Responde *sim times* ou *sim mensalidade*'];
          }
          if (daVez || explicito) return this.responder(p, r, g, now);
          // Já falamos de outra coisa: "show" pode ser só um agradecimento; um "sim" merece confirmar do que se trata.
          if (t === 'sim' || t === 'nao' || r.tipo === 'sim_menos' || r.tipo === 'sim_so') {
            this.marcarPergunta(g.indice, g.local ?? '');
            // Perguntei em outra conversa: passa a valer aqui, mas só depois de a pessoa ver do que se trata.
            if ((p.local ?? '') !== (g.local ?? '')) {
              await M.guardarPergunta(this.d.db, String(g.indice), JSON.stringify({ ...p, local: g.local ?? '' } satisfies Pergunta), now);
              return [p.local === this.org && this.org ? 'Tenho uma pergunta aberta lá no grupo' : 'Tenho uma pergunta aberta no privado', `${p.acao.acao === 'lembrar' ? await this.frase(p.acao, now) : p.texto}`, 'É sobre isso?'];
            }
            return [`É sobre isso? ${p.acao.acao === 'lembrar' ? await this.frase(p.acao, now) : p.texto}`, 'Responde *sim mensalidade* ou *não mensalidade*'];
          }
        }
      }
    }
    if (normalizarNome(texto).replace(/[.!]+$/u, '').trim() === 'desfaz' && this.desfazDe.has(g.indice)) return this.executarSemConduzir({ tipo: 'desfazer' }, g, now);
    const pedido = interpretarMensalistas(texto);
    if (!pedido) return null;
    // "Caio pagou" sem cobrança de mês aberta continua sendo a diária (caminho de sempre).
    if ((pedido.tipo === 'pagou' || pedido.tipo === 'nao_pagou') && !pedido.certo && !(await this.mesesComCobranca(now)).length) return null;
    return this.executarSemConduzir(pedido, g, now);
  }

  /** O mês da vez e o anterior, se a cobrança deles foi aberta. */
  private async mesesComCobranca(now: Date): Promise<M.MesAberto[]> {
    const atual = mesDaVez(now);
    const [a, m] = atual.split('-').map(Number);
    const anterior = m === 1 ? `${a - 1}-12` : `${a}-${String(m - 1).padStart(2, '0')}`;
    const l = await Promise.all([M.lerMes(this.d.db, atual), M.lerMes(this.d.db, anterior)]);
    return l.filter((x): x is M.MesAberto => !!x);
  }

  /** Alguém do grupo quer sair dos mensalistas: a própria pessoa sai na hora (se não pagou); a presença na pelada é outra conversa. */
  async querSairPeloNome(nome: string, presenca: 'joga' | 'nao_joga' | null, now: Date, pedidoPor: string | null = null): Promise<string> {
    const mes = mesDaVez(now);
    const r = this.resolver([nome], await M.nomesDosMensalistas(this.d.db, mes));
    if (typeof r === 'string') return pedidoPor ? `Não achei ${nome} nos mensalistas desse mês` : 'Tu não tá na lista de mensalistas desse mês';
    const p = r[0];
    // Por conta própria, e sem dinheiro no meio: sai na hora, e a organização fica sabendo. Quem já pagou, eles decidem.
    const mesAberto = await M.lerMes(this.d.db, mes);
    if (!pedidoPor && mesAberto?.itens.find((i) => i.jogadorId === p.jogadorId)?.situacao !== 'paga') {
      try {
        await M.tirarMensalistas(this.d.db, mes, [p.jogadorId], { quem: p.nome, descricao: `tirar ${p.nome} dos mensalistas (pedido da própria pessoa)`, now });
        const extra = await this.presencaDe([p], mes, presenca ?? undefined, now);
        await this.recado([`${p.nome} saiu dos mensalistas de ${mesCurto(mes)}, pediu lá no grupo`], now);
        return [`Beleza ${p.nome}, te tirei dos mensalistas de ${mesCurto(mes)}`, ...extra].join('\n\n');
      } catch (e) {
        // Não deu para tirar (é a última pessoa do mês): quem cuida decide.
        if (!(e instanceof M.ErroMensalidade)) throw e;
      }
    }
    const joga = presenca === 'joga' ? ' e vai jogar quarta como diarista' : presenca === 'nao_joga' ? ' e também não joga quarta' : '';
    // Já perguntei dessa pessoa e ninguém respondeu ainda: não repete.
    for (let i = 0; i < this.d.gestores; i++) {
      const q = await this.perguntaAberta(i, now);
      if (q?.acao.acao === 'tirar' && q.acao.pessoas.some((x) => x.jogadorId === p.jogadorId)) return pedidoPor ? 'Já perguntei isso pro pessoal, tô esperando' : `Já falei com o pessoal da mensalidade, ${p.nome}, tô esperando responderem`;
    }
    const partes = [pedidoPor ? `${pedidoPor} pediu no grupo pra tirar ${p.nome} dos mensalistas de ${mesCurto(mes)}${joga}` : `${p.nome} disse no grupo que quer sair dos mensalistas de ${mesCurto(mes)}${joga}`];
    const ok = await this.perguntarATodos({ acao: 'tirar', mes, pessoas: [p], porNaoPagar: false, ...(presenca ? { presenca } : {}) }, [...partes, 'Posso tirar?'], `tirar ${p.nome} dos mensalistas${joga}`, now, 20).catch(() => false);
    if (!ok) await this.recado([...partes, `Se for isso, manda *tira ${p.nome} dos mensalistas*`], now);
    if (pedidoPor) return 'Beleza, perguntei pro pessoal da organização';
    return presenca === 'joga' ? `Beleza ${p.nome}, vou falar com o pessoal da mensalidade, e na quarta tu segue na lista` : `Beleza ${p.nome}, vou falar com o pessoal da mensalidade`;
  }

  /** A pergunta aberta, em texto (a IA recebe como contexto). */
  async textoDaPergunta(indice: number, now: Date): Promise<string | null> {
    return (await this.perguntaAberta(indice, now))?.texto ?? null;
  }

  /** Resposta que a IA entendeu. O que tira gente da lista, com exceções ou fora da hora, é mostrado de novo antes. */
  async responderPelaIA(resposta: 'sim' | 'nao', op: { exceto?: string[]; somente?: string[] }, g: Gestor, now: Date): Promise<string[]> {
    const antes = this.quantasPerguntas(g.indice);
    this.fim = null;
    return this.conduzir(await this.responderPelaIASemConduzir(resposta, op, g, now), g, now, antes);
  }

  private async responderPelaIASemConduzir(resposta: 'sim' | 'nao', op: { exceto?: string[]; somente?: string[] }, g: Gestor, now: Date): Promise<string[]> {
    const p = await this.perguntaAberta(g.indice, now);
    if (!p) return ['Não tenho nenhuma pergunta de mensalidade esperando você'];
    if (p.acao.acao === 'de_quem') return ['Me diz só o nome: de quem é o comprovante?'];
    if (p.acao.acao === 'completar') return ['Me diz só o que faltou: qual é?'];
    if (p.acao.acao === 'valor') return ['Me diz só o valor da mensalidade, tipo *44*'];
    if (p.acao.acao === 'prazo') return ['Me diz só a data: um dia (*dia 10*, *sexta*) ou *sem data*'];
    if (p.acao.acao === 'lista') return ['Me diz só: solto a lista *agora* ou *espero*?'];
    if (resposta === 'nao') return this.responder(p, { tipo: 'nao' }, g, now);
    if (op.exceto?.length && op.somente?.length) return [TEXTO_PERGUNTE_DE_NOVO];
    const r: RespostaLida = op.somente?.length ? { tipo: 'sim_so', nomes: op.somente } : op.exceto?.length ? { tipo: 'sim_menos', nomes: op.exceto } : { tipo: 'sim' };
    if (r.tipo === 'sim' && !this.daVez(g)) return this.confirmar(p.acao, g, now, p.acao.acao === 'lembrar' ? await this.frase(p.acao, now) : p.texto, p.grupo);
    return this.responder(p, r, g, now);
  }

  private async perguntaAberta(indice: number, now: Date): Promise<Pergunta | null> {
    const l = await M.lerPergunta(this.d.db, String(indice));
    if (!l) return null;
    const p = JSON.parse(l.dados) as Pergunta;
    return now < new Date(p.ate) ? p : null;
  }

  // ---- Pessoas -------------------------------------------------------------------

  /** Nome inteiro ou começo do nome. Nada mais solto: "Caio nunca" não é o Caio. */
  private achar<T extends Pessoa>(texto: string, candidatos: T[]): T | { varios: T[] } | null {
    const a = acharJogador(texto, candidatos);
    if (!a) return null;
    return 'jogador' in a ? a.jogador : a;
  }

  /** O jogador cadastrado com esse nome, se só um combina. */
  private async jogadorUnico(texto: string): Promise<Pessoa | null> {
    const r = this.achar(texto, await this.todos());
    return r && !('varios' in r) ? r : null;
  }

  private async todos(): Promise<Pessoa[]> {
    return (await listarJogadores(this.d.db, { incluirInativos: false })).map((j) => ({ jogadorId: j.id, nome: j.nome }));
  }

  /** Todos os nomes pedidos, ou o texto do que deu errado (nada é feito pela metade). */
  private resolver(pedidos: string[], candidatos: Pessoa[]): Pessoa[] | string {
    const achados: Pessoa[] = [];
    for (const t of pedidos) {
      const r = this.achar(t, candidatos);
      if (!r) {
        const s = sugerirNome(t, candidatos);
        this.duvidaDeNome = { errado: t, ...(s ? { sugestao: s.nome } : {}) };
        return s ? naoAchei(t, candidatos) : `${naoAchei(t, candidatos)} Como é o nome da pessoa no site?`;
      }
      if ('varios' in r) this.duvidaDeNome = { errado: t };
      if ('varios' in r) return `Tem ${nomes(r.varios)}, ${r.varios.length === 2 ? 'qual dos dois' : 'qual deles'}?`;
      if (!achados.some((a) => a.jogadorId === r.jogadorId)) achados.push({ jogadorId: r.jogadorId, nome: r.nome });
    }
    return achados;
  }

  // ---- Pedidos -------------------------------------------------------------------

  /** Um pedido (do comando escrito ou da IA). */
  async executar(pedido: Pedido, g: Gestor, now: Date, op: { confirmar?: boolean } = {}): Promise<string[]> {
    const antes = this.quantasPerguntas(g.indice);
    this.fim = null;
    return this.conduzir(await this.executarSemConduzir(pedido, g, now, op), g, now, antes);
  }

  private async executarSemConduzir(pedido: Pedido, g: Gestor, now: Date, op: { confirmar?: boolean } = {}): Promise<string[]> {
    this.duvidaDeNome = null;
    this.faltou = null;
    try {
      const r = await this.fazer(pedido, g, now, op.confirmar === true);
      // Faltou um pedaço: guarda o pedido, para a resposta ("o Lima", "dezembro", "sexta") completar.
      const nome = this.duvidaDeNome as { errado: string; sugestao?: string } | null;
      const falta = nome ? ('nome' as const) : (this.faltou as 'divida' | 'mes' | 'ate' | null);
      if (falta) {
        const a: Acao = { acao: 'completar', pedido, falta, ...(nome ? { errado: nome.errado, ...(nome.sugestao ? { sugestao: nome.sugestao } : {}) } : {}) };
        this.marcarPergunta(g.indice, g.local ?? '');
        await M.guardarPergunta(this.d.db, String(g.indice), JSON.stringify({ acao: a, texto: r.join(' '), grupo: null, ate: new Date(now.getTime() + VALIDADE_COMANDO_MS).toISOString(), ...(g.local ? { local: g.local } : {}) } satisfies Pergunta), now);
      }
      return r;
    } catch (e) {
      if (e instanceof M.ErroMensalidade) return [e.message];
      throw e;
    }
  }

  private async fazer(pedido: Pedido, g: Gestor, now: Date, confirmar: boolean): Promise<string[]> {
    const { db } = this.d;
    const mes = mesDaVez(now);
    await M.sincronizarMes(db, mes, now);
    const aberto = await M.lerMes(db, mes);
    if (['mensalistas', 'quem_falta', 'total', 'valor', 'recebedor', 'prazo', 'pausar', 'nao_pagou', 'pagou', 'botar'].includes(pedido.tipo)) this.fim = 'passo';
    const semMes = () => this.ofereceAbrir(mes, g, now, [`A mensalidade de ${mesCurto(mes)} ainda não foi aberta`]);

    switch (pedido.tipo) {
      case 'ajuda':
        this.explicou.set(g.indice, now.getTime());
        return AJUDA_MENSALISTAS;
      case 'solta_lista':
      case 'segura_lista':
        if (proximaQuarta(now) !== primeiraQuarta(mes) || aberto) return ['A lista de quarta já tá liberada, eu só seguro na primeira semana do mês, antes de abrir a mensalidade'];
        return this.decidirLista(mes, primeiraQuarta(mes), pedido.tipo === 'solta_lista' ? 'solta' : 'segura', g, now);
      case 'explica':
        this.explicou.set(g.indice, now.getTime());
        return COMO_FUNCIONA;
      case 'mensalistas': {
        if (aberto) return this.listaComTotal(aberto, now);
        return [await listaDoMesFechado(db, mes, await M.nomesDosMensalistas(db, mes)), ...(await semMes())];
      }
      case 'quem_falta':
        return aberto ? partesDaSituacao(aberto) : semMes();
      case 'total': {
        if (!aberto) return semMes();
        const pg = soma(pagos(aberto));
        return [`Em ${mesCurto(mes)} entrou ${reais(pg)} de ${reais(pg + soma(devedores(aberto)))}, ${pagos(aberto).length} ${plural(pagos(aberto).length, 'pagou', 'pagaram')}`];
      }
      case 'valor': {
        const v = lerValor(pedido.valor);
        if (v === null) return this.confirmar({ acao: 'valor', mes, fora: [], abrir: !aberto }, g, now, 'Não peguei o valor. Quanto é a mensalidade?');
        await M.definirValor(db, v, now);
        if (this.org && g.local !== this.org) this.contarNaOrg([`${g.nome} botou a mensalidade de ${mesCurto(mes)} por ${reais(v)}`]);
        const esperava = await this.perguntaAberta(g.indice, now);
        if (esperava?.acao.acao === 'valor') {
          const e = esperava.acao;
          await M.apagarPergunta(db, String(g.indice));
          if (e.recebedor) await M.definirRecebedor(db, e.recebedor, now);
          if (!aberto && e.abrir) return [`Anotei, ${reais(v)} por mês`, ...(await this.confirmar({ acao: 'abrir', mes, fora: e.fora, ...(e.vence ? { vence: e.vence } : {}) }, g, now))];
        }
        // Falta só abrir: já pergunta, em vez de deixar a pessoa adivinhar o próximo passo.
        if (!aberto && mesDeEntrada(now) === mes && (await M.listaParaAbrir(db, mes)).mensalistas.length) return [`Anotei, ${reais(v)} por mês`, ...(await this.confirmar({ acao: 'abrir', mes, fora: [] }, g, now))];
        return [`Mensalidade em ${reais(v)}${aberto ? `. ${mesCurto(mes)} já estava aberto e continua em ${reais(aberto.valorCentavos)}` : ''}`];
      }
      case 'recebedor': {
        const ok = await M.definirRecebedor(db, pedido.nome.slice(0, 80), now);
        if (!ok) return this.confirmar({ acao: 'valor', mes, fora: [], abrir: !aberto, recebedor: pedido.nome.slice(0, 80) }, g, now, 'Anoto, só falta o valor. Quanto é a mensalidade?');
        return [`Anotei, só aceito comprovante de mensalidade com ${pedido.nome} recebendo`];
      }
      case 'prazo': {
        const quando = lerPrazo(pedido.ate, now);
        if (!quando) this.faltou = 'ate';
        if (!quando) return ['Não peguei a data. Pode ser *sexta*, *dia 10*, *10/12* ou *sem data*'];
        if (!aberto) {
          const aberta = await this.perguntaAberta(g.indice, now);
          for (let i = 0; i < this.d.gestores; i++) {
            const q = await this.perguntaAberta(i, now);
            if (q?.acao.acao === 'prazo') return this.abrirCom(q.acao, quando, g, now);
          }
          if (aberta?.acao.acao === 'abrir') return this.confirmar({ ...aberta.acao, vence: quando }, g, now, `${await this.frase(aberta.acao, now)}. Data limite: ${diaCurto(quando, mes)}`);
          return this.querAbrir({ acao: 'abrir', mes, fora: [], vence: quando }, g, now);
        }
        await M.mudarVencimento(db, mes, quando);
        await this.contarAoOutro(g, [`${g.nome} mudou a data limite da mensalidade: ${diaCurto(quando, mes)}`]);
        return [`Fechado, data limite: ${diaCurto(quando, mes)}`];
      }
      case 'organizar': {
        if (aberto) return [`A mensalidade de ${mesCurto(mes)} já tá aberta`, ...(await this.listaComTotal(aberto, now))];
        const l = await M.nomesDosMensalistas(db, mes);
        if (!l.length) return [`${mesCurto(mes)} ainda não tem mensalista`, 'Me diz quem entra, tipo *bota o Caio e o João de mensalista*'];
        // O valor e a data que vieram na frase já valem: perguntar de novo é não ter escutado.
        const valor = pedido.valor ? lerValor(pedido.valor) : null;
        const vence = pedido.ate ? lerPrazo(pedido.ate, now) : null;
        if (valor !== null) await M.definirValor(db, valor, now);
        const dito = [valor !== null ? `${reais(valor)} por mês` : '', vence ? (vence === SEM_DATA ? 'sem data limite' : `até ${diaCurto(vence, mes)}`) : ''].filter(Boolean).join(', ');
        const partes = ['Bora, com a lista de agora fica assim', await listaDoMesFechado(db, mes, l), ...(dito ? [`Anotei, ${dito}`] : []), 'Se alguém sai ou entra, me fala: *tira o Caio dos mensalistas* ou *bota o João de mensalista*'];
        if (!(await M.lerConfig(db))) return [...partes, ...(await this.confirmar({ acao: 'valor', mes, fora: [], abrir: true, ...(vence ? { vence } : {}) }, g, now, 'E quanto é a mensalidade? Me diz só o valor'))];
        await this.confirmar({ acao: 'abrir', mes, fora: [], ...(vence ? { vence } : {}) }, g, now);
        return [...partes, 'Se tá certo assim, posso abrir a cobrança e avisar no grupo com o Pix?'];
      }
      case 'divulgar':
        // Sem a cobrança aberta, divulgar é abrir (que avisa no grupo com nomes, prazo e Pix).
        return aberto ? this.confirmar({ acao: 'divulgar', mes }, g, now) : ['Pra mandar no grupo com o Pix eu já abro a mensalidade', ...(await this.querAbrir({ acao: 'abrir', mes, fora: [] }, g, now))];
      case 'aviso':
        return this.confirmar({ acao: 'aviso', partes: pedido.texto.split(/\n\s*\n/).map((x) => x.trim()).filter(Boolean) }, g, now);
      case 'previas': {
        const l = await this.lerPrevias();
        for (const t of ['abrir', 'lembrar', 'divulgar', 'aviso']) l[t] = { seguidas: pedido.mostrar ? 0 : APRENDE_COM, direto: !pedido.mostrar };
        await gravarRecado(db, PREVIAS, JSON.stringify(l), now);
        return [pedido.mostrar ? 'Fechado, antes de mandar no grupo eu te mostro' : 'Fechado, mando direto e te conto depois. Se quiser voltar atrás, fala *me pergunta antes de mandar no grupo*'];
      }
      case 'agenda': {
        const l = await lerAgendados(db);
        if (!l.length) return ['Não tem nada agendado'];
        return [...l.map((a) => `${quandoEmTexto(new Date(a.em), now)}: ${a.oque === 'lembrar' ? 'lembrar no grupo quem falta pagar' : a.oque === 'divulgar' ? 'mandar os mensalistas no grupo' : `avisar no grupo "${(a.partes ?? []).join(' ').slice(0, 80)}"`}`), 'Pra cancelar é só falar *cancela o lembrete*'];
      }
      case 'desagendar': {
        const l = await lerAgendados(db);
        if (!l.length) return ['Não tem nada agendado'];
        await tirarAgendados(db, l.map((a) => a.id), now);
        return [`Cancelei ${plural(l.length, 'o que tava marcado', `as ${l.length} coisas marcadas`)}: ${l.map((a) => quandoEmTexto(new Date(a.em), now)).join(', ')}`];
      }
      case 'agendar': {
        const quando = lerQuando(pedido.quando, now);
        if (!quando || quando === 'passou' || quando === 'silencio') {
          this.faltou = 'ate';
          return [quando === 'passou' ? 'Essa hora já passou. Pra quando eu marco?' : quando === 'silencio' ? 'Nessa hora eu não mando nada, só entre 9h e 21h. Pra que horas eu marco?' : 'Pra quando? Pode ser *amanhã às 10*, *sexta de tarde*'];
        }
        if (pedido.oque !== 'aviso' && !aberto) return semMes();
        if (pedido.oque === 'aviso' && !pedido.texto?.trim()) return ['E o que eu digo no grupo?'];
        return this.confirmar({ acao: 'agendar', oque: pedido.oque, em: quando.toISOString(), ...(pedido.texto ? { partes: pedido.texto.split(/\n\s*\n/).map((x) => x.trim()).filter(Boolean) } : {}) }, g, now);
      }
      case 'abrir': {
        if (aberto) return [`A mensalidade de ${mesCurto(mes)} já está aberta`, ...(await this.listaComTotal(aberto, now))];
        if (pedido.valor && lerValor(pedido.valor) !== null) await M.definirValor(db, lerValor(pedido.valor)!, now);
        const vence = pedido.ate ? lerPrazo(pedido.ate, now) : null;
        return this.querAbrir({ acao: 'abrir', mes, fora: [], ...(vence ? { vence } : {}) }, g, now);
      }
      case 'lembrar': {
        if (!aberto) return semMes();
        if (!cobraveis(aberto, now).length) return ['Não tem ninguém pra lembrar'];
        return this.confirmar({ acao: 'lembrar', mes }, g, now);
      }
      case 'parar':
      case 'voltar_lembretes': {
        if (!aberto) return semMes();
        await M.pararLembretes(db, mes, pedido.tipo === 'parar');
        return pedido.tipo === 'parar' ? [`Parei de lembrar da mensalidade de ${mesCurto(mes)}`, 'Comprovante no grupo continua valendo'] : [`Voltei a lembrar da mensalidade de ${mesCurto(mes)}`];
      }
      case 'pausar': {
        if (!aberto) return semMes();
        const r = this.resolver(pedido.nomes, devedores(aberto));
        if (typeof r === 'string') return [r];
        const ate = lerData(pedido.ate, now);
        if (!ate) {
          this.faltou = 'ate';
          return ['Até quando? Pode ser *sexta*, *dia 5* ou *05/12*'];
        }
        await M.pausarCobranca(db, mes, r.map((p) => p.jogadorId), ate, { quem: g.nome, descricao: `pausar a cobrança de ${nomes(r)}`, now });
        this.desfazDe.add(g.indice);
        return [`Beleza, não cobro ${nomes(r)} até ${diaMes(ate)}`];
      }
      case 'pagou':
        return this.pedidoPagou(pedido, g, now, confirmar);
      case 'nao_pagou': {
        if (!aberto) return semMes();
        if (pedido.mes !== undefined && Number(mes.slice(5)) !== pedido.mes) return ['Só tiro pagamento do mês atual, o do mês anterior é pelo site'];
        const r = this.resolver(pedido.nomes, aberto.itens);
        if (typeof r === 'string') return [r];
        const eramPagos = r.filter((p) => pagos(aberto).some((i) => i.jogadorId === p.jogadorId));
        if (!eramPagos.length) return [`${nomes(r)} já ${plural(r.length, 'está', 'estão')} sem pagamento marcado na mensalidade`];
        return this.confirmar({ acao: 'nao_pagou', mes, pessoas: eramPagos }, g, now);
      }
      case 'dispensa': {
        if (!aberto) return semMes();
        const r = this.resolver(pedido.nomes, devedores(aberto));
        return typeof r === 'string' ? [r] : this.confirmar({ acao: 'dispensa', mes, pessoas: r }, g, now);
      }
      case 'tirar': {
        const r = this.resolver(pedido.nomes, await M.nomesDosMensalistas(db, mes));
        return typeof r === 'string' ? [r] : this.confirmar({ acao: 'tirar', mes, pessoas: r, porNaoPagar: false, ...(pedido.tipo === 'tirar' && pedido.presenca ? { presenca: pedido.presenca } : {}) }, g, now);
      }
      case 'tirar_devedores': {
        if (!aberto) return semMes();
        const l = cobraveis(aberto, now);
        if (!l.length) return ['Não tem ninguém devendo'];
        return this.confirmar({ acao: 'tirar', mes, pessoas: l.map((i) => ({ jogadorId: i.jogadorId, nome: i.nome })), porNaoPagar: true }, g, now);
      }
      case 'botar': {
        const r = this.resolver(pedido.nomes, await this.todos());
        if (typeof r === 'string') return [r];
        const ja = await M.nomesDosMensalistas(db, mes);
        const novos = r.filter((p) => !ja.some((j) => j.jogadorId === p.jogadorId));
        if (!novos.length) return [`${nomes(r)} já ${plural(r.length, 'é mensalista', 'são mensalistas')}`];
        // Quem saiu por não pagar pode voltar no mesmo mês; novo, só no seguinte depois que o mês começou.
        const voltam = novos.filter((p) => aberto?.itens.some((i) => i.jogadorId === p.jogadorId && i.situacao === 'retirada'));
        const agora = mesDeEntrada(now) === mes || voltam.length === novos.length;
        if (!agora && voltam.length) return ['Uns voltam agora e outros só no mês que vem. Me manda separado'];
        const vagas = MAX_MENSALISTAS - ja.length;
        if (agora && novos.length > vagas) return [vagas > 0 ? `Só tem ${vagas} ${plural(vagas, 'vaga', 'vagas')} de mensalista` : 'Não tem vaga de mensalista agora'];
        return this.confirmar({ acao: 'botar', mes: agora ? mes : mesSeguinte(mes), pessoas: novos }, g, now);
      }
      case 'trocar': {
        const membros = await M.nomesDosMensalistas(db, mes);
        const sai = this.resolver([pedido.sai], membros);
        if (typeof sai === 'string') return [sai];
        const entra = this.resolver([pedido.entra], await this.todos());
        if (typeof entra === 'string') return [entra];
        if (membros.some((x) => x.jogadorId === entra[0].jogadorId)) return [`${entra[0].nome} já é mensalista`];
        return this.confirmar({ acao: 'trocar', mes, sai: sai[0], entra: entra[0], ...(pedido.presenca ? { presenca: pedido.presenca } : {}) }, g, now);
      }
      case 'quer':
      case 'nao_quer': {
        const r = this.resolver([pedido.nome], await this.todos());
        if (typeof r === 'string') return [r];
        return [await (pedido.tipo === 'quer' ? this.interessado(r[0], now) : M.tirarInteressado(db, r[0].jogadorId).then((ok) => (ok ? `Tirei ${r[0].nome} da fila de mensalista` : `${r[0].nome} não tava na fila de mensalista`)))];
      }
      case 'interessados': {
        const l = await M.listarInteressados(db);
        if (!l.length) return ['Ninguém pediu pra ser mensalista por enquanto'];
        return [`${plural(l.length, 'Quer', 'Querem')} ser mensalista, por ordem: ${nomes(l)}`, 'Entram quando abrir o próximo mês, se tiver vaga'];
      }
      case 'quanto': {
        const valor = aberto?.valorCentavos ?? (await M.lerConfig(db))?.valorCentavos;
        if (!valor) return this.confirmar({ acao: 'valor', mes, fora: [], abrir: !aberto }, g, now, 'Ainda não sei o valor. Quanto é a mensalidade?');
        return [`Paga ${reais(valor)}, que é o valor do mês inteiro`, `Entrando agora, começa em ${mesCurto(mesDeEntrada(now))}`];
      }
      case 'historico': {
        const r = this.resolver([pedido.nome], await this.todos());
        if (typeof r === 'string') return [r];
        const h = await M.historicoDe(db, r[0].jogadorId);
        if (!h.length) return [`${r[0].nome} ainda não tem mensalidade registrada`];
        const rotulo: Record<M.Situacao, string> = { paga: 'pagou', aberta: 'em aberto', dispensada: 'dispensado', retirada: 'saiu sem pagar', cancelada: 'não era mensalista' };
        return [
          `O histórico de ${r[0].nome}`,
          h.map((x) => `${mesCurto(x.mes)}: ${rotulo[x.situacao]}${x.situacao === 'paga' && x.pagaEm ? ` em ${diaMes(dataDe(x.pagaEm))}${dataDe(x.pagaEm) > x.vencimento ? ', atrasado' : ''}` : ''}`).join('; '),
        ];
      }
      case 'desfazer': {
        const u = await M.ultimaMudanca(db, now);
        if (!u) return ['Não tem mudança de mensalista pra desfazer'];
        return this.confirmar({ acao: 'desfazer', id: u.id }, g, now, `Vou desfazer: ${u.descricao} (feito por ${u.quem} em ${diaMes(dataDe(u.quando))})`);
      }
    }
  }

  private async pedidoPagou(p: Extract<Pedido, { tipo: 'pagou' | 'nao_pagou' }>, g: Gestor, now: Date, confirmar: boolean): Promise<string[]> {
    let meses = await this.mesesComCobranca(now);
    if (p.mes !== undefined) {
      meses = meses.filter((m) => Number(m.mes.slice(5)) === p.mes);
      if (!meses.length) return ['Não tenho a cobrança desse mês, só mexo no atual e no anterior'];
    }
    if (!meses.length) return this.ofereceAbrir(mesDaVez(now), g, now, [`A mensalidade de ${mesCurto(mesDaVez(now))} ainda não foi aberta`]);
    const deve = (i: M.ItemDoMes) => ['aberta', 'retirada', 'dispensada'].includes(i.situacao);
    const porMes = new Map<string, { m: M.MesAberto; pessoas: M.ItemDoMes[] }>();
    const diarias: string[] = [];
    const entram: Pessoa[] = [];
    for (const t of p.nomes) {
      const naDiaria = p.certo ? null : this.d.diariaDe(t);
      const achados: { m: M.MesAberto; i: M.ItemDoMes }[] = [];
      for (const m of meses) {
        const r = this.achar(t, m.itens.filter((i) => i.situacao !== 'cancelada'));
        if (r && 'varios' in r) {
          this.duvidaDeNome = { errado: t };
          return [`Tem ${nomes(r.varios)}, ${r.varios.length === 2 ? 'qual dos dois' : 'qual deles'}?`];
        }
        if (r) achados.push({ m, i: r });
      }
      // No mês anterior, dispensado não deve nada.
      const devendo = achados.filter((x) => deve(x.i) && (x.m === meses[0] || x.i.situacao === 'aberta' || x.i.situacao === 'retirada'));
      if (devendo.length && naDiaria?.situacao === 'falta') {
        const nome = devendo[0].i.nome;
        this.faltou = 'divida';
        return [`${nome} deve a mensalidade e a diária`, 'Qual das duas caiu?'];
      }
      if (devendo.length > 1) {
        const nome = devendo[0].i.nome;
        this.faltou = 'mes';
        return [`${nome} deve ${juntarNomes(devendo.map((x) => mesCurto(x.m.mes)))}`, 'Qual mês foi?'];
      }
      if (devendo.length) {
        const { m, i } = devendo[0];
        const l = porMes.get(m.mes) ?? { m, pessoas: [] };
        if (!l.pessoas.some((x) => x.jogadorId === i.jogadorId)) l.pessoas.push(i);
        porMes.set(m.mes, l);
      } else if (naDiaria) diarias.push(naDiaria.nome);
      else if (achados.length) return [`${achados[0].i.nome} já tava com a mensalidade paga`];
      else if (p.certo && meses[0].mes === mesDaVez(now) && (await this.jogadorUnico(t))) {
        // Pagou a mensalidade sem estar na lista (03/12): entra no mês atual já pago, depois do sim.
        const r = (await this.jogadorUnico(t))!;
        if (!entram.some((x) => x.jogadorId === r.jogadorId)) entram.push({ jogadorId: r.jogadorId, nome: r.nome });
      } else {
        const s = sugerirNome(t, meses.flatMap((m) => m.itens));
        this.duvidaDeNome = { errado: t, ...(s ? { sugestao: s.nome } : {}) };
        return s ? [naoAchei(t, meses.flatMap((m) => m.itens))] : [`Não achei ${t} nos mensalistas desse mês`, 'Como é o nome? Se for pagamento de diária, me fala também'];
      }
    }
    if (porMes.size > 1) return ['Essas pessoas devem meses diferentes. Me manda uma de cada vez'];
    const saida = diarias.map((t) => this.d.marcarDiaria(t, now));
    const unico = [...porMes.values()][0];
    if (entram.length) {
      // Quem não era mensalista entra já pago; quem era e devia, paga junto, numa pergunta só (03/12: "o Gianluca e o Bartolomeu pagaram a mensal").
      if ((await M.nomesDosMensalistas(this.d.db, meses[0].mes)).length + entram.length > MAX_MENSALISTAS) return [...saida, 'Não tem vaga de mensalista agora'];
      const botar: Acao = { acao: 'botar', mes: meses[0].mes, pessoas: entram, pago: true };
      const pagou: Acao | null = unico ? { acao: 'pagou', mes: unico.m.mes, pessoas: unico.pessoas.map((x) => ({ jogadorId: x.jogadorId, nome: x.nome })) } : null;
      return [...saida, ...(await this.confirmar(pagou ? { acao: 'varias', acoes: [pagou, botar] } : botar, g, now))];
    }
    if (!unico) {
      // Só diária: é outro assunto.
      this.fim = null;
      return saida;
    }
    const acao: Acao = { acao: 'pagou', mes: unico.m.mes, pessoas: unico.pessoas.map((x) => ({ jogadorId: x.jogadorId, nome: x.nome })) };
    // Pagamento comum não precisa de confirmação; quem volta para a lista, ou um mês que já passou, sim.
    const especial = unico.pessoas.some((x) => x.situacao === 'retirada') || unico.m.mes !== mesDaVez(now);
    return [...saida, ...(especial || confirmar ? await this.confirmar(acao, g, now) : await this.aplicar(acao, g, now))];
  }

  /** Entra na fila de interessados (pelo organizador ou pelo próprio jogador, no grupo). */
  async interessado(p: Pessoa, now: Date): Promise<string> {
    const mes = mesDaVez(now);
    if ((await M.nomesDosMensalistas(this.d.db, mes)).some((m) => m.jogadorId === p.jogadorId)) return `${p.nome} já é mensalista`;
    const novo = await M.porInteressado(this.d.db, p.jogadorId, now);
    const pos = (await M.listarInteressados(this.d.db)).findIndex((x) => x.jogadorId === p.jogadorId) + 1;
    return novo ? `${p.nome} é o ${pos}º da fila de mensalista, entra no próximo mês se tiver vaga` : `${p.nome} já tá na fila de mensalista, em ${pos}º`;
  }

  /** O jogador pediu no grupo. */
  async interessadoPeloNome(nome: string, now: Date): Promise<string> {
    const r = this.resolver([nome], await this.todos());
    if (typeof r === 'string') return 'Não sei quem você é no site. Pede pra um organizador me avisar';
    const p = r[0];
    const mes = mesDaVez(now);
    const ja = await M.nomesDosMensalistas(this.d.db, mes);
    if (ja.some((j) => j.jogadorId === p.jogadorId)) return this.interessado(p, now);
    // Dá para entrar já neste mês e a vaga não é de quem pediu antes: entra por conta própria. Só vira mensalista de fato ao pagar.
    const antes = (await M.listarInteressados(this.d.db)).filter((i) => i.jogadorId !== p.jogadorId).length;
    if (mesDeEntrada(now) !== mes || ja.length + antes >= MAX_MENSALISTAS) return this.interessado(p, now);
    try {
      await M.botarMensalistas(this.d.db, mes, [p.jogadorId], { quem: p.nome, descricao: `colocar ${p.nome} de mensalista (pedido da própria pessoa)`, now });
    } catch (e) {
      if (e instanceof M.ErroMensalidade) return e.message;
      throw e;
    }
    await this.recado([`${p.nome} entrou nos mensalistas de ${mesCurto(mes)}, pediu lá no grupo`], now);
    const m = await M.lerMes(this.d.db, mes);
    const valor = m?.valorCentavos ?? null;
    return [
      `Te botei nos mensalistas de ${mesCurto(mes)}, ${p.nome}`,
      valor !== null && m ? `Só vale quando pagar, ${reais(valor)}${this.d.pixChave ? ` no Pix ${this.d.pixChave}` : ''}, aí manda o comprovante aqui` : 'Só vale quando pagar, te aviso quando abrir a mensalidade',
    ].join('\n\n');
  }

  // ---- Confirmação ----------------------------------------------------------------

  private async confirmar(acao: Acao, g: Gestor, now: Date, frase?: string, grupo: string | null = null, oferta = false): Promise<string[]> {
    // O que vai ao grupo: quando já aprendeu que pode, vai direto; senão mostra a quem pediu (se é quem manda na pelada).
    const dono = this.d.dono ?? this.d.gestores - 1;
    if (VAO_AO_GRUPO.has(acao.acao) && acao.acao !== 'abrir' && !frase && !oferta && !grupo) {
      if (await this.vaiDireto(this.tipoDaPrevia(acao))) return this.aplicar({ ...acao, visto: true } as Acao, g, now);
      if (g.indice === dono) acao = { ...acao, visto: true } as Acao;
    }
    // Outro envio ao grupo na mesma mensagem: uma prévia só, para o "certo" mandar tudo numa vez.
    if (ehEnvio(acao) && !frase && !oferta && !grupo && this.perguntouAgora(g.indice, now)) {
      const outra = await this.perguntaAberta(g.indice, now);
      if (outra && !outra.oferta && !outra.grupo && ehEnvio(outra.acao)) acao = juntarEnvios(outra.acao, acao);
    }
    let texto = frase ?? (await this.frase(acao, now));
    // Outro pedido na mesma mensagem: junta, para o primeiro não se perder. Abrir vai sempre por último, já com as mudanças.
    if ((JUNTAVEIS.has(acao.acao) || acao.acao === 'abrir') && !oferta && !grupo && this.perguntouAgora(g.indice, now)) {
      const outra = await this.perguntaAberta(g.indice, now);
      const antes = !outra || outra.oferta || outra.grupo ? [] : outra.acao.acao === 'varias' ? outra.acao.acoes : JUNTAVEIS.has(outra.acao.acao) || outra.acao.acao === 'abrir' ? [outra.acao] : [];
      const mudancas = [...antes, acao].filter((x) => x.acao !== 'abrir');
      const abrir = [...antes, acao].filter((x) => x.acao === 'abrir').at(-1);
      if (antes.length && mudancas.length) {
        acao = { acao: 'varias', acoes: [...mudancas, ...(abrir ? [abrir] : [])] };
        const frases: string[] = [];
        for (const x of mudancas) frases.push(await this.frase(x, now));
        if (abrir?.acao === 'abrir') {
          const c = await M.lerConfig(this.d.db);
          frases.push(`Depois abro a mensalidade de ${mesCurto(abrir.mes)}${c ? ` por ${reais(c.valorCentavos)}` : ''}${abrir.vence ? `, ${abrir.vence === SEM_DATA ? 'sem data limite' : `até ${diaCurto(abrir.vence, abrir.mes)}`}` : ''}, e aviso no grupo`);
        }
        texto = `Juntando tudo: ${frases.join('. E também: ')}`;
      }
    }
    this.perguntadaEm.set(g.indice, now.getTime());
    this.marcarPergunta(g.indice, g.local ?? '');
    const p: Pergunta = { acao, texto, grupo, ate: new Date(now.getTime() + VALIDADE_COMANDO_MS).toISOString(), ...(oferta ? { oferta } : {}), ...(g.local ? { local: g.local } : {}) };
    await M.guardarPergunta(this.d.db, String(g.indice), JSON.stringify(p), now);
    if (acao.acao === 'prazo' || acao.acao === 'valor' || /\?\s*$/u.test(texto)) return [texto];
    return [texto, this.variante(['Confirma?', 'Posso fazer?', 'Pode ser?'])];
  }

  private variante(v: string[]): string {
    return v[Math.floor((this.d.rng ?? Math.random)() * v.length)];
  }

  /** O que vai acontecer, antes do "sim". */
  private async frase(a: Acao, now: Date): Promise<string> {
    const { db } = this.d;
    switch (a.acao) {
      case 'abrir': {
        const c = await M.lerConfig(db);
        if (!c) throw new M.ErroMensalidade('Ainda não sei o valor. Manda, por exemplo: *a mensalidade custa 44*');
        const { mensalistas, novos } = await M.listaParaAbrir(db, a.mes);
        const l = [...mensalistas, ...(now < inicioJogo(primeiraQuarta(a.mes)) ? novos : [])].filter((m) => !a.fora.some((f) => f.jogadorId === m.jogadorId));
        if (!l.length) throw new M.ErroMensalidade('Não tem nenhum mensalista para cobrar neste mês');
        return `Vou abrir a mensalidade de ${mesCurto(a.mes)} por ${reais(c.valorCentavos)} e avisar no grupo${this.d.pixChave ? ' com o Pix' : ''}. São ${l.length}: ${nomes(l)}`;
      }
      case 'divulgar': {
        const m = await M.lerMes(db, a.mes);
        const pg = m ? pagos(m) : [];
        const dv = m ? devedores(m) : [];
        return `Envio no grupo a lista dos mensalistas de ${mesCurto(a.mes)}${pg.length ? `, com quem já pagou (${nomes(pg)})` : ''}${dv.length ? ` e quem falta (${nomes(dv)}) com ⏳` : ''}, ${this.resumoDoPrazo(m)}${dv.length ? ', pedindo o comprovante e chamando a galera pra garantir o horário' : ''}${a.extra ? `, e falando "${a.extra}"` : ''}, certo?`;
      }
      case 'lembrar': {
        const m = await M.lerMes(db, a.mes);
        return `Envio no grupo lembrando ${m ? nomes(cobraveis(m, now)) : 'quem falta'}, ${this.resumoDoPrazo(m)} e pedindo o comprovante${a.extra ? `, e falando "${a.extra}"` : ''}, certo?`;
      }
      case 'aviso':
        return `Envio no grupo: "${[...a.partes, ...(a.extra ? [a.extra] : [])].join(' / ')}", certo?`;
      case 'agendar': {
        const quando = quandoEmTexto(new Date(a.em), now);
        if (a.oque === 'aviso') return `${quando.charAt(0).toUpperCase()}${quando.slice(1)} eu envio no grupo: "${[...(a.partes ?? []), ...(a.extra ? [a.extra] : [])].join(' / ')}", certo?`;
        return `${quando.charAt(0).toUpperCase()}${quando.slice(1)} eu ${a.oque === 'lembrar' ? 'lembro no grupo quem ainda não tiver pago' : 'mando os mensalistas no grupo'}, com o prazo, o Pix e pedindo o comprovante${a.extra ? `, e falando "${a.extra}"` : ''}, certo?`;
      }
      case 'pagou':
        return `Vou marcar ${nomes(a.pessoas)} como ${plural(a.pessoas.length, 'pago', 'pagos')} em ${mesCurto(a.mes)}${(await M.lerMes(db, a.mes))?.itens.some((i) => i.situacao === 'retirada' && a.pessoas.some((p) => p.jogadorId === i.jogadorId)) ? ' (quem tinha saído volta pra lista)' : ''}`;
      case 'nao_pagou':
        return `Vou tirar o pagamento de ${nomes(a.pessoas)} na mensalidade de ${mesCurto(a.mes)}`;
      case 'dispensa':
        return `Não vou cobrar ${nomes(a.pessoas)} em ${mesCurto(a.mes)}. ${plural(a.pessoas.length, 'Mantém', 'Mantêm')} a vaga`;
      case 'tirar':
        if (a.presenca === 'joga') return `Vou tirar ${nomes(a.pessoas)} dos mensalistas de ${mesCurto(a.mes)} e deixar na lista de quarta como diarista`;
        if (a.presenca === 'nao_joga') return `Vou tirar ${nomes(a.pessoas)} dos mensalistas de ${mesCurto(a.mes)} e da lista de quarta também`;
        return `Vou tirar ${nomes(a.pessoas)} da lista de mensalistas de ${mesCurto(a.mes)}. ${plural(a.pessoas.length, 'Continua', 'Continuam')} no grupo e ${plural(a.pessoas.length, 'pode', 'podem')} jogar como diarista`;
      case 'botar':
        if (a.pago) return `Vou colocar ${nomes(a.pessoas)} de mensalista em ${mesCurto(a.mes)} e marcar como ${plural(a.pessoas.length, 'pago', 'pagos')}`;
        return a.mes === mesDaVez(now)
          ? `Vou colocar ${nomes(a.pessoas)} de mensalista em ${mesCurto(a.mes)}`
          : `Vou colocar ${nomes(a.pessoas)} de mensalista a partir de ${mesCurto(a.mes)}, porque ${mesCurto(mesDaVez(now))} já começou. Até lá ${plural(a.pessoas.length, 'ele joga', 'eles jogam')} como diarista${a.pessoas.length > 1 ? 's' : ''}`;
      case 'varias': {
        const l: string[] = [];
        for (const x of a.acoes) l.push(await this.frase(x, now));
        return l.join('. E também: ');
      }
      case 'trocar':
        return mesDeEntrada(now) === a.mes
          ? `Vou tirar ${a.sai.nome} e colocar ${a.entra.nome} nos mensalistas de ${mesCurto(a.mes)}${a.presenca === 'joga' ? `, e ${a.sai.nome} joga quarta como diarista` : a.presenca === 'nao_joga' ? `, e ${a.sai.nome} sai da lista de quarta` : ''}`
          : `Vou tirar ${a.sai.nome} agora, e ${a.entra.nome} entra de mensalista em ${mesCurto(mesSeguinte(a.mes))}`;
      case 'valor':
        return `Quanto é a mensalidade de ${mesCurto(a.mes)}? Me diz só o valor`;
      case 'prazo':
        return `Antes de mandar no grupo, até quando o pessoal pode pagar? Costuma ser ${diaCurto(vencimentoDe(a.mes, now), a.mes)}. Pode ser outro dia ou *sem data*`;
      default:
        return 'Confirma?';
    }
  }

  private async responder(p: Pergunta, r: RespostaLida, g: Gestor, now: Date): Promise<string[]> {
    const { db } = this.d;
    let acao = p.acao;
    if (r.tipo === 'sim_menos' || r.tipo === 'sim_so') {
      const outra = await this.comEssas(acao, r.nomes, r.tipo === 'sim_so', now);
      if (typeof outra === 'string') {
        this.marcarPergunta(g.indice, g.local ?? '');
        return [outra];
      }
      acao = outra;
      // Tirar gente da lista com exceções: mostra de novo quem sai, antes.
      if (acao.acao === 'tirar') return this.confirmar(acao, g, now, undefined, p.grupo);
    }
    await this.encerrar(p, g.indice);
    if (r.tipo === 'nao' || r.tipo === 'depois') {
      // "Agora não" só deixa para depois; o "não" vale para o mês.
      if (r.tipo === 'depois') return [this.variante(['Beleza, depois a gente vê', 'Tranquilo, fica pra depois'])];
      if (p.acao.acao === 'lembrete_marcado') await M.anotarAviso(db, p.acao.mes, `sem-lembrete:${p.acao.dia}`, now);
      if (p.acao.acao === 'tirar' && p.grupo) await M.anotarAviso(db, p.acao.mes, 'nao-tirar', now);
      if (p.acao.acao === 'abrir' && p.grupo) await M.anotarAviso(db, p.acao.mes, 'nao-abrir', now);
      if (p.grupo || (this.org && p.local !== undefined)) await this.contarAoOutro(g, [`${g.nome} respondeu que não: ${p.texto}`]);
      if (VAO_AO_GRUPO.has(acao.acao)) await this.esquecerPrevia(this.tipoDaPrevia(acao), now);
      const depois = VAO_AO_GRUPO.has(acao.acao) && acao.acao !== 'abrir' ? ['O que eu mudo? Pode falar *acrescenta que…* ou me dizer o texto'] : acao.acao === 'abrir' ? ['Quando quiser abrir é só falar *abre a mensalidade*'] : acao.acao === 'tirar' ? ['Se mudar de ideia é só falar quem tira'] : [];
      return [this.variante(['Beleza, não faço nada', 'Tranquilo, deixei como está', 'Ok, deixa como está']), ...depois];
    }
    try {
      return await this.aplicar(acao, g, now);
    } catch (e) {
      if (e instanceof M.ErroMensalidade) return [e.message];
      throw e;
    }
  }

  /** "Pode, mas deixa o João" (menos essas pessoas) ou "só o João" (só essas). */
  private async comEssas(a: Acao, quais: string[], so: boolean, now: Date): Promise<Acao | string> {
    const candidatos: Pessoa[] | null =
      a.acao === 'abrir' ? await M.listaParaAbrir(this.d.db, a.mes).then((l) => [...l.mensalistas, ...l.novos])
      : a.acao === 'lembrar' || a.acao === 'lembrete_marcado' ? await M.lerMes(this.d.db, a.mes).then((m) => (m ? cobraveis(m, now) : []))
      : 'pessoas' in a ? a.pessoas
      : null;
    if (!candidatos) return TEXTO_PERGUNTE_DE_NOVO;
    const r = this.resolver(quais, candidatos);
    if (typeof r === 'string') return r;
    const citada = (p: Pessoa) => r.some((x) => x.jogadorId === p.jogadorId);
    const ficam = candidatos.filter((p) => citada(p) === so).map((p) => ({ jogadorId: p.jogadorId, nome: p.nome }));
    const fora = candidatos.filter((p) => citada(p) !== so).map((p) => ({ jogadorId: p.jogadorId, nome: p.nome }));
    if (!ficam.length) return 'Aí não sobra ninguém. Quer deixar como está? Responde *não*';
    if (a.acao === 'abrir') return { ...a, fora };
    if (a.acao === 'lembrar' || a.acao === 'lembrete_marcado') {
      // Deixar quieto vale para hoje (amanhã o robô pergunta de novo). Quem já está pausado nem aparece aqui.
      if (fora.length) await M.pausarCobranca(this.d.db, a.mes, fora.map((p) => p.jogadorId), dataDe(now), { quem: 'robô', descricao: `deixar ${nomes(fora)} fora do lembrete de hoje`, now });
      return a;
    }
    return { ...a, pessoas: ficam } as Acao;
  }

  private async encerrar(p: Pergunta, indice: number): Promise<void> {
    await M.apagarPergunta(this.d.db, String(indice));
    if (!p.grupo) return;
    for (let i = 0; i < this.d.gestores; i++) {
      const l = await M.lerPergunta(this.d.db, String(i));
      if (l && (JSON.parse(l.dados) as Pergunta).grupo === p.grupo) await M.apagarPergunta(this.d.db, String(i));
    }
  }

  // ---- Execução ------------------------------------------------------------------

  private async aplicar(a: Acao, g: Gestor, now: Date): Promise<string[]> {
    const { db } = this.d;
    // Antes de ir ao grupo, quem manda na pelada vê; depois de aprender, vai direto.
    if (VAO_AO_GRUPO.has(a.acao) && !(a.acao === 'abrir' && !a.vence)) {
      const passo = await this.passarPelaPrevia(a, g, now);
      if (passo) return passo;
    }
    if (['pagou', 'nao_pagou', 'dispensa', 'tirar', 'botar', 'trocar', 'desfazer'].includes(a.acao)) this.fim = 'passo';
    else if (['abrir', 'divulgar', 'lembrar'].includes(a.acao)) this.fim = 'espera';
    const op = (descricao: string) => ({ quem: g.nome, descricao, now });
    const feito = async (texto: string, extra: string[] = [], aoOutro = texto) => {
      this.d.log(`mensalistas: ${a.acao} por ${g.nome}`);
      if (a.acao !== 'lembrar' && a.acao !== 'divulgar' && a.acao !== 'aviso' && a.acao !== 'agendar' && a.acao !== 'lembrete_marcado' && a.acao !== 'abrir') this.desfazDe.add(g.indice);
      await this.contarAoOutro(g, [`${g.nome}: ${aoOutro}`]);
      if (this.aprendeu.delete(g.indice)) extra = [...extra, 'Já peguei o jeito desse, da próxima mando direto. Se preferir que eu pergunte, fala *me pergunta antes de mandar no grupo*'];
      return [texto, ...extra];
    };
    switch (a.acao) {
      case 'varias': {
        const partes: string[] = [];
        for (const x of a.acoes) {
          try {
            partes.push(...(await this.aplicar(x, g, now)));
          } catch (e) {
            if (!(e instanceof M.ErroMensalidade)) throw e;
            partes.push(e.message);
          }
        }
        return partes;
      }
      case 'prazo':
      case 'valor':
      case 'completar':
        return [TEXTO_PERGUNTE_DE_NOVO];
      case 'abrir': {
        // A data limite se combina antes (com o dono da pelada); só depois abre e avisa o grupo.
        if (!a.vence) return this.combinarPrazo(a, g, now);
        if (a.extra) this.d.log('mensalistas: extra ignorado na abertura');
        const r = await M.abrirMes(db, a.mes, now, a.quem ?? g.nome, a.fora.map((p) => p.jogadorId), a.vence);
        if (r.jaAberta) return [`A mensalidade de ${mesCurto(a.mes)} já estava aberta`];
        const saiu = await this.avisarAbertura(a.mes, now);
        return feito(`Abri a mensalidade de ${mesCurto(a.mes)}`, [saiu ? 'Já avisei no grupo' : 'O aviso no grupo sai assim que der', 'A lista de presença de quarta corre junto, uma coisa não atrapalha a outra']);
      }
      case 'divulgar': {
        const m = await M.lerMes(db, a.mes);
        if (!m) return [`A mensalidade de ${mesCurto(a.mes)} ainda não foi aberta`];
        const partes = partesDaDivulgacao(m, this.d.pixChave, now, await this.querem(m));
        return (await this.tentarGrupo([...partes, ...semRepetir(partes, a.extra ? a.extra.split('\n') : [])])) ? feito('Mandei lá no grupo', [], 'mandou os mensalistas no grupo') : this.naoSaiuNoGrupo();
      }
      case 'lembrar': {
        const ok = await this.lembrarNoGrupo(a.mes, now, a.extra);
        return ok === 'ninguem' ? ['Não tem ninguém pra lembrar'] : ok ? feito('Lembrei no grupo', [], 'lembrei no grupo quem falta pagar') : this.naoSaiuNoGrupo();
      }
      case 'aviso':
        return (await this.tentarGrupo([...a.partes, ...(a.extra ? a.extra.split('\n') : [])])) ? feito('Mandei lá no grupo', [], 'mandou um aviso no grupo') : this.naoSaiuNoGrupo();
      case 'agendar': {
        const partes = [...(a.partes ?? []), ...(a.extra ? a.extra.split('\n') : [])];
        await agendar(db, { em: a.em, oque: a.oque, quem: g.indice, ...(partes.length ? { partes } : {}) }, now);
        const quando = quandoEmTexto(new Date(a.em), now);
        return feito(`Marquei pra ${quando}`, ['Se mudar de ideia é só falar *cancela o lembrete*'], `marcou pra ${quando}: ${a.oque === 'lembrar' ? 'lembrar quem falta' : a.oque === 'divulgar' ? 'mandar os mensalistas' : 'um aviso no grupo'}`);
      }
      case 'lembrete_marcado':
        return feito(`Fechado, às ${a.hora}h eu lembro no grupo`, [], `confirmou o lembrete das ${a.hora}h no grupo`);
      case 'pagou': {
        await M.marcarPagas(db, a.mes, a.pessoas.map((p) => p.jogadorId), { ...op(`marcar ${nomes(a.pessoas)} como ${plural(a.pessoas.length, 'pago', 'pagos')}`), origem: 'manual' });
        return feito(`Marquei, ${nomes(a.pessoas)} ${plural(a.pessoas.length, 'pagou', 'pagaram')} ${mesCurto(a.mes)}`, [await this.quantoFalta(a.mes)], `${nomes(a.pessoas)} ${plural(a.pessoas.length, 'pagou', 'pagaram')} ${mesCurto(a.mes)}`);
      }
      case 'nao_pagou': {
        await M.mudarSituacao(db, a.mes, a.pessoas.map((p) => p.jogadorId), 'aberta', op(`tirar o pagamento de ${nomes(a.pessoas)}`));
        return feito(`${nomes(a.pessoas)} ${plural(a.pessoas.length, 'voltou', 'voltaram')} pra quem falta pagar`);
      }
      case 'dispensa': {
        await M.mudarSituacao(db, a.mes, a.pessoas.map((p) => p.jogadorId), 'dispensada', op(`dispensar ${nomes(a.pessoas)}`));
        return feito(`${nomes(a.pessoas)} não ${plural(a.pessoas.length, 'paga', 'pagam')} ${mesCurto(a.mes)}`);
      }
      case 'tirar':
        return this.aplicarTirar(a, op, feito, now);
      case 'botar': {
        const quais = a.pessoas.map((p) => p.jogadorId);
        const d = op(`colocar ${nomes(a.pessoas)} de mensalista`);
        if (a.mes !== mesDaVez(now)) {
          await M.aprovarEntrada(db, mesDaVez(now), quais, d);
          return feito(`Fechado, ${nomes(a.pessoas)} ${plural(a.pessoas.length, 'entra', 'entram')} em ${mesCurto(a.mes)}`);
        }
        await M.botarMensalistas(db, a.mes, quais, d);
        if (a.pago) {
          await M.marcarPagas(db, a.mes, quais, { ...op(`marcar ${nomes(a.pessoas)} como ${plural(a.pessoas.length, 'pago', 'pagos')}`), origem: 'manual' });
          // Pagou o mês: a primeira quarta, que ele jogou como diarista, já está dentro da mensalidade.
          if (primeiraQuarta(a.mes) <= dataDe(now)) this.d.naoCobrarDiaria(primeiraQuarta(a.mes), quais);
          return feito(`Pronto, ${nomes(a.pessoas)} ${plural(a.pessoas.length, 'é mensalista', 'são mensalistas')} em ${mesCurto(a.mes)} e já ${plural(a.pessoas.length, 'tá pago', 'tão pagos')}`, [await this.quantoFalta(a.mes)]);
        }
        return feito(`${nomes(a.pessoas)} ${plural(a.pessoas.length, 'é mensalista', 'são mensalistas')} em ${mesCurto(a.mes)}`);
      }
      case 'trocar': {
        const d = op(`trocar ${a.sai.nome} por ${a.entra.nome}`);
        if (mesDeEntrada(now) === a.mes) {
          await M.trocarMensalista(db, a.mes, a.sai.jogadorId, a.entra.jogadorId, d);
          return feito(`Saiu ${a.sai.nome} e entrou ${a.entra.nome} nos mensalistas de ${mesCurto(a.mes)}`, await this.presencaDe([a.sai], a.mes, a.presenca, now));
        }
        await M.trocarParaODepois(db, a.mes, a.sai.jogadorId, a.entra.jogadorId, d);
        return feito(`Saiu ${a.sai.nome}, e ${a.entra.nome} entra em ${mesCurto(mesSeguinte(a.mes))}`);
      }
      case 'lista':
        return [TEXTO_PERGUNTE_DE_NOVO];
      case 'comandos':
        this.explicou.set(g.indice, now.getTime());
        return COMO_FUNCIONA;
      case 'desfazer': {
        const mes = mesDaVez(now);
        const retirados = (await M.lerMes(db, mes))?.itens.filter((i) => i.situacao === 'retirada').map((i) => i.jogadorId) ?? [];
        const descricao = await M.desfazerMudanca(db, a.id, now);
        // Quem tinha saído por não pagar e voltou a ser mensalista não deve a diária daquela noite.
        const voltaram = (await M.lerMes(db, mes))?.itens.filter((i) => retirados.includes(i.jogadorId) && i.situacao !== 'retirada').map((i) => i.jogadorId) ?? [];
        if (voltaram.length) this.d.naoCobrarDiaria(primeiraQuarta(mes), voltaram);
        return feito(`Desfiz: ${descricao}`);
      }
      case 'de_quem':
        return [TEXTO_PERGUNTE_DE_NOVO];
    }
  }

  /** As duas listas andam separadas: quem sai dos mensalistas pode jogar a pelada da semana como diarista. */
  private async presencaDe(pessoas: Pessoa[], mes: string, presenca: 'joga' | 'nao_joga' | undefined, now: Date): Promise<string[]> {
    try {
      const naLista = await M.presencaDeQuemSaiu(this.d.db, mes, pessoas.map((p) => p.jogadorId), presenca ?? null, now);
      const jogam = pessoas.filter((p) => naLista.includes(p.jogadorId));
      if (presenca === 'nao_joga') return [`E ${plural(pessoas.length, 'saiu', 'saíram')} da lista de quarta também`];
      if (!jogam.length && presenca === 'joga') return [`A lista de quarta ainda não abriu, aí ${plural(pessoas.length, 'entra', 'entram')} como diarista quando abrir: é só me falar`];
      if (!jogam.length) return [];
      if (presenca === 'joga') return [`${nomes(jogam)} ${plural(jogam.length, 'tá', 'tão')} na lista de quarta como diarista`];
      return [`Na lista de quarta ${nomes(jogam)} ${plural(jogam.length, 'continua', 'continuam')}, agora como diarista. Se não for jogar, é só me falar`];
    } catch (e) {
      this.d.log(`mensalistas: a presença de quem saiu ficou como estava: ${(e as Error).message}`);
      return ['Não consegui mexer na lista de quarta, confere lá'];
    }
  }

  private async aplicarTirar(
    a: Extract<Acao, { acao: 'tirar' }>,
    op: (d: string) => { quem: string; descricao: string; now: Date },
    feito: (t: string, e?: string[], o?: string) => Promise<string[]>,
    now: Date,
  ): Promise<string[]> {
    const { db } = this.d;
    let pessoas = a.pessoas;
    const aberto = await M.lerMes(db, a.mes);
    // Entre a pergunta e o "sim" alguém pode ter pago: essa pessoa fica.
    if (a.porNaoPagar) pessoas = pessoas.filter((p) => aberto?.itens.some((i) => i.jogadorId === p.jogadorId && i.situacao === 'aberta'));
    else {
      const membros = await M.nomesDosMensalistas(db, a.mes);
      pessoas = pessoas.filter((p) => membros.some((m) => m.jogadorId === p.jogadorId));
    }
    if (!pessoas.length) return ['Não sobrou ninguém pra tirar, já pagaram ou já tinham saído'];
    const ids = pessoas.map((p) => p.jogadorId);
    await M.tirarMensalistas(db, a.mes, ids, { ...op(`tirar ${nomes(pessoas)} dos mensalistas`), porNaoPagar: a.porNaoPagar });
    const extra: string[] = [];
    extra.push(...(await this.presencaDe(pessoas, a.mes, a.presenca, now)));
    if (a.porNaoPagar) {
      const primeira = primeiraQuarta(a.mes);
      if (now >= inicioJogo(primeira)) {
        const peladaId = await idDaPeladaDaData(db, primeira);
        const jogaram = peladaId === null ? [] : await M.quemJogouNaData(db, peladaId, ids, now);
        if (jogaram.length) {
          const entrou = this.d.cobrarDiaria(primeira, jogaram);
          if (!entrou) extra.push(`${nomes(jogaram)} ${plural(jogaram.length, 'jogou', 'jogaram')} dia ${diaMes(primeira)}, mas a cobrança daquela noite já fechou: cobra a diária por fora`);
          else extra.push(`${nomes(jogaram)} ${plural(jogaram.length, 'jogou', 'jogaram')} dia ${diaMes(primeira)} e ${plural(jogaram.length, 'entrou', 'entraram')} na cobrança de diarista`);
        }
      }
      const saiu = await this.tentarGrupo([
        `${nomes(pessoas)} ${plural(pessoas.length, 'saiu', 'saíram')} da lista de mensalistas de ${mesCurto(a.mes)}, a mensalidade não caiu`,
        'Dá pra jogar como diarista. Pra voltar é só pagar, enquanto tiver vaga',
      ]);
      if (!saiu) extra.push('O aviso no grupo não saiu agora');
    }
    return feito(`Tirei ${nomes(pessoas)} dos mensalistas de ${mesCurto(a.mes)}`, extra, `${nomes(pessoas)} ${plural(pessoas.length, 'saiu', 'saíram')} dos mensalistas de ${mesCurto(a.mes)}`);
  }

  private async responderDeQuem(a: Extract<Acao, { acao: 'de_quem' }>, quem: { nome: string } | 'nenhum' | null, g: Gestor, now: Date): Promise<string[]> {
    const p = (await this.perguntaAberta(g.indice, now))!;
    if (quem === 'nenhum' || !quem) {
      await M.resolverDuvida(this.d.db, a.comprovante);
      await this.encerrar(p, g.indice);
      return ['Deixei esse comprovante de lado'];
    }
    const m = await M.lerMes(this.d.db, a.mes);
    const r = this.resolver([quem.nome], m ? m.itens : []);
    if (typeof r === 'string') return [r];
    const item = m!.itens.find((i) => i.jogadorId === r[0].jogadorId)!;
    if (item.situacao === 'paga') return [`${item.nome} já estava com a mensalidade paga. De quem mais pode ser? Se não for de ninguém, responde *ignora*`];
    await M.resolverDuvida(this.d.db, a.comprovante);
    await this.encerrar(p, g.indice);
    try {
      return await this.aplicar({ acao: 'pagou', mes: a.mes, pessoas: r }, g, now);
    } catch (e) {
      if (e instanceof M.ErroMensalidade) return [e.message];
      throw e;
    }
  }

  // ---- Mensagens -----------------------------------------------------------------

  /** Quem quer entrar e ainda não é mensalista do mês. */
  private querem(m: M.MesAberto): Promise<string[]> {
    return interessadosDoMes(this.d.db, m.itens.filter((i) => i.situacao !== 'retirada' && i.situacao !== 'cancelada'));
  }

  /** A lista do mês para quem cuida: com quem saiu sem pagar e quanto entrou. */
  private async listaComTotal(m: M.MesAberto, now: Date): Promise<string[]> {
    const fora = m.itens.filter((i) => i.situacao === 'retirada');
    const pg = soma(pagos(m));
    return [
      listaDoMesAberto(m, await this.querem(m), now),
      ...(fora.length ? [`${nomes(fora)} ${plural(fora.length, 'saiu', 'saíram')} da lista sem pagar`] : []),
      `Entrou ${reais(pg)} de ${reais(pg + soma(devedores(m)))}`,
    ];
  }

  async quantoFalta(mes: string): Promise<string> {
    const m = await M.lerMes(this.d.db, mes);
    const dv = m ? devedores(m) : [];
    return dv.length ? `${plural(dv.length, 'Falta', 'Faltam')} ${nomes(dv)}` : 'Todo mundo pagou';
  }

  /** O outro organizador fica sabendo; o que não sai agora fica guardado para a rotina. */
  private async contarAoOutro(g: Gestor, partes: string[]): Promise<void> {
    // No grupo de organização todo mundo já viu a resposta; feito no privado, conta lá.
    if (this.org) {
      if (g.local !== this.org) this.contarNaOrg(partes);
      return;
    }
    for (let i = 0; i < this.d.gestores; i++) {
      if (i === g.indice) continue;
      // Sem esperar: cada envio "digita" por segundos e seguraria a resposta de quem pediu.
      this.ultimaFoiPergunta.delete(i);
      void this.d.enviarGestor(i, partes, { esperar: true }).catch(async (e) => {
        this.d.log(`mensalistas: aviso ao outro organizador fica para depois: ${(e as Error).message}`);
        await M.guardarRecado(this.d.db, String(i), partes, new Date()).catch(() => {});
      });
    }
  }

  private contarNaOrg(partes: string[]): void {
    if (this.ultimaFoiPergunta.get(0) === this.org) this.ultimaFoiPergunta.delete(0);
    void this.d.enviarGestor(0, partes, { esperar: true }).catch(async (e) => {
      this.d.log(`mensalistas: aviso ao grupo de organização fica para depois: ${(e as Error).message}`);
      await M.guardarRecado(this.d.db, '0', partes, new Date()).catch(() => {});
    });
  }

  private async tentarGrupo(partes: string[]): Promise<boolean> {
    try {
      await this.d.enviarGrupo(partes);
      return true;
    } catch (e) {
      this.ultimaFalhaNoGrupo = (e as Error).message;
      this.d.log(`mensalistas: mensagem no grupo não saiu: ${(e as Error).message}`);
      return false;
    }
  }

  /** O porquê de verdade quando o grupo não recebeu (não culpa o horário de silêncio por tudo). */
  private naoSaiuNoGrupo(): string[] {
    const e = this.ultimaFalhaNoGrupo;
    if (/duplicate_content/.test(e)) return ['Não saiu: essa mesma mensagem acabou de ir pro grupo, e o WhatsApp não deixa repetir igualzinho'];
    if (/silêncio|silencio|quiet_hours|23:00/.test(e)) return ['Não consegui mandar no grupo agora. Entre 22h e 8h eu não começo conversa'];
    return ['Não consegui mandar no grupo agora, o WhatsApp não deixou. Tenta de novo daqui a pouco'];
  }

  /** O aviso de abertura no grupo (uma vez por mês). */
  async avisarAbertura(mes: string, now: Date): Promise<boolean> {
    const m = await M.lerMes(this.d.db, mes);
    if (!m) return false;
    if ((await M.avisosDoMes(this.d.db, mes)).has('abertura')) return true;
    if (!(await this.tentarGrupo(partesDaAbertura(m, this.d.pixChave, now, await this.querem(m))))) return false;
    await M.anotarAviso(this.d.db, mes, 'abertura', now);
    return true;
  }

  async lembrarNoGrupo(mes: string, now: Date, extra?: string): Promise<boolean | 'ninguem'> {
    const m = await M.lerMes(this.d.db, mes);
    const l = m ? cobraveis(m, now) : [];
    if (!m || !l.length) return 'ninguem';
    if (!(await this.tentarGrupo([...partesDoLembrete(m, l, this.d.pixChave, now), ...(extra ? extra.split('\n') : [])]))) return false;
    await M.anotarAviso(this.d.db, mes, `lembrete:${dataDe(now)}`, now);
    return true;
  }

  /**
   * A mesma pergunta a todos que cuidam. Não atropela outra pergunta nem um comando que espera
   * confirmação. Devolve se saiu para alguém.
   */
  async perguntarATodos(acao: Acao, partes: string[], texto: string, now: Date, horas: number): Promise<boolean> {
    for (let i = 0; i < this.d.gestores; i++) {
      const outra = await this.perguntaAberta(i, now);
      // O "quer ver os comandos?" da apresentação não segura as perguntas do mês.
      // A da lista também não: acertar os mensalistas vem antes (e "solta a lista" vale a qualquer hora).
      if (outra && !outra.oferta && !['comandos', 'lista', 'completar'].includes(outra.acao.acao)) return false;
    }
    const grupo = `${acao.acao}:${now.getTime()}`;
    const p: Pergunta = { acao, texto, grupo, ate: new Date(now.getTime() + horas * 3_600_000).toISOString(), ...this.noAviso() };
    let saiu = false;
    for (let i = 0; i < this.d.gestores; i++) {
      try {
        await this.d.enviarGestor(i, partes);
        await M.guardarPergunta(this.d.db, String(i), JSON.stringify(p), now);
        this.marcarPergunta(i);
        saiu = true;
      } catch (e) {
        this.d.log(`mensalistas: pergunta a um organizador não saiu: ${(e as Error).message}`);
      }
    }
    return saiu;
  }

  /** A apresentação, uma vez na vida para cada um; termina perguntando se quer ver os comandos. */
  async apresentar(now: Date): Promise<void> {
    const ja = await M.avisosDoMes(this.d.db, 'sempre');
    for (let i = 0; i < this.d.gestores; i++) {
      if (ja.has(`apresentacao:${i}`) || (await this.perguntaAberta(i, now))) continue;
      try {
        await this.d.enviarGestor(i, APRESENTACAO);
        await M.anotarAviso(this.d.db, 'sempre', `apresentacao:${i}`, now);
        // O que ela já contou não volta como novidade.
        await M.anotarAviso(this.d.db, 'sempre', `novidades:${DIA_DA_APRESENTACAO}:${i}`, now);
        const p: Pergunta = { acao: { acao: 'comandos' }, texto: 'mandar os comandos de mensalistas', grupo: null, ate: new Date(now.getTime() + 24 * 3_600_000).toISOString() };
        await M.guardarPergunta(this.d.db, String(i), JSON.stringify(p), now);
        this.marcarPergunta(i);
      } catch (e) {
        this.d.log(`mensalistas: apresentação fica para depois: ${(e as Error).message}`);
      }
    }
  }

  /** A resposta que completa um pedido pela metade; `null`: não completa. */
  private async completar(a: Extract<Acao, { acao: 'completar' }>, texto: string, now: Date): Promise<Pedido | null> {
    const p = a.pedido;
    const t = normalizarNome(texto).replace(/[.!?]+$/u, '').trim();
    if (a.falta === 'ate' && p.tipo === 'agendar') {
      const q = lerQuando(texto, now) ?? lerQuando(`${p.quando} ${texto}`, now);
      return q instanceof Date ? { ...p, quando: lerQuando(texto, now) instanceof Date ? texto : `${p.quando} ${texto}` } : null;
    }
    if (a.falta === 'ate') return 'ate' in p && (p.tipo === 'prazo' ? lerPrazo(texto, now) : lerData(t, now)) ? { ...p, ate: texto.trim() } : null;
    if (a.falta === 'mes') {
      const mes = numeroDoMes(t.replace(/^(?:foi |e |de |do |a de |o de )+/u, ''));
      return mes !== undefined && p.tipo === 'pagou' ? { ...p, mes } : null;
    }
    if (a.falta === 'divida') {
      if (p.tipo !== 'pagou') return null;
      const mensal = /mensal|mes(?: |$)/u.test(t);
      const diaria = /diari/u.test(t);
      // A diária segue o caminho dela (a frase de sempre); aqui só a mensalidade.
      return mensal && !diaria ? { ...p, certo: true } : null;
    }
    const nome = lerResposta(texto)?.tipo === 'sim' ? a.sugestao : lerDeQuem(texto);
    const novo = typeof nome === 'string' ? (nome === 'nenhum' ? null : nome) : nome?.nome;
    if (!novo || !a.errado) return null;
    // Só vale se for mesmo alguém: "espera aí" não é nome.
    const achou = this.achar(novo, await this.todos());
    if (!achou || 'varios' in achou) return null;
    const troca = (x: string) => (normalizarNome(x) === normalizarNome(a.errado!) ? achou.nome : x);
    if ('nomes' in p) return { ...p, nomes: p.nomes.map(troca) } as Pedido;
    if ('nome' in p) return { ...p, nome: troca(p.nome) };
    if (p.tipo === 'trocar') return { ...p, sai: troca(p.sai), entra: troca(p.entra) };
    return null;
  }

  /** Nenhuma resposta termina no vazio: se não terminou perguntando, diz o que vem agora (ou oferece o próximo passo). */
  private async conduzir(partes: string[], g: Gestor, now: Date, antes: number): Promise<string[]> {
    if (!partes.length || !this.fim || this.quantasPerguntas(g.indice) !== antes || /\?\s*$/u.test(partes.at(-1)!)) return partes;
    const { db } = this.d;
    // Uma pergunta que ficou para trás volta, em vez de sumir.
    const aberta = await this.perguntaAberta(g.indice, now);
    if (aberta && aberta.acao.acao !== 'comandos' && !aberta.oferta) {
      this.marcarPergunta(g.indice, g.local ?? '');
      return [...partes, this.retomada(aberta)];
    }
    const mes = mesDaVez(now);
    const aberto = await M.lerMes(db, mes);
    if (!aberto) return [...partes, ...(await this.proximoPasso(mes, g, now))];
    const faltam = cobraveis(aberto, now);
    const avisos = await M.avisosDoMes(db, mes);
    const hora = new Date(now.getTime() - 3 * 3_600_000).getUTCHours();
    if (faltam.length) {
      const lembrou = avisos.has(`lembrete:${dataDe(now)}`);
      const oferecido = now.getTime() - (this.ofereciLembrar.get(g.indice) ?? 0) < ENTRE_OFERTAS_MS;
      if (aberto.semLembrete) return [...partes, 'Quando cair algum comprovante eu te aviso'];
      if (this.fim === 'espera') return [...partes, 'Quando cair algum comprovante eu te aviso'];
      if (lembrou || oferecido || hora < 9 || hora >= 20) return [...partes, lembrou ? 'Hoje eu já lembrei no grupo, e quando cair algum eu te aviso' : 'Quando cair algum comprovante eu te aviso'];
      this.ofereciLembrar.set(g.indice, now.getTime());
      await this.confirmar({ acao: 'lembrar', mes }, g, now, undefined, null, true);
      // A resposta já disse quem falta? Não repete os nomes.
      const jaDisse = partes.some((x) => /^Faltam? |^Mensalistas de \S+ - /u.test(x));
      return [...partes, `${jaDisse ? '' : `${plural(faltam.length, 'Falta', 'Faltam')} ${nomes(faltam)}. `}Quer que eu lembre no grupo?`];
    }
    const vagas = MAX_MENSALISTAS - (await M.nomesDosMensalistas(db, mes)).length;
    const querem = await M.listarInteressados(db);
    if (vagas > 0 && querem.length && mesDeEntrada(now) === mes) {
      const entra = { jogadorId: querem[0].jogadorId, nome: querem[0].nome };
      await this.confirmar({ acao: 'botar', mes, pessoas: [entra] }, g, now, undefined, null, true);
      return [...partes, `Tem vaga e ${entra.nome} quer entrar. Coloco nos mensalistas?`];
    }
    return [...partes, 'Por aqui tá tudo certo com a mensalidade, qualquer coisa me chama'];
  }

  private retomada(p: Pergunta): string {
    const a = p.acao;
    switch (a.acao) {
      case 'abrir':
        return `E a mensalidade de ${mesCurto(a.mes)}, posso abrir?`;
      case 'valor':
        return `E quanto fica a mensalidade de ${mesCurto(a.mes)}?`;
      case 'prazo':
        return 'E até quando o pessoal pode pagar? Pode ser um dia ou *sem data*';
      case 'lista':
        return 'E a lista de quarta, solto agora ou espero?';
      case 'lembrar':
        return 'E aí, lembro no grupo quem falta?';
      case 'lembrete_marcado':
        return `E o lembrete das ${a.hora}h no grupo, pode ser?`;
      case 'divulgar':
        return 'E aí, mando os mensalistas no grupo?';
      case 'aviso':
        return 'E aquele aviso, mando no grupo?';
      case 'agendar':
        return `E o de ${quandoEmTexto(new Date(a.em), new Date())}, marco?`;
      case 'de_quem':
        return 'E aquele comprovante, de quem é?';
      case 'completar':
        return 'E aquele pedido que ficou faltando, qual é?';
      case 'tirar':
      case 'botar':
      case 'pagou':
      case 'nao_pagou':
      case 'dispensa':
        return `E sobre ${nomes(a.pessoas)}, confirma?`;
      default:
        return `E sobre isso: ${p.texto}. Confirma?`;
    }
  }

  /** A pergunta saiu nesta mesma mensagem: ninguém respondeu ainda (a IA não pode confirmar pela pessoa). */
  perguntouAgora(indice: number, now: Date): boolean {
    return this.perguntadaEm.get(indice) === now.getTime();
  }

  /** Depois de responder outro assunto no privado: a pergunta em aberto volta, uma vez só. */
  async retomar(indice: number, now: Date, local = ''): Promise<string | null> {
    const p = await this.perguntaAberta(indice, now);
    if (p && (p.local ?? '') !== local) return null;
    if (!p || p.oferta || p.acao.acao === 'comandos') return null;
    const chave = `${p.acao.acao}:${p.ate}`;
    if (this.retomadas.get(indice) === chave) return null;
    this.retomadas.set(indice, chave);
    return this.retomada(p);
  }

  /** A retomada saiu: um "sim" agora é para ela. */
  retomou(indice: number, local = ''): void {
    this.marcarPergunta(indice, local);
  }

  // ---- Antes de ir ao grupo ----

  private resumoDoPrazo(m: M.MesAberto | null): string {
    if (!m) return 'com o Pix';
    return `${reais(m.valorCentavos)} ${m.vencimento === SEM_DATA ? 'sem data limite' : `até ${diaCurto(m.vencimento, m.mes)}`}${this.d.pixChave ? ', com a chave Pix' : ''}`;
  }

  /** O texto que vai ao grupo, parte por parte. */
  private async textoDoGrupo(a: Acao, now: Date): Promise<string[]> {
    const { db } = this.d;
    const extra = 'extra' in a && a.extra ? a.extra.split('\n') : [];
    if (a.acao === 'aviso') return [...a.partes, ...extra];
    if (a.acao === 'agendar') {
      if (a.oque === 'aviso') return [...(a.partes ?? []), ...extra];
      return [...(await this.textoDoGrupo({ acao: a.oque, mes: mesDaVez(now) }, now)), ...extra];
    }
    if (a.acao === 'lembrar' || a.acao === 'divulgar') {
      const m = await M.lerMes(db, a.mes);
      if (!m) return [];
      return [...(a.acao === 'lembrar' ? partesDoLembrete(m, cobraveis(m, now), this.d.pixChave, now) : partesDaDivulgacao(m, this.d.pixChave, now, await this.querem(m))), ...extra];
    }
    if (a.acao === 'abrir') {
      const c = await M.lerConfig(db);
      const { mensalistas, novos } = await M.listaParaAbrir(db, a.mes);
      const l = [...mensalistas, ...(now < inicioJogo(primeiraQuarta(a.mes)) ? novos : [])].filter((x) => !a.fora.some((f) => f.jogadorId === x.jogadorId));
      const itens = l.map((x) => ({ jogadorId: x.jogadorId, nome: x.nome, situacao: 'aberta' as const }));
      return partesDaAbertura({ mes: a.mes, valorCentavos: c?.valorCentavos ?? 0, vencimento: a.vence ?? vencimentoDe(a.mes, now), semLembrete: false, abertaEm: now, itens: itens as unknown as M.ItemDoMes[] }, this.d.pixChave, now, await interessadosDoMes(db, itens));
    }
    return [];
  }

  private tipoDaPrevia(a: Acao): string {
    return a.acao === 'agendar' ? a.oque : a.acao;
  }

  private async lerPrevias(): Promise<Previas> {
    try {
      const v = JSON.parse((await lerRecado(this.d.db, PREVIAS)) ?? '{}') as Previas;
      return v && typeof v === 'object' ? v : {};
    } catch {
      return {};
    }
  }

  private async vaiDireto(tipo: string): Promise<boolean> {
    const p = (await this.lerPrevias())[tipo];
    return !!p && (p.direto === true || p.seguidas >= APRENDE_COM);
  }

  /** Aprovou sem mexer: conta para aprender. */
  private async aprovouPrevia(tipo: string, now: Date): Promise<boolean> {
    const l = await this.lerPrevias();
    const seguidas = (l[tipo]?.seguidas ?? 0) + 1;
    l[tipo] = { ...l[tipo], seguidas };
    await gravarRecado(this.d.db, PREVIAS, JSON.stringify(l), now);
    return seguidas === APRENDE_COM;
  }

  /** Disse que não, ou mudou o texto: volta a perguntar. */
  private async esquecerPrevia(tipo: string, now: Date): Promise<void> {
    const l = await this.lerPrevias();
    if (!l[tipo]) return;
    l[tipo] = { seguidas: 0 };
    await gravarRecado(this.d.db, PREVIAS, JSON.stringify(l), now);
  }

  /** `null`: pode mandar. Senão, a pergunta (a quem pediu ou a quem manda na pelada). */
  private async passarPelaPrevia(a: Acao, g: Gestor, now: Date): Promise<string[] | null> {
    const tipo = this.tipoDaPrevia(a);
    const dono = this.d.dono ?? this.d.gestores - 1;
    if ('visto' in a && a.visto) {
      if (!(await this.vaiDireto(tipo)) && g.indice === dono && (await this.aprovouPrevia(tipo, now))) this.aprendeu.add(g.indice);
      return null;
    }
    if (await this.vaiDireto(tipo)) return null;
    const vista = { ...a, visto: true } as Acao;
    const frase =
      a.acao === 'abrir'
        ? `Envio no grupo avisando que abriu a mensalidade de ${mesCurto(a.mes)}, ${a.vence === SEM_DATA ? 'sem data limite' : `até ${diaCurto(a.vence!, a.mes)}`}, com o valor, os nomes${this.d.pixChave ? ', a chave Pix' : ''} e pedindo o comprovante${a.fora.length ? `, sem ${nomes(a.fora)}` : ''}, certo?`
        : await this.frase(a, now);
    if (g.indice === dono) return this.confirmar(vista, g, now, frase);
    try {
      await this.d.enviarGestor(dono, [`${g.nome} pediu pra mandar no grupo`, frase]);
    } catch (e) {
      // Sem conseguir falar com quem manda na pelada, quem pediu decide.
      this.d.log(`mensalistas: a prévia fica com quem pediu: ${(e as Error).message}`);
      return this.confirmar(vista, g, now, frase);
    }
    const p: Pergunta = { acao: vista, texto: frase, grupo: null, ate: new Date(now.getTime() + 20 * 3_600_000).toISOString(), ...this.noAviso() };
    await M.guardarPergunta(this.d.db, String(dono), JSON.stringify(p), now);
    this.marcarPergunta(dono);
    return ['Mandei pra quem manda na pelada dar o ok, e assim que responder eu envio no grupo'];
  }

  /** O que estava marcado e chegou a hora. */
  async fazerAgendados(now: Date): Promise<void> {
    const { db } = this.d;
    const vencidos = (await lerAgendados(db)).filter((a) => new Date(a.em) <= now);
    for (const a of vencidos) {
      const atraso = now.getTime() - new Date(a.em).getTime();
      const extra = a.partes?.length ? a.partes.join('\n') : undefined;
      let fez: boolean | 'ninguem' = false;
      // Passou do dia (robô desligado): não manda fora de hora, conta a quem pediu.
      const velho = atraso > 6 * 3_600_000;
      if (!velho) {
        const mes = mesDaVez(now);
        if (a.oque === 'lembrar') fez = await this.lembrarNoGrupo(mes, now, extra);
        else if (a.oque === 'aviso') fez = await this.tentarGrupo(a.partes ?? []);
        else {
          const m = await M.lerMes(db, mes);
          fez = m ? await this.tentarGrupo([...partesDaDivulgacao(m, this.d.pixChave, now, await this.querem(m)), ...(a.partes ?? [])]) : 'ninguem';
        }
      }
      if (!fez && !velho) continue; // não saiu agora: tenta na próxima volta
      await tirarAgendados(db, [a.id], now);
      const contar = velho ? [`Não consegui mandar o que tava marcado pra ${quandoEmTexto(new Date(a.em), now)}, eu tava fora do ar`, 'Mando agora? É só falar'] : fez === 'ninguem' ? ['Chegou a hora do lembrete, mas não falta ninguém pagar, então não mandei'] : ['Mandei no grupo o que tu tinha marcado'];
      await this.d.enviarGestor(a.quem, contar).catch(async () => M.guardarRecado(db, String(a.quem), contar, now));
    }
  }

  // ---- O próximo passo: o robô leva até o fim, em vez de parar em "configurado" ----

  /** Abrir o mês; sem o valor, pergunta o valor e segue daí. */
  private async querAbrir(a: Extract<Acao, { acao: 'abrir' }>, g: Gestor, now: Date): Promise<string[]> {
    if (await M.lerConfig(this.d.db)) return this.confirmar(a, g, now);
    return this.confirmar({ acao: 'valor', mes: a.mes, fora: a.fora, ...(a.vence ? { vence: a.vence } : {}), abrir: true }, g, now, `Bora. Só preciso saber: quanto é a mensalidade de ${mesCurto(a.mes)}?`);
  }

  /** O mês não está aberto: oferece abrir, sem passar por cima de outra pergunta que já espera resposta. */
  private async ofereceAbrir(mes: string, g: Gestor, now: Date, antes: string[]): Promise<string[]> {
    const outra = await this.perguntaAberta(g.indice, now);
    if (outra && !['comandos', 'lista', 'abrir', 'valor', 'completar'].includes(outra.acao.acao)) return [...antes, 'Quando quiser abrir, manda *abre a mensalidade*'];
    if (outra?.acao.acao === 'abrir') {
      this.marcarPergunta(g.indice, g.local ?? '');
      return [...antes, 'Posso abrir?'];
    }
    if (!(await M.lerConfig(this.d.db))) return [...antes, ...(await this.confirmar({ acao: 'valor', mes, fora: [], abrir: true }, g, now, 'Pra abrir só falta o valor. Quanto é a mensalidade?'))];
    await this.confirmar({ acao: 'abrir', mes, fora: [] }, g, now);
    return [...antes, 'Quer que eu abra?'];
  }

  /** Depois de mexer em quem é mensalista, com o mês fechado e chegando: o que falta para abrir. */
  private async proximoPasso(mes: string, g: Gestor, now: Date): Promise<string[]> {
    const primeira = primeiraQuarta(mes);
    const perto = Date.parse(`${primeira}T12:00:00Z`) - Date.parse(`${dataDe(now)}T12:00:00Z`);
    if (perto < 0 || perto > 6 * 86_400_000 || now >= inicioJogo(primeira) || (await M.lerMes(this.d.db, mes))) return [];
    if (await this.perguntaAberta(g.indice, now).then((o) => o && !['comandos', 'lista', 'abrir'].includes(o.acao.acao))) return [];
    if (!(await M.lerConfig(this.d.db))) return this.confirmar({ acao: 'valor', mes, fora: [], abrir: true }, g, now, 'Se mais ninguém sai nem entra, me diz quanto é a mensalidade que a gente abre');
    await this.confirmar({ acao: 'abrir', mes, fora: [] }, g, now, undefined, null, true);
    return ['Mais alguém sai ou entra? Se tá certo assim, posso abrir a cobrança'];
  }

  // ---- A data limite ----

  /** Antes de abrir, a data limite se combina com o dono da pelada. */
  private async combinarPrazo(a: Extract<Acao, { acao: 'abrir' }>, g: Gestor, now: Date): Promise<string[]> {
    const dono = this.d.dono ?? this.d.gestores - 1;
    const prazo: Acao = { acao: 'prazo', mes: a.mes, fora: a.fora, quem: g.nome };
    if (g.indice === dono) return this.confirmar(prazo, g, now);
    const texto = await this.frase(prazo, now);
    const p: Pergunta = { acao: prazo, texto, grupo: null, ate: new Date(now.getTime() + 20 * 3_600_000).toISOString(), ...this.noAviso() };
    try {
      await this.d.enviarGestor(dono, [`${g.nome} quer abrir a mensalidade de ${mesCurto(a.mes)}`, texto]);
    } catch (e) {
      this.d.log(`mensalistas: a data limite fica com quem pediu: ${(e as Error).message}`);
      return this.confirmar(prazo, g, now);
    }
    await M.guardarPergunta(this.d.db, String(dono), JSON.stringify(p), now);
    this.marcarPergunta(dono);
    return ['Boa, só vou combinar a data limite com quem manda na pelada e aí solto no grupo', 'Se quiser resolver já, me manda *a data limite da mensalidade é dia 10* ou *sem data limite*'];
  }

  private async abrirCom(a: Extract<Acao, { acao: 'prazo' }>, vence: string, g: Gestor, now: Date): Promise<string[]> {
    for (let i = 0; i < this.d.gestores; i++) {
      const l = await M.lerPergunta(this.d.db, String(i));
      if (l && (JSON.parse(l.dados) as Pergunta).acao.acao === 'prazo') await M.apagarPergunta(this.d.db, String(i));
    }
    const r = await this.aplicar({ acao: 'abrir', mes: a.mes, fora: a.fora, vence, quem: a.quem }, g, now);
    return [`Fechado, ${vence === SEM_DATA ? 'sem data limite' : `até ${diaCurto(vence, a.mes)}`}`, ...r];
  }

  // ---- A lista da semana no começo do mês ----

  /**
   * A lista da semana pode ir ao grupo? Na semana da primeira pelada do mês, só depois de os mensalistas
   * estarem acertados (a mensalidade aberta) ou de alguém mandar soltar.
   */
  async listaLiberada(now: Date): Promise<boolean> {
    const mes = mesDaVez(now);
    const quarta = proximaQuarta(now);
    if (quarta !== primeiraQuarta(mes) || (await M.lerMes(this.d.db, mes))) return true;
    return (await M.avisosDoMes(this.d.db, mes)).has(`lista-solta:${quarta}`);
  }

  private async decidirLista(mes: string, quarta: string, r: 'solta' | 'segura', g: Gestor, now: Date): Promise<string[]> {
    const { db } = this.d;
    for (let i = 0; i < this.d.gestores; i++) {
      const l = await M.lerPergunta(db, String(i));
      if (l && (JSON.parse(l.dados) as Pergunta).acao.acao === 'lista') await M.apagarPergunta(db, String(i));
    }
    if (r === 'solta') {
      this.fim = 'passo';
      await M.anotarAviso(db, mes, `lista-solta:${quarta}`, now);
      await M.apagarAviso(db, mes, `lista-segura:${quarta}`);
      await this.contarAoOutro(g, [`${g.nome} mandou soltar a lista de quarta`]);
      return [this.variante(['Fechou, vou soltar a lista', 'Beleza, já já a lista sai lá', 'Tranquilo, solto a lista'])];
    }
    await M.anotarAviso(db, mes, `lista-segura:${quarta}`, now);
    await M.apagarAviso(db, mes, `lista-solta:${quarta}`);
    await this.contarAoOutro(g, [`${g.nome} pediu pra segurar a lista de quarta até acertar os mensalistas`]);
    return ['Beleza, seguro a lista', 'Quando quiser é só mandar *solta a lista*, e se a mensalidade abrir antes eu solto'];
  }

  /**
   * Com a lista segurada, pergunta ao dono da pelada se solta ou espera. Sem resposta em 4 horas, pergunta
   * também aos outros que cuidam; quem mandou esperar ouve a pergunta de novo só no dia seguinte.
   */
  async perguntarDaLista(now: Date, jaSaiu: boolean): Promise<void> {
    if (await this.listaLiberada(now)) return;
    const mes = mesDaVez(now);
    const quarta = proximaQuarta(now);
    const hoje = dataDe(now);
    const avisos = await M.avisosDoMes(this.d.db, mes);
    const antes = avisos.get(`perguntou-lista:${quarta}`);
    const segura = avisos.get(`lista-segura:${quarta}`);
    if (segura && dataDe(segura) === hoje) return;
    // Acabou de se apresentar: deixa a pessoa responder primeiro.
    const apresentei = (await M.avisosDoMes(this.d.db, 'sempre')).get(`apresentacao:${this.d.dono ?? this.d.gestores - 1}`);
    if (apresentei && now.getTime() - apresentei.getTime() < 45 * 60_000) return;
    if (antes && dataDe(antes) === hoje && now.getTime() - antes.getTime() < 4 * 3_600_000) return;
    const dono = this.d.dono ?? this.d.gestores - 1;
    const quem = antes && !segura ? [...Array(this.d.gestores).keys()] : [dono];
    const partes = antes
      ? ['E a lista de quarta, solto agora ou continuo segurando?']
      : jaSaiu
        ? [`Já soltei a lista de quarta, mas os mensalistas de ${mesCurto(mes)} ainda não tão acertados`, 'Continuo mandando ou espero vocês acertarem?']
        : ['Começo de mês, então antes de soltar a lista de quarta quero ver contigo', `Os mensalistas de ${mesCurto(mes)} ainda não tão acertados`, 'Solto a lista agora ou espero vocês acertarem?'];
    // Perto da hora, quem decide precisa saber do prazo.
    if (antes && hoje === quarta && now < prazoMensalista(quarta)) partes.unshift('Hoje às 14h fecha o prazo dos mensalistas confirmarem');
    let saiu = false;
    for (const i of quem) {
      if (await this.perguntaAberta(i, now).then((o) => o && o.acao.acao !== 'comandos' && o.acao.acao !== 'lista')) continue;
      try {
        await this.d.enviarGestor(i, partes);
        const p: Pergunta = { acao: { acao: 'lista', mes, quarta }, texto: 'soltar a lista de quarta no grupo agora ou esperar acertar os mensalistas', grupo: null, ate: new Date(now.getTime() + 20 * 3_600_000).toISOString(), ...this.noAviso() };
        await M.guardarPergunta(this.d.db, String(i), JSON.stringify(p), now);
        this.marcarPergunta(i);
        saiu = true;
      } catch (e) {
        this.d.log(`lista: a pergunta fica para depois: ${(e as Error).message}`);
      }
    }
    if (saiu) await M.anotarAviso(this.d.db, mes, `perguntou-lista:${quarta}`, now);
  }

  /** O que mudou na atualização, uma vez para cada um; espera a pessoa responder o que ela já tem em aberto. */
  async contarNovidades(novidades: Novidades | null, now: Date): Promise<void> {
    if (!novidades) return;
    const partes = partesDasNovidades(novidades.linhas);
    if (!partes.length) return;
    const ja = await M.avisosDoMes(this.d.db, 'sempre');
    for (let i = 0; i < this.d.gestores; i++) {
      const chave = `novidades:${novidades.dia}:${i}`;
      if (!ja.has(`apresentacao:${i}`) || ja.has(chave) || (await this.perguntaAberta(i, now))) continue;
      try {
        await this.d.enviarGestor(i, partes);
        await M.anotarAviso(this.d.db, 'sempre', chave, now);
        this.ultimaFoiPergunta.delete(i);
      } catch (e) {
        this.d.log(`novidades: ficam para depois: ${(e as Error).message}`);
      }
    }
  }

  /** Recado a todos que cuidam: guardado no banco e entregue já, se der; senão, pela rotina. */
  async recado(partes: string[], now: Date): Promise<void> {
    for (let i = 0; i < this.d.gestores; i++) await M.guardarRecado(this.d.db, String(i), partes, now);
    await this.entregarRecados();
  }

  /** Entrega os recados guardados; para no primeiro que não sair para cada um. */
  async entregarRecados(): Promise<void> {
    const parou = new Set<string>();
    for (const r of await M.recadosGuardados(this.d.db)) {
      if (parou.has(r.para)) continue;
      try {
        await this.d.enviarGestor(Number(r.para), r.partes);
        this.ultimaFoiPergunta.delete(Number(r.para));
        await M.apagarRecado(this.d.db, r.id);
      } catch (e) {
        parou.add(r.para);
        this.d.log(`mensalistas: recado fica para depois: ${(e as Error).message}`);
      }
    }
  }
}
