import { MAX_MENSALISTAS } from './tempo';

export type LinhaDeMensalista = { nome: string; situacao: 'paga' | 'aberta' | 'dispensada' | null };

const MARCA = { paga: ' ✅', aberta: ' ⏳', dispensada: ' (não paga)' } as const;

/**
 * A lista dos mensalistas do mês, na mesma forma da lista de presença (`copiarLista.ts`): o cabeçalho,
 * as vagas numeradas e quem quer entrar. ✅ pagou, ⏳ falta; sem a mensalidade aberta, só os nomes.
 */
export function textoMensalistas(l: { mes: string; complemento?: string; linhas: LinhaDeMensalista[]; interessados: string[] }): string {
  const total = Math.max(MAX_MENSALISTAS, l.linhas.length);
  const vagas = Array.from({ length: total }, (_, i) => {
    const x = l.linhas[i];
    return x ? `${i + 1}. ${x.nome}${x.situacao ? MARCA[x.situacao] : ''}` : `${i + 1}.`;
  });
  const fila = l.interessados.length ? l.interessados.map((n, i) => `${i + 1}. ${n}`) : ['1.'];
  return [`Mensalistas de ${l.mes}${l.complemento ? ` - ${l.complemento}` : ''}`, '', ...vagas, '', 'Interessados pra mensalista', ...fila].join('\n');
}
