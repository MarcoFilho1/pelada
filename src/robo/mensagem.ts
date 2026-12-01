import { textoWhatsApp } from '@/domain/copiarLista';
import { temPrazo } from '@/domain/lista';
import { diaMes } from '@/domain/tempo';
import type { EstadoDaSemana } from '@/server/presencas';
import type { TipoMensagem } from './agenda';
import { variar } from './persona';
import { juntarNomes, linhasDoCabecalho, mudancas, type FotoDaLista } from './foto';

const juntar = (linhas: string[], lista: EstadoDaSemana, data: string) => [...linhas, '', textoWhatsApp(lista, data)].join('\n');

/** Como começa o aviso de pelada cancelada. */
export const INICIO_CANCELADA = 'Gente, não vai ter pelada quarta';

export function montarMensagem(
  tipo: TipoMensagem,
  estadoDaSemana: EstadoDaSemana,
  foto: FotoDaLista,
  anteriorBruta: FotoDaLista | null,
): string {
  // Foto de outra semana nunca vira cabeçalho (Review Focus 5), mesmo que o chamador a passe.
  const anterior = anteriorBruta?.dataQuarta === foto.dataQuarta ? anteriorBruta : null;
  const data = estadoDaSemana.data;
  const dia = diaMes(data);
  const cabecalho = (): string[] => (anterior ? linhasDoCabecalho(mudancas(anterior, foto)) : []);

  switch (tipo) {
    case 'abertura':
      return juntar([variar('abertura', ['Lista de quarta tá aberta, bora confirmar', 'Abri a lista de quarta, quem vai?', 'Saiu a lista de quarta, vai confirmando'])], estadoDaSemana, data);
    case 'primeira':
      return juntar([variar('primeira', [`Tá assim pra quarta, ${dia}`, `A lista de quarta, ${dia} tá assim`])], estadoDaSemana, data);
    case 'rodada':
      return juntar(cabecalho(), estadoDaSemana, data);
    case 'lembrete': {
      const pendentes = estadoDaSemana.principal.filter((i) => temPrazo(i) && !i.confirmado).map((i) => i.nome);
      const quem = juntarNomes(pendentes);
      const fixo = variar('lembrete', [
        `Faltam 2 horas pros mensalistas confirmarem, ainda não vi ${quem}`,
        `${quem}, ${pendentes.length === 1 ? 'vc tem' : 'vcs têm'} 2 horas pra confirmar e não perder a vaga`,
      ]);
      return juntar([fixo, ...cabecalho()], estadoDaSemana, data);
    }
    case 'prazo': {
      const perderam = anterior
        ? mudancas(anterior, foto).perderamPrazo
        : Object.values(foto.jogadores).filter((j) => j.onde === 'prazo').map((j) => j.nome);
      const resto = anterior ? linhasDoCabecalho({ ...mudancas(anterior, foto), perderamPrazo: [] }) : [];
      const inicio = perderam.length
        ? ['Fechou o prazo dos mensalistas', `${juntarNomes(perderam)} ${perderam.length === 1 ? 'não confirmou e perdeu a vaga' : 'não confirmaram e perderam a vaga'}`]
        : ['Fechou o prazo e todos os mensalistas confirmaram, boa'];
      return juntar([...inicio, ...resto], estadoDaSemana, data);
    }
    case 'pendentes': {
      const pendentes = estadoDaSemana.principal.filter((i) => !i.confirmado).map((i) => i.nome);
      const quem = juntarNomes(pendentes);
      const um = pendentes.length === 1;
      const frase = variar('pendentes', [
        `${quem}, ${um ? 'vc vai' : 'vcs vão'} quarta?`,
        `Falta ${pendentes.length > 3 ? '' : 'só '}${quem} dizer se ${um ? 'vai' : 'vão'}`,
        `Cadê ${quem}? ${um ? 'Vai ou não vai' : 'Vão ou não vão'}`,
      ]);
      return juntar([frase], estadoDaSemana, data);
    }
    case 'cancelada':
      return `${INICIO_CANCELADA}, ${dia}`;
    case 'voltou':
      return juntar([`A pelada de quarta, ${dia} tá de pé de novo`], estadoDaSemana, data);
  }
}
