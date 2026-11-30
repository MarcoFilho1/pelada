// A mensalidade: quartas do mês, vencimento, valor proporcional e dinheiro em texto. Tudo puro.
import { dataDe, inicioJogo, mesDaQuarta, proximaQuarta } from './tempo';

/** As quartas ('YYYY-MM-DD') do mês 'YYYY-MM'. */
export function quartasDoMes(mes: string): string[] {
  const [a, m] = mes.split('-').map(Number);
  const dias = new Date(Date.UTC(a, m, 0)).getUTCDate();
  const quartas: string[] = [];
  for (let d = 1; d <= dias; d++) {
    if (new Date(Date.UTC(a, m - 1, d)).getUTCDay() === 3) quartas.push(`${mes}-${String(d).padStart(2, '0')}`);
  }
  return quartas;
}

/** A primeira pelada do mês: o dia do vencimento. */
export const primeiraQuarta = (mes: string): string => quartasDoMes(mes)[0];

/** O mês de que se trata agora: o da próxima quarta (depois da última quarta, já é o mês seguinte). */
export const mesDaVez = (now: Date): string => mesDaQuarta(proximaQuarta(now));

/** Quem está devendo paga até o fim do dia do vencimento; abrindo depois da primeira quarta, vence no dia. */
export function vencimentoDe(mes: string, now: Date): string {
  const primeira = primeiraQuarta(mes);
  const hoje = dataDe(now);
  return hoje > primeira ? hoje : primeira;
}

/** Quartas do mês cujo jogo ainda não começou. */
export function quartasQueFaltam(mes: string, now: Date): number {
  return quartasDoMes(mes).filter((q) => now < inicioJogo(q)).length;
}

/**
 * Quanto paga quem entra agora: o valor cheio enquanto a primeira quarta não começou; depois, a parte
 * das quartas que faltam. O mês inteiro custa sempre o mesmo, com 4 ou 5 quartas.
 */
export function valorProporcional(valorCentavos: number, mes: string, now: Date): number {
  const total = quartasDoMes(mes).length;
  return Math.round((valorCentavos * quartasQueFaltam(mes, now)) / total);
}

/** 4400 → 'R$ 44'; 3520 → 'R$ 35,20'. */
export function reais(centavos: number): string {
  const r = Math.floor(centavos / 100);
  const c = centavos % 100;
  return c ? `R$ ${r},${String(c).padStart(2, '0')}` : `R$ ${r}`;
}

/** '44', '44,00', 'R$ 44.50', '44 reais' → centavos; `null` se não for um valor entre R$ 1 e R$ 1000. */
export function lerValor(texto: string): number | null {
  const m = /^\s*(?:r\$\s*)?(\d{1,4})(?:[.,](\d{1,2}))?\s*(?:reais|real)?\s*$/iu.exec(texto);
  if (!m) return null;
  const centavos = Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0') || 0);
  return centavos >= 100 && centavos <= 100_000 ? centavos : null;
}
