'use client';

import Link from 'next/link';
import { useState, useTransition } from 'react';
import { reais } from '@/domain/mensalidade';
import { diaMes, nomeDoMes } from '@/domain/tempo';
import { Ampulheta, Marca, SetaDireita, SetaEsquerda } from '@/components/icones';
import { PILULA, PILULA_SEGUNDA } from '@/components/pilula';
import { mudarPagamento, type AcaoDePagamento } from './actions';

type Situacao = 'aberta' | 'paga' | 'dispensada' | 'oferta' | 'retirada' | 'cancelada';
type Item = { jogadorId: number; nome: string; situacao: Situacao; valorCentavos: number; origem: string | null };
type Props = { mes: string; vencimento: string | null; itens: Item[] };

const soma = (l: Item[]) => l.reduce((s, i) => s + i.valorCentavos, 0);

/** Seções na ordem em que o admin precisa delas: quem falta vem primeiro. */
const SECOES: { situacao: Situacao; titulo: string; vazio?: string; nota?: string }[] = [
  { situacao: 'aberta', titulo: 'Faltam', vazio: 'Ninguém. Tudo pago.' },
  { situacao: 'paga', titulo: 'Pagaram', vazio: 'Ninguém ainda.' },
  { situacao: 'dispensada', titulo: 'Dispensados', nota: 'Têm a vaga e não pagam neste mês.' },
  { situacao: 'oferta', titulo: 'Vaga oferecida', nota: 'Entram na lista quando pagarem, em até 24 horas.' },
  { situacao: 'retirada', titulo: 'Saíram sem pagar', nota: 'Para voltar, peça ao robô no privado.' },
];

export function PagamentosAdmin({ mes, vencimento, itens }: Props) {
  const [aberto, setAberto] = useState<number | null>(null);
  const de = (s: Situacao) => itens.filter((i) => i.situacao === s);
  const pagos = de('paga');
  const total = [...pagos, ...de('aberta')];

  return (
    <main className="flex flex-1 flex-col pb-8">
      <Link href={`/admin/mensalistas?mes=${mes}`} className="mt-4 -ml-2 inline-flex h-12 items-center gap-1 self-start px-2 text-base font-medium text-apagado transition-colors hover:text-tinta">
        <SetaEsquerda className="size-5" />
        Mensalistas
      </Link>
      <h1 className="mt-2 font-placa text-titulo font-semibold">Pagamentos</h1>
      <p className="mt-1 text-base text-apagado first-letter:uppercase">
        {nomeDoMes(mes)}
        {vencimento && `, vence em ${diaMes(vencimento)}`}
      </p>

      {vencimento === null ? (
        <p className="mt-6 max-w-prose text-base text-apagado">A cobrança deste mês ainda não foi aberta. No privado do robô, mande: abre a mensalidade.</p>
      ) : (
        <>
          <p className="mt-6 flex flex-wrap items-baseline gap-x-3">
            <span className="font-placa text-numero font-semibold tabular-nums">
              {pagos.length}/{total.length}
            </span>
            <span className="text-base text-apagado">
              pagaram. Entrou {reais(soma(pagos))} de {reais(soma(total))}.
            </span>
          </p>

          {SECOES.map((s) => {
            const lista = de(s.situacao);
            if (!lista.length && !s.vazio) return null;
            const id = `titulo-${s.situacao}`;
            return (
              <section key={s.situacao} aria-labelledby={id} className="mt-10">
                <h2 id={id} className="font-placa text-2xl font-semibold">
                  {s.titulo}
                </h2>
                {s.nota && <p className="mt-1 text-base text-apagado">{s.nota}</p>}
                {lista.length === 0 ? (
                  <p className="mt-3 text-base text-meta">{s.vazio}</p>
                ) : (
                  <ul className="mt-3 flex flex-col gap-2 lg:grid lg:grid-cols-[repeat(auto-fill,minmax(20rem,1fr))] lg:items-start">
                    {lista.map((i) => (
                      <Linha key={`${i.jogadorId}-${i.situacao}`} mes={mes} item={i} aberta={aberto === i.jogadorId} abrir={setAberto} />
                    ))}
                  </ul>
                )}
              </section>
            );
          })}
        </>
      )}
    </main>
  );
}

