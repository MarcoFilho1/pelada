// Um comprovante no grupo é da mensalidade, da diária ou não dá para saber? Pura: só decide. Na dúvida,
// quem cuida dos mensalistas responde; nenhum pagamento de mensalidade é marcado no chute.
import { normalizarNome } from '@/domain/nome';
import { casarPessoa } from './cobranca';
import type { LeituraDoComprovante } from './comprovante';

type Pessoa = { jogadorId: number; nome: string };

export type Entrada = {
  leitura: LeituraDoComprovante;
  /** O jogador do telefone de quem mandou (certo), se está cadastrado. */
  doTelefone?: string | null;
  /** O nome do WhatsApp de quem mandou (ou a legenda, no privado de quem cuida). */
  remetente?: string | null;
  /** A legenda da foto no grupo ("Diaria de Lucas"): diz de quem é a diária, mesmo quando outro manda. */
  legenda?: string | null;
  /** Todo mundo do mês, inclusive quem já pagou: sem eles, o comprovante de um cairia em outro de nome parecido. */
  doMes: (Pessoa & { valorCentavos: number; deve: boolean })[];
  /** A cobrança dos diaristas, se está aberta. */
  diaristas: Pessoa[] | null;
  diariaCentavos: number | null;
  recebedor: string | null;
  hoje: string;
  /** Comprovante de antes deste dia não vale para este mês. */
  desde: string;
};

export type Decisao =
  | { tipo: 'mensalidade'; pessoa: Pessoa }
  /** A pessoa já estava paga: nada a marcar. */
  | { tipo: 'ja_pago'; pessoa: Pessoa }
  /** A pessoa pode ser `null` (o dono descobre quem é). */
  | { tipo: 'diaria'; pessoa: Pessoa | null }
  | { tipo: 'duvida' }
  | { tipo: 'recusado'; motivo: string }
  | { tipo: 'ignorar' };

const pedacos = (s: string) => normalizarNome(s).split(' ').filter(Boolean);

/** Quem tem o nome inteiro dentro do texto; o nome mais comprido ganha, empate não é ninguém. */
function inteiro<T extends Pessoa>(pessoas: T[], texto: string | null | undefined): T | null {
  if (!texto?.trim()) return null;
  const ps = new Set(pedacos(texto));
  const cabem = pessoas.filter((p) => pedacos(p.nome).every((x) => ps.has(x)));
  if (!cabem.length) return null;
  const maior = Math.max(...cabem.map((p) => pedacos(p.nome).length));
  const melhores = cabem.filter((p) => pedacos(p.nome).length === maior);
  return melhores.length === 1 ? melhores[0] : null;
}

/**
 * O único diarista que a legenda cita, pelo nome inteiro ou pelo primeiro nome ("Diaria de Lucas" → Lucas Santana).
 * Cita mais de um, ou ninguém: `null`.
 */
export function diaristaDaLegenda(diaristas: Pessoa[], legenda: string | null | undefined): Pessoa | null {
  if (!legenda?.trim()) return null;
  const ps = new Set(pedacos(legenda));
  const inteiros = diaristas.filter((d) => pedacos(d.nome).every((x) => ps.has(x)));
  const citados = inteiros.length ? inteiros : diaristas.filter((d) => ps.has(pedacos(d.nome)[0]));
  return citados.length === 1 ? citados[0] : null;
}

export function decidirComprovante(e: Entrada): Decisao {
  const { leitura: l, doMes, diaristas } = e;
  if (!l.ehComprovante) return { tipo: 'ignorar' };
  // A legenda diz de quem é a diária (03/12: um mensalista pagou a de outro e escreveu "Diaria de Lucas").
  const daLegenda = diaristas ? diaristaDaLegenda(diaristas, e.legenda) : null;
  const centavosLidos = l.valor === null ? null : Math.round(l.valor * 100);
  if (daLegenda && (centavosLidos === null || centavosLidos === e.diariaCentavos)) return { tipo: 'diaria', pessoa: daLegenda };
  const nomes = [e.doTelefone, e.remetente, l.pagador];
  const diarista = diaristas ? casarPessoa(diaristas, nomes) : null;
  const daDiaria: Decisao = diaristas ? { tipo: 'diaria', pessoa: diarista } : { tipo: 'ignorar' };
  if (!doMes.some((m) => m.deve)) return daDiaria;

  // Quem mandou e quem pagou, pelo nome inteiro, entre todos que poderiam ser (mês e diária).
  const ids = new Set(doMes.map((m) => m.jogadorId));
  const todos: Pessoa[] = [...doMes, ...(diaristas ?? []).filter((d) => !ids.has(d.jogadorId))];
  const quemMandou = inteiro(todos, e.doTelefone) ?? inteiro(todos, e.remetente);
  const quemPagou = inteiro(todos, l.pagador);
  const discordam = quemMandou && quemPagou && quemMandou.jogadorId !== quemPagou.jogadorId;
  const pessoa = discordam ? null : (quemMandou ?? quemPagou);
  const mens = pessoa ? (doMes.find((m) => m.jogadorId === pessoa.jogadorId) ?? null) : null;
  const ehDiarista = !!pessoa && !!diaristas?.some((d) => d.jogadorId === pessoa.jogadorId);

  const centavos = l.valor === null ? null : Math.round(l.valor * 100);
  const valorDeAlguem = centavos !== null && doMes.some((m) => m.valorCentavos === centavos);

  if (centavos !== null && centavos === e.diariaCentavos && !valorDeAlguem) {
    if (!diaristas) return mens?.deve ? { tipo: 'duvida' } : { tipo: 'ignorar' };
    // Mensalista não paga a diária de um diarista só por ter o mesmo primeiro nome.
    return { tipo: 'diaria', pessoa: mens && !ehDiarista ? null : diarista };
  }

  if (valorDeAlguem) {
    if (!mens) return { tipo: 'duvida' };
    if (!mens.deve) return ehDiarista ? { tipo: 'duvida' } : { tipo: 'ja_pago', pessoa: { jogadorId: mens.jogadorId, nome: mens.nome } };
    if (mens.valorCentavos !== centavos || (centavos === e.diariaCentavos && ehDiarista)) return { tipo: 'duvida' };
    if (e.recebedor && l.recebedor && !pedacos(e.recebedor).every((p) => pedacos(l.recebedor!).includes(p))) return { tipo: 'recusado', motivo: `o Pix foi para ${l.recebedor}` };
    if (!l.data || (e.recebedor && !l.recebedor)) return { tipo: 'duvida' };
    if (l.data > e.hoje) return { tipo: 'recusado', motivo: 'a data do comprovante é no futuro' };
    if (l.data < e.desde) return { tipo: 'recusado', motivo: `o comprovante é antigo (${l.data.slice(8)}/${l.data.slice(5, 7)})` };
    // Sem o código do Pix e com outro nome pagando, o mesmo comprovante poderia valer para duas pessoas.
    if (!l.codigo && quemPagou?.jogadorId !== mens.jogadorId) return { tipo: 'duvida' };
    return { tipo: 'mensalidade', pessoa: { jogadorId: mens.jogadorId, nome: mens.nome } };
  }

  // Valor que não é de ninguém (ou não deu para ler): de quem é só diarista, segue como sempre foi.
  if (mens?.deve) return { tipo: 'duvida' };
  if (diarista) return daDiaria;
  const varias = centavos !== null && doMes.some((m) => m.deve && m.valorCentavos > 0 && centavos % m.valorCentavos === 0);
  return varias ? { tipo: 'duvida' } : daDiaria;
}
