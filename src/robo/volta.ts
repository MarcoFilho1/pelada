import { textoWhatsApp } from '@/domain/copiarLista';
import type { EstadoDaSemana } from '@/server/presencas';
import { decidir, type EstadoDoRobo } from './agenda';
import { aposEnvio } from './estado';
import { fotografar } from './foto';
import { montarMensagem } from './mensagem';

export type DepsDaVolta = {
  lerLista: (now: Date) => Promise<EstadoDaSemana>;
  /** Resolve só com o envio confirmado pelo WhatsApp. */
  enviar: (texto: string) => Promise<void>;
  /** A lista que está no grupo passa a mostrar esta, no lugar; `false`: não deu, manda uma nova. */
  editarLista?: (lista: string) => Promise<boolean>;
  /** `false`: a lista está segurada (os mensalistas do mês ainda não foram acertados). */
  podeMandar?: () => Promise<boolean>;
  gravar: (estado: EstadoDoRobo) => void;
  log: (linha: string) => void;
};

/**
 * Uma volta do laço: lê a lista, decide, envia e só depois do envio confirmado grava o estado.
 * Erro de banco ou de envio: registra e devolve o estado como estava (a próxima volta tenta de novo).
 */
export async function umaVolta(now: Date, estado: EstadoDoRobo, d: DepsDaVolta): Promise<EstadoDoRobo> {
  let novo: EstadoDoRobo;
  try {
    const lista = await d.lerLista(now);
    const foto = fotografar(lista);
    const tipo = decidir(now, foto, estado);
    if (!tipo) {
      d.log('nada a enviar');
      return estado;
    }
    // Cancelar (ou voltar) a pelada não espera os mensalistas.
    if (tipo !== 'cancelada' && tipo !== 'voltou' && d.podeMandar && !(await d.podeMandar())) {
      d.log(`lista segurada até acertar os mensalistas (${tipo})`);
      return estado;
    }
    if (tipo === 'rodada' && d.editarLista && (await d.editarLista(textoWhatsApp(lista, lista.data)))) d.log('lista do grupo em dia, sem reenviar');
    else await d.enviar(montarMensagem(tipo, lista, foto, estado.ultimo?.foto ?? null));
    novo = aposEnvio(estado, now, tipo, foto);
    d.log(`enviada: ${tipo}`);
  } catch (err) {
    d.log(`erro (tenta de novo na próxima volta): ${motivoDoErro(err)}`);
    return estado;
  }
  try {
    d.gravar(novo);
  } catch (err) {
    // A mensagem já saiu: o processo segue com o estado novo em memória para não repetir a rodada.
    d.log(`ATENÇÃO: mensagem enviada, mas o estado não foi gravado (${(err as Error).message}).`);
  }
  return novo;
}

/**
 * A mensagem do erro com o motivo de baixo (o "Failed query" do drizzle esconde o do pg: ETIMEDOUT, ECONNRESET…),
 * em uma linha só e sem os parâmetros da consulta.
 */
export function motivoDoErro(err: unknown): string {
  const e = err as { message?: string; cause?: { code?: string; message?: string } };
  const msg = (e?.message ?? String(err)).split('\n')[0];
  const c = e?.cause;
  const causa = [c?.code, c?.message].filter(Boolean).join(' ');
  return causa ? `${msg} (motivo: ${causa})` : msg;
}