const ACOES: Partial<Record<Situacao, { acao: AcaoDePagamento; rotulo: string; fazendo: string }[]>> = {
  aberta: [
    { acao: 'pagar', rotulo: 'Marcar como pago', fazendo: 'Marcando…' },
    { acao: 'dispensar', rotulo: 'Dispensar neste mês', fazendo: 'Dispensando…' },
  ],
  paga: [{ acao: 'desfazer', rotulo: 'Tirar o pagamento', fazendo: 'Tirando…' }],
  dispensada: [{ acao: 'cobrar', rotulo: 'Voltar a cobrar', fazendo: 'Voltando…' }],
};

function Linha({ mes, item, aberta, abrir }: { mes: string; item: Item; aberta: boolean; abrir: (id: number | null) => void }) {
  const [erro, setErro] = useState<string | null>(null);
  const [fazendo, setFazendo] = useState<AcaoDePagamento | null>(null);
  const [pendente, start] = useTransition();
  const acoes = ACOES[item.situacao] ?? [];
  const idPainel = `pagamento-${item.jogadorId}`;

  function rodar(acao: AcaoDePagamento) {
    setErro(null);
    setFazendo(acao);
    start(async () => {
      const r = await mudarPagamento(mes, item.jogadorId, acao);
      if (r.ok) abrir(null);
      else setErro(r.erro);
    });
  }

  const conteudo = (
    <>
      <span className="min-w-0 flex-1 truncate text-linha font-medium text-tinta">{item.nome}</span>
      <span className="shrink-0 text-base text-meta tabular-nums">{item.situacao === 'dispensada' ? '' : reais(item.valorCentavos)}</span>
      {(item.situacao === 'paga' || item.situacao === 'aberta') && (
        <span className="flex w-6 shrink-0 justify-center">
          {item.situacao === 'paga' ? <Marca className="size-6 text-lima" /> : <Ampulheta className="size-5 text-meta" />}
          <span className="sr-only">{item.situacao === 'paga' ? 'pago' : 'falta pagar'}</span>
        </span>
      )}
    </>
  );
  if (!acoes.length) return <li className="flex h-toque items-center gap-3 rounded-placa bg-placa px-4">{conteudo}</li>;

  return (
    <li className={`rounded-placa ${aberta ? 'bg-placa-alta' : 'bg-placa'}`}>
      <button
        type="button"
        aria-expanded={aberta}
        aria-controls={idPainel}
        onClick={() => {
          setErro(null);
          abrir(aberta ? null : item.jogadorId);
        }}
        className="flex h-toque w-full items-center gap-3 rounded-placa px-4 text-left transition-colors hover:bg-placa-alta/60"
      >
        {conteudo}
        <SetaDireita className={`size-5 shrink-0 text-meta transition-transform ${aberta ? 'rotate-90' : ''}`} />
      </button>
      {aberta && (
        <div id={idPainel} className="flex flex-col gap-2 px-4 pt-1 pb-4">
          {item.situacao === 'paga' && <p className="text-base text-apagado">{item.origem === 'comprovante' ? 'Marcado pelo comprovante.' : 'Marcado por um organizador.'}</p>}
          {acoes.map((a, n) => (
            <button key={a.acao} type="button" className={n === 0 && item.situacao === 'aberta' ? PILULA : PILULA_SEGUNDA} disabled={pendente} onClick={() => rodar(a.acao)}>
              {pendente && fazendo === a.acao ? a.fazendo : a.rotulo}
            </button>
          ))}
          <p role="alert" className={`text-base font-medium text-erro ${erro ? 'mt-1' : 'sr-only'}`}>
            {erro}
          </p>
        </div>
      )}
    </li>
  );
}
