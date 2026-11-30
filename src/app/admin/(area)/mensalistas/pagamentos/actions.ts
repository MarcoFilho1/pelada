'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { getDb } from '@/db/client';
import { mesDaVez } from '@/domain/mensalidade';
import { idValido, mensagemParaUsuario } from '@/server/erros';
import { ErroMensalidade, lerMes, marcarPagas, mudarSituacao, sincronizarMes } from '@/server/mensalidades';
import { mesValido } from '@/server/mensalistas';
import { lerSessaoAdmin } from '@/server/sessao';

export type Resposta = { ok: true } | { ok: false; erro: string };
export type AcaoDePagamento = 'pagar' | 'desfazer' | 'dispensar' | 'cobrar';

const DE: Record<AcaoDePagamento, string[]> = { pagar: ['aberta'], desfazer: ['paga'], dispensar: ['aberta'], cobrar: ['dispensada'] };

export async function mudarPagamento(mes: string, jogadorId: number, acao: AcaoDePagamento): Promise<Resposta> {
  const db = getDb();
  if (!(await lerSessaoAdmin(db))) redirect('/admin/entrar');
  if (typeof mes !== 'string' || !mesValido(mes) || !idValido(jogadorId) || !Object.hasOwn(DE, acao)) return { ok: false, erro: 'Pedido inválido.' };
  const now = new Date();
  try {
    if (mes === mesDaVez(now)) await sincronizarMes(db, mes, now);
    const item = (await lerMes(db, mes))?.itens.find((i) => i.jogadorId === jogadorId);
    // O robô ou outro admin pode ter mudado enquanto a tela estava aberta.
    if (!item || !DE[acao].includes(item.situacao)) {
      revalidatePath('/admin/mensalistas/pagamentos');
      return { ok: false, erro: 'Isso mudou enquanto a tela estava aberta. Confira de novo.' };
    }
    const op = { quem: 'site', now };
    if (acao === 'pagar') await marcarPagas(db, mes, [jogadorId], { ...op, descricao: `marcar ${item.nome} como pago`, origem: 'manual' });
    else if (acao === 'dispensar') await mudarSituacao(db, mes, [jogadorId], 'dispensada', { ...op, descricao: `dispensar ${item.nome}` });
    else await mudarSituacao(db, mes, [jogadorId], 'aberta', { ...op, descricao: acao === 'desfazer' ? `tirar o pagamento de ${item.nome}` : `voltar a cobrar ${item.nome}` });
    revalidatePath('/admin/mensalistas', 'layout');
    return { ok: true };
  } catch (e) {
    return { ok: false, erro: e instanceof ErroMensalidade ? e.message : mensagemParaUsuario(e) };
  }
}
