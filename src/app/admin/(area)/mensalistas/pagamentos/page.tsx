import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { getDb } from '@/db/client';
import { mesDaVez } from '@/domain/mensalidade';
import { lerMes } from '@/server/mensalidades';
import { mesValido } from '@/server/mensalistas';
import { lerSessaoAdmin } from '@/server/sessao';
import { PagamentosAdmin } from './pagamentos-admin';

export const metadata: Metadata = { title: 'Pagamentos · Pelada' };

export default async function PagamentosPage({ searchParams }: PageProps<'/admin/mensalistas/pagamentos'>) {
  const db = getDb();
  if (!(await lerSessaoAdmin(db))) redirect('/admin/entrar');
  const pedido = (await searchParams).mes;
  const mes = typeof pedido === 'string' && mesValido(pedido) ? pedido : mesDaVez(new Date());
  const aberto = await lerMes(db, mes);
  return (
    <PagamentosAdmin
      mes={mes}
      vencimento={aberto?.vencimento ?? null}
      itens={(aberto?.itens ?? []).map((i) => ({ jogadorId: i.jogadorId, nome: i.nome, situacao: i.situacao, valorCentavos: i.valorCentavos, origem: i.origem }))}
    />
  );
}
