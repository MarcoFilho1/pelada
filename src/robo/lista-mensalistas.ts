// A lista dos mensalistas como o robô mostra: a mesma em todo lugar (privado, grupo, aviso de abertura).
import type { DB } from '@/db/client';
import { textoMensalistas } from '@/domain/copiarMensalistas';
import { primeiraQuarta, reais, SEM_DATA } from '@/domain/mensalidade';
import { dataDe, diaMes, nomeDoMes } from '@/domain/tempo';
import * as M from '@/server/mensalidades';

type Aberto = Pick<M.MesAberto, 'mes' | 'valorCentavos' | 'vencimento'> & { itens: Pick<M.ItemDoMes, 'nome' | 'situacao'>[] };

/** "quarta, 02/12" (o vencimento é uma quarta, menos quando o mês abre depois dela). */
export const diaDoVencimento = (m: { mes: string; vencimento: string }) => (m.vencimento === primeiraQuarta(m.mes) ? `quarta, ${diaMes(m.vencimento)}` : `dia ${diaMes(m.vencimento)}`);

/** O mês com a mensalidade aberta: valor e prazo no cabeçalho, quem pagou e quem falta. */
export function listaDoMesAberto(m: Aberto, interessados: string[], now: Date): string {
  const prazo = m.vencimento === SEM_DATA ? 'sem data limite' : dataDe(now) <= m.vencimento ? `até ${diaDoVencimento(m)}` : `venceu dia ${diaMes(m.vencimento)}`;
  return textoMensalistas({
    mes: nomeDoMes(m.mes).split(' ')[0],
    complemento: `${reais(m.valorCentavos)} ${prazo}`,
    linhas: m.itens.flatMap((i) => (i.situacao === 'paga' || i.situacao === 'aberta' || i.situacao === 'dispensada' ? [{ nome: i.nome, situacao: i.situacao }] : [])).sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR')),
    interessados,
  });
}

/** Quem quer ser mensalista, na ordem, sem quem já é. */
export async function interessadosDoMes(db: DB, jaSao: { nome: string }[]): Promise<string[]> {
  const sao = new Set(jaSao.map((x) => x.nome));
  return (await M.listarInteressados(db)).map((i) => i.nome).filter((n) => !sao.has(n));
}

/** A lista do mês, aberto ou não. */
export async function listaDosMensalistas(db: DB, mes: string, now: Date): Promise<string> {
  const m = await M.lerMes(db, mes);
  return m ? listaDoMesAberto(m, await interessadosDoMes(db, m.itens.filter((i) => i.situacao !== 'retirada' && i.situacao !== 'cancelada')), now) : listaDoMesFechado(db, mes, await M.nomesDosMensalistas(db, mes));
}

/** O mês ainda sem mensalidade aberta: só os nomes. */
export async function listaDoMesFechado(db: DB, mes: string, nomes: { nome: string }[]): Promise<string> {
  return textoMensalistas({ mes: nomeDoMes(mes).split(' ')[0], linhas: nomes.map((n) => ({ nome: n.nome, situacao: null })), interessados: await interessadosDoMes(db, nomes) });
}
