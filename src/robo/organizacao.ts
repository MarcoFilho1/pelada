// O grupo de organização ("Org Pelada 3.0"): os avisos que o robô começa vão para lá, uma vez só, e o que os
// organizadores combinam ali vale como no privado. Aqui ficam o achar o grupo e o "é comigo?".
import { acharJogador, normalizarNome } from '@/domain/nome';
import { chamouPeloApelido } from './chamado';
import { citacaoPedeResposta } from './citacao';
import type { Contadores } from './contadores';
import { lerPrazo, lerResposta, lerRespostaDaLista, valorSolto } from './mensalistas-comandos';
import type { MensagemRecebida } from './responder';
import { ehPodeMergear, lerDecisao } from './revisao';
import type { Grupo } from './whatsapp';

/** O `local` do grupo de organização nas perguntas e a chave dele na memória. */
export const ORG = 'organizacao';

export const nomeDoGrupoOrg = (env: Record<string, string | undefined>): string => env.ROBO_GRUPO_ORG?.trim() || 'Org Pelada 3.0';

/** De quanto em quanto tempo procura o grupo, enquanto não achar. */
export const PROCURAR_A_CADA_MS = 30 * 60_000;
/** Sem liberação no ZapGate, os avisos voltam ao privado por este tempo. */
export const TENTAR_DE_NOVO_MS = 30 * 60_000;

/** O ZapGate não deixa escrever lá (grupo não lido, ou fora de `allow_initiate`). */
export const naoLiberado = (err: unknown): boolean => /\((?:recipient_not_allowed|not_a_reply|first_contact_limit)\)/u.test((err as Error)?.message ?? '');

export class GrupoDeOrganizacao {
  private procurei = 0;
  private bloqueadoAte = 0;
  private avisei = new Set<string>();

  constructor(
    private readonly nome: string,
    private readonly contadores: Pick<Contadores, 'ler' | 'gravar'>,
    private readonly log: (linha: string) => void,
  ) {}

  private umaVez(linha: string): void {
    if (this.avisei.has(linha)) return;
    this.avisei.add(linha);
    this.log(linha);
  }

  /** O id do grupo: uma vez achado, não muda sozinho (outra pessoa pode criar um grupo com o mesmo nome). */
  get id(): string | null {
    const v = this.contadores.ler<unknown>('grupoDeOrganizacao');
    return typeof v === 'string' && v.endsWith('@g.us') ? v : null;
  }

  /** Os avisos vão para lá agora? */
  ativo(now = new Date()): boolean {
    return this.id !== null && now.getTime() >= this.bloqueadoAte;
  }

  async procurar(gruposChamados: (nome: string) => Promise<Grupo[]>, grupoDaPelada: string, now = new Date()): Promise<void> {
    if (this.id || now.getTime() - this.procurei < PROCURAR_A_CADA_MS) return;
    this.procurei = now.getTime();
    try {
      const achados = (await gruposChamados(this.nome)).filter((g) => g.id !== grupoDaPelada);
      if (achados.length === 1) {
        this.contadores.gravar('grupoDeOrganizacao', achados[0].id);
        this.log('grupo de organização achado: os avisos vão para lá');
      } else this.umaVez(achados.length ? 'grupo de organização: tem mais de um com esse nome, os avisos seguem no privado' : 'grupo de organização não achado, os avisos seguem no privado');
    } catch (err) {
      this.umaVez(`grupo de organização: não consegui procurar (${(err as Error).message})`);
    }
  }

  /** Manda lá; `false`: não vale agora (sem grupo, ou não liberado no ZapGate) e o aviso segue no privado. Outro erro é lançado. */
  async mandar(envio: (id: string) => Promise<unknown>, now = new Date()): Promise<boolean> {
    if (!this.ativo(now)) return false;
    try {
      await envio(this.id!);
      return true;
    } catch (err) {
      if (!naoLiberado(err)) throw err;
      this.bloqueadoAte = now.getTime() + TENTAR_DE_NOVO_MS;
      this.umaVez(`grupo de organização: o ZapGate não deixa escrever lá, os avisos seguem no privado (${(err as Error).message})`);
      return false;
    }
  }
}

/** Uma pergunta do robô vale como conversa aberta por este tempo. */
export const VALIDADE_DA_PERGUNTA_MS = 10 * 60_000;

/** Por quanto tempo a fala de quem pediu ainda é resposta à pergunta, sem precisar chamar. */
export const VALIDADE_DA_CONTINUACAO_MS = 3 * 60_000;

/** A pergunta do robô é a votação dos times sorteados. */
const VOTACAO = /responde \*sim\*|falta \d+ confirmar/iu;

/** A última coisa que o robô disse ali, se foi uma pergunta, e se alguém já falou de outra coisa depois. */
export class ConversaDaOrg {
  private pergunta: { texto: string; quando: number; para: string | null } | null = null;
  private falaramDepois = false;

