import type { AnuncioGuardado, PropostaGuardada } from './sorteio-zap';
import type { Cobranca } from './cobranca';
import { horaDaLista } from './segunda';
import { dataDe, inicioJogo, prazoMensalista } from '@/domain/tempo';
import { haMudanca, mudancas, type FotoDaLista } from './foto';

export type TipoMensagem = 'abertura' | 'primeira' | 'rodada' | 'lembrete' | 'prazo' | 'cancelada' | 'voltou' | 'pendentes';

/** `rodada` = ISO do :00/:30 em que a mensagem saiu. */
export type Envio = { quando: string; rodada: string; tipo: TipoMensagem; foto: FotoDaLista };

export type EstadoDoRobo = {
  ultimo: Envio | null;
  /** `dataQuarta` da semana cuja abertura já foi anunciada. */
  aberturaEnviada: string | null;
  grupoId: string | null;
  /** Nome do grupo na hora do `robo:configurar` (só para mostrar ao usuário). */
  grupoNome?: string | null;
  /** Times propostos esperando os votos dos organizadores (sobrevive a reinício). */
  proposta?: PropostaGuardada | null;
  /** Times confirmados esperando quem propôs mandar no grupo. */
  anuncio?: AnuncioGuardado | null;
  /** Data ('YYYY-MM-DD') do último resumo do fim da pelada (sai uma vez por noite). */
  resumoEnviado?: string | null;
  /** `dataQuarta` da semana cujo bom dia de segunda já saiu. */
  bomDiaEnviado?: string | null;
  /** Data do último lembrete do Pix aos diaristas. */
  lembreteEnviado?: string | null;
  /** O Pix dos diaristas da última pelada (comprovantes até o dia seguinte). */
  cobranca?: Cobranca | null;
  /** Desde quando este robô guarda estado (ISO): o fim de pelada de uma noite anterior não é dele. */
  desde?: string | null;
};

const MEIA_HORA_MS = 30 * 60 * 1000;
const HORA_MS = 60 * 60 * 1000;
/** Sem mudança na lista mas com alguém sem confirmar: a lista sai de novo depois deste tempo do último envio. */
export const INTERVALO_PENDENTES_MS = 90 * 60 * 1000;
/** A rodada só sai nos primeiros minutos do :00/:30 (Mac que acorda no meio espera a próxima). */
const TOLERANCIA_RODADA_MS = 5 * 60 * 1000;
// Recife é sempre UTC-03:00 (sem horário de verão), como em tempo.ts.
const OFFSET_RECIFE_MS = -3 * HORA_MS;

/** Arredonda para baixo ao :00/:30. */
export function rodadaDe(now: Date): Date {
  return new Date(Math.floor(now.getTime() / MEIA_HORA_MS) * MEIA_HORA_MS);
}

export function emSilencio(now: Date): boolean {
  const hora = new Date(now.getTime() + OFFSET_RECIFE_MS).getUTCHours();
  return hora >= 23 || hora < 8;
}

export function decidir(now: Date, foto: FotoDaLista, estado: EstadoDoRobo): TipoMensagem | null {
  const data = foto.dataQuarta;
  // A primeira lista da semana: segunda 14:00, ou a faixa de ROBO_LISTA_HORARIO.
  const segunda14 = horaDaLista(data);
  if (now < segunda14 || now >= inicioJogo(data)) return null;
  if (emSilencio(now)) return null;

  const rodada = rodadaDe(now);
  if (estado.ultimo?.rodada === rodada.toISOString()) return null;

  const anterior = estado.ultimo && estado.ultimo.foto.dataQuarta === data ? estado.ultimo.foto : null;

  const cancelada = foto.estadoManual === 'cancelada';
  const eraCancelada = anterior?.estadoManual === 'cancelada';
  if (cancelada) return eraCancelada ? null : 'cancelada';
  if (eraCancelada) return 'voltou';

  if (!anterior && estado.aberturaEnviada !== data && dataDe(now) === dataDe(segunda14)) return 'abertura';

  const ms = rodada.getTime();
  const quarta12 = new Date(`${data}T12:00:00-03:00`).getTime();
  if (ms === quarta12 && Object.values(foto.jogadores).some((j) => j.tipo === 'M' && j.onde === 'pendente')) return 'lembrete';
  if (ms === prazoMensalista(data).getTime()) return 'prazo';

  if (!anterior) return 'primeira';
  if (now.getTime() - ms >= TOLERANCIA_RODADA_MS) return null;
  if (haMudanca(mudancas(anterior, foto))) return 'rodada';
  // Ninguém mexeu, mas tem gente na lista sem confirmar: lembra o grupo a cada 1h30 (a contar do último envio).
  const temPendente = Object.values(foto.jogadores).some((j) => j.onde === 'pendente');
  const ultimoEm = estado.ultimo ? new Date(estado.ultimo.quando).getTime() : 0;
  return temPendente && now.getTime() - ultimoEm >= INTERVALO_PENDENTES_MS ? 'pendentes' : null;
}

/**
 * Minutos de espera de uma rotina depois de `falhas` falhas seguidas. A primeira falha tenta de
 * novo no minuto seguinte. Rotina de hora certa (o fim da pelada) espera no máximo 5 minutos.
 */
export function esperaDepoisDeFalhar(falhas: number, temHora: boolean): number {
  const passos = temHora ? [1, 2, 5] : [1, 2, 5, 15, 30];
  return passos[Math.min(Math.max(falhas, 1), passos.length) - 1]!;
}

/** Uma cobrança mandada no grupo há menos disto cala o lembrete (o mesmo intervalo entre lembretes). */
export const COBRANCA_RECENTE_MS = 3 * 3_600_000;

/** A cobrança saiu no grupo há pouco (menos de 3 horas): o lembrete não repete. */
export function cobradaHaPouco(cobradoEm: Date, now: Date): boolean {
  const passou = now.getTime() - cobradoEm.getTime();
  return passou >= 0 && passou < COBRANCA_RECENTE_MS;
}

/**
 * O quarto de hora (de 15 em 15 minutos, no relógio) de `now`. As consultas de rotina ao banco
 * esperam a virada dele: o Neon só desliga o banco depois de 5 minutos sem consulta, e consultas
 * de minuto em minuto o deixavam ligado o dia todo (80% do mês gasto em 14/12). Alinhadas no
 * relógio, as do robô e as do Mac acordam o banco juntas.
 */
export function quartoDeHora(now: Date): number {
  return Math.floor(now.getTime() / (15 * 60_000));
}