  /** `para`: o telefone de quem o robô respondeu (aviso que ele começou: ninguém). */
  disse(partes: string[], now: Date, para: string | null = null): void {
    const texto = partes.join('\n');
    this.pergunta = /\?/u.test(partes.at(-1) ?? '') || /\?\s*$/mu.test(texto) || VOTACAO.test(texto) ? { texto, quando: now.getTime(), para } : null;
    this.falaramDepois = false;
  }

  /** Conversa entre as pessoas: se uma perguntou algo à outra, um "sim" já não é para o robô. */
  ouviu(texto: string): void {
    if (texto.includes('?')) this.falaramDepois = true;
  }

  /**
   * Quem pediu está respondendo à pergunta, do jeito que for ("manda", "pode enviar lá"): a primeira fala dessa
   * pessoa logo depois é com o robô (01/12: uma confirmação ficou sem resposta). Risada e recado a outro, não.
   */
  continua(m: MensagemRecebida): boolean {
    const p = this.pergunta;
    if (!p || !p.para || p.para !== m.remetenteTelefone || this.falaramDepois || m.citaOutro) return false;
    if (m.quando.getTime() - p.quando > VALIDADE_DA_CONTINUACAO_MS || !m.texto.trim() || m.texto.includes('@alguém')) return false;
    return !/^(?:[\s.!]|k{2,}|(?:ha|rs|he){2,}|valeu|vlw)+$/iu.test(m.texto);
  }

  aberta(now: Date): string | null {
    return this.pergunta && !this.falaramDepois && now.getTime() - this.pergunta.quando < VALIDADE_DA_PERGUNTA_MS ? this.pergunta.texto : null;
  }
}

/** O texto responde ao que o robô perguntou? Só o que a pergunta pede: um número solto não responde a um "posso abrir?". */
export function respondeAPergunta(texto: string, pergunta: string, now: Date, nomes: string[] = []): boolean {
  const t = texto.trim();
  if (!t || t.includes('?') || t.includes('@alguém')) return false;
  const p = normalizarNome(pergunta);
  const palavras = normalizarNome(t).split(/\s+/u).length;
  if (lerResposta(t)) return true;
  if (/data|ate quando|prazo|limite|quando|que dia/u.test(p) && palavras <= 12 && lerPrazo(t, now)) return true;
  if (/valor|quanto|nota|numero/u.test(p) && palavras <= 6 && (valorSolto(t) !== null || /^\d+(?:[.,]\d+)?$/u.test(t))) return true;
  if (/lista/u.test(p) && /agora|espero|segur/u.test(p) && lerRespostaDaLista(t)) return true;
  if (/de quem|quem (?:e|pagou|tira|sai|falta)|qual (?:e )?o nome|so o nome|quis dizer|quem\?/u.test(p) && palavras <= 4) {
    const soNome = t.replace(/^(?:é|eh|foi|do|da|de|é do|é da|é de)\s+/iu, '').replace(/^(?:do|da|de)\s+/iu, '').replace(/[.!]+$/u, '');
    return /^ignora$/iu.test(soNome) || acharJogador(soNome, nomes.map((nome) => ({ nome }))) !== null;
  }
  return false;
}

/** A mensagem do grupo de organização é com o robô? Devolve o pedido (sem o apelido), ou `null`. */
export function pedidoNaOrg(m: MensagemRecebida, c: { apelidos: string[]; pergunta: string | null; nomes: string[] }): string | null {
  const chamado = chamouPeloApelido(m.texto, c.apelidos);
  if (m.mencionaORobo) return m.texto;
  if (chamado !== null) return chamado;
  // A resposta ao aviso da revisão vem sem marcar o robô (02/12: o "pode mergear" das 15:49 foi ignorado).
  if (ehPodeMergear(m.texto) || lerDecisao(m.texto) !== null) return m.texto;
  // Votação dos times aberta: o "sim" solto de um organizador é voto, mesmo citando quem o chamou para votar
  // (02/12: o "Sim" que respondia à marcação de outro organizador ficou sem resposta).
  if (m.citaOutro && c.pergunta && VOTACAO.test(c.pergunta) && lerResposta(m.texto)?.tipo === 'sim' && normalizarNome(m.texto).split(/\s+/u).length <= 3) return m.texto;
  // Respondeu (citou) outra pessoa: é com ela.
  if (m.citaOutro) return null;
  if (m.respondeAoRobo && (citacaoPedeResposta(m.texto, m.citou) || lerResposta(m.texto) !== null)) return m.texto;
  if (c.pergunta && respondeAPergunta(m.texto, c.pergunta, m.quando, c.nomes)) return m.texto;
  // Citou a pergunta: vale qualquer resposta a ela, mesmo depois de conversarem de outra coisa.
  if (m.respondeAoRobo && m.citou && respondeAPergunta(m.texto, m.citou, m.quando, c.nomes)) return m.texto;
  return null;
}
