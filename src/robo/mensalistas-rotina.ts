// O que o robô faz sozinho no mês: pergunta se pode abrir, lembra, conta a situação, pergunta se pode tirar
// quem não pagou. Roda de tempos em tempos; o que já saiu fica anotado no banco, então
// reiniciar ou trocar de aparelho não repete nada. Nunca fala no silêncio.
import type { DB } from '@/db/client';
import { mesDaVez, primeiraQuarta, reais, SEM_DATA } from '@/domain/mensalidade';
import { dataDe, diaMes, inicioJogo, nomeDoMes, proximaQuarta } from '@/domain/tempo';
import * as M from '@/server/mensalidades';
import { emSilencio } from './agenda';
import { horaDaLista } from './segunda';
import { juntarNomes } from './foto';
import { cobraveis, partesDaSituacao, type Mensalistas, type Novidades } from './mensalistas';

const HORA_MS = 3_600_000;
const DIA_MS = 24 * HORA_MS;
/** Quem pagou é contado aos organizadores no máximo de tanto em tanto. */
export const ENTRE_AVISOS_DE_PAGAMENTO_MS = 30 * 60_000;
/** Por quantos dias o robô insiste em perguntar se pode tirar quem não pagou. */
export const DIAS_PERGUNTANDO = 3;
/** Sem rodar por mais que isto, ele diz que ficou fora do ar. */
const FORA_DO_AR_MS = 2 * HORA_MS;

const horaDe = (now: Date) => new Date(now.getTime() - 3 * HORA_MS).getUTCHours();
const maisDias = (data: string, n: number) => new Date(Date.parse(`${data}T12:00:00Z`) + n * DIA_MS).toISOString().slice(0, 10);
const curto = (mes: string) => nomeDoMes(mes).split(' ')[0];

export type ContextoDaRotina = { db: DB; m: Mensalistas; log: (l: string) => void; novidades?: Novidades | null; listaJaSaiu?: boolean };

/** Uma passada. Faz no máximo uma conversa nova por vez. */
/** Do dia em que a lista sairia até o jogo, sem outra pergunta no caminho: solta a lista agora ou espera? */
async function daLista(now: Date, c: ContextoDaRotina): Promise<void> {
  if (emSilencio(now) || horaDe(now) < 9 || horaDe(now) >= 21) return;
  if (dataDe(now) >= dataDe(horaDaLista(proximaQuarta(now)))) await c.m.perguntarDaLista(now, c.listaJaSaiu ?? false);
}

export async function rotinaDosMensalistas(now: Date, c: ContextoDaRotina): Promise<void> {
  if (!emSilencio(now) && horaDe(now) >= 9 && horaDe(now) < 21) {
    await c.m.fazerAgendados(now);
    await c.m.apresentar(now);
    await c.m.contarNovidades(c.novidades ?? null, now);
  }
  const config = await M.lerConfig(c.db);
  if (!config) return daLista(now, c);
  const mes = mesDaVez(now);
  const avisos = await M.avisosDoMes(c.db, mes);
  await marcarPresenca(now, mes, avisos, c);
  if (emSilencio(now) || horaDe(now) >= 22) return;
  const hoje = dataDe(now);
  const hora = horaDe(now);
  const fez = async (chave: string) => M.anotarAviso(c.db, mes, chave, now);
  const primeira = primeiraQuarta(mes);

  await M.sincronizarMes(c.db, mes, now);
  const aberto = await M.lerMes(c.db, mes);

  // 1. Abrir o mês: da quinta anterior até a primeira quarta, uma pergunta por dia.
  if (!aberto) {
    const quinta = maisDias(primeira, -6);
    if (hoje < quinta || hoje > primeira || hora < 10 || now >= inicioJogo(primeira)) return;
    if (avisos.has('nao-abrir') || avisos.has(`perguntou-abrir:${hoje}`)) return daLista(now, c);
    const { mensalistas, novos } = await M.listaParaAbrir(c.db, mes);
    if (!mensalistas.length && !novos.length) return daLista(now, c);
    const lista = juntarNomes([...mensalistas, ...novos].map((x) => x.nome));
    const valor = reais(config.valorCentavos);
    const partes = [`Tá chegando a mensalidade de ${curto(mes)}`, `Os mensalistas são ${mensalistas.length}: ${juntarNomes(mensalistas.map((x) => x.nome))}`];
    if (novos.length) partes.push(`E ${novos.length === 1 ? 'entra' : 'entram'} ${juntarNomes(novos.map((x) => x.nome))}, que ${novos.length === 1 ? 'pediu' : 'pediram'} vaga`);
    partes.push(`Posso abrir a cobrança de ${valor}? Se alguém for sair, me diz quem`);
    if (!(await c.m.listaLiberada(now))) partes.splice(-1, 0, 'A lista de quarta eu só solto depois disso, se quiser antes manda *solta a lista*');
    const ok = await c.m.perguntarATodos({ acao: 'abrir', mes, fora: [] }, partes, `abrir a mensalidade de ${curto(mes)} (${valor}) para ${lista}`, now, 20);
    if (ok) await fez(`perguntou-abrir:${hoje}`);
    return;
  }

  // 2. Recados que não saíram na hora, e o aviso de abertura que não saiu na hora.
  await c.m.entregarRecados();
  if (!avisos.has('abertura')) await c.m.avisarAbertura(mes, now);

  // 4. Comprovantes que o robô não sabe de quem são.
  const duvidas = await M.duvidasAbertas(c.db, mes);
  const vezesDaDuvida = (id: number) => [...avisos.keys()].filter((k) => k.startsWith(`duvida:${id}:`)).length;
  const nova = duvidas.find((d) => !avisos.has(`duvida:${d.id}:${hoje}`) && vezesDaDuvida(d.id) < DIAS_PERGUNTANDO);
  if (nova) {
    const quem = nova.pagador ? ` de ${nova.pagador}` : '';
    const ok = await c.m.perguntarATodos(
      { acao: 'de_quem', mes, comprovante: nova.id },
      [`Chegou um comprovante${nova.valorCentavos ? ` de ${reais(nova.valorCentavos)}` : ''}${quem} e não sei de quem é a mensalidade`, 'De quem é? Se não for mensalidade, responde *ignora*'],
      `de quem é o comprovante${quem}`,
      now,
      4,
    );
    if (ok) await fez(`duvida:${nova.id}:${hoje}`);
    // Se a pergunta não pôde sair (já tem outra aberta), o resto da rotina segue.
    if (ok) return;
  }

  const faltam = cobraveis(aberto, now);

  // Comprovantes aceitos: conta a quem cuida, juntando os que chegarem (um aviso a cada meia hora, no máximo).
  const novidade = avisos.get('novidade');
  const contada = avisos.get('novidade-contada');
  const novos = aberto.itens.filter((i) => i.situacao === 'paga' && i.origem === 'comprovante' && i.pagaEm && (!contada || i.pagaEm > contada));
  // Meia hora depois do primeiro ainda não contado, e meia hora depois do aviso anterior.
  const primeiro = Math.min(...novos.map((i) => i.pagaEm!.getTime()), novidade?.getTime() ?? now.getTime());
  if (novidade && (!contada || novidade > contada) && now.getTime() - Math.max(primeiro, contada?.getTime() ?? 0) >= ENTRE_AVISOS_DE_PAGAMENTO_MS) {
    if (novos.length) {
      const partes = [`Caiu a mensalidade de ${juntarNomes(novos.map((x) => x.nome))}`, ...partesDaSituacao(aberto).slice(1)];
      const podeLembrar = faltam.length > 0 && !aberto.semLembrete && !avisos.has(`lembrete:${hoje}`) && !avisos.has(`sem-lembrete:${hoje}`) && !avisos.has(`ofereceu-lembrete:${hoje}`) && hora < 20;
      const perguntou = podeLembrar && (await c.m.perguntarATodos({ acao: 'lembrar', mes }, [...partes, 'Quer que eu lembre no grupo quem falta?'], 'lembrar no grupo quem falta', now, 2));
      if (perguntou) await fez(`ofereceu-lembrete:${hoje}`);
      else await c.m.recado(partes, now);
    }
    await fez('novidade-contada');
    return;
  }

  // 5. Segunda e terça antes do vencimento, e o próprio dia: situação, e o lembrete no grupo mais tarde.
  const semData = aberto.vencimento === SEM_DATA;
  const limite = semData ? primeira : aberto.vencimento;
  if (!aberto.semLembrete && hoje <= limite && hoje >= maisDias(limite, -2)) {
    const horaDoGrupo = hoje === limite ? 13 : 18;
    const perguntou = avisos.get(`perguntou-lembrete:${hoje}`);
    const abriuHoje = dataDe(aberto.abertaEm) === hoje;
    if (faltam.length && !perguntou && hora >= 10 && hora < horaDoGrupo && !(abriuHoje && hoje !== limite)) {
      const ok = await c.m.perguntarATodos(
        { acao: 'lembrete_marcado', mes, dia: hoje, hora: horaDoGrupo },
        [...partesDaSituacao(aberto), `${hoje === limite && !semData ? 'Hoje é o último dia. ' : ''}Pensei em lembrar ${juntarNomes(faltam.map((f) => f.nome))} no grupo às ${horaDoGrupo}h. Concorda?`],
        `lembrar no grupo às ${horaDoGrupo}h: ${juntarNomes(faltam.map((f) => f.nome))}`,
        now,
        Math.max(1, horaDoGrupo - hora),
      );
      if (ok) await fez(`perguntou-lembrete:${hoje}`);
      return;
    }
    // Sem resposta até a hora, o lembrete sai (um "não" segura). Nunca menos de 1 hora depois da pergunta.
    if (perguntou && hora >= horaDoGrupo && hora < 21 && now.getTime() - perguntou.getTime() >= HORA_MS && !avisos.has(`sem-lembrete:${hoje}`) && !avisos.has(`lembrete:${hoje}`) && faltam.length) {
      await c.m.lembrarNoGrupo(mes, now);
    }
  }

  // 6. Depois do vencimento: pergunta se pode tirar (só com o "sim"), por até 3 dias.
  if (hoje > aberto.vencimento && hora >= 10 && faltam.length && !avisos.has('nao-tirar') && !avisos.has(`perguntou-tirar:${hoje}`)) {
    const vezes = [...avisos.keys()].filter((k) => k.startsWith('perguntou-tirar:')).length;
    const vencidos = faltam.filter((f) => f.vencimento < hoje);
    if (vezes < DIAS_PERGUNTANDO && vencidos.length) {
      const nomes = juntarNomes(vencidos.map((v) => v.nome));
      const partes = [`A mensalidade de ${curto(mes)} venceu em ${diaMes(aberto.vencimento)} e ${vencidos.length === 1 ? 'falta' : 'faltam'} ${nomes}`];
      if (duvidas.length) partes.push('Tem comprovante que eu ainda não sei de quem é, confere antes');
      const fora = [...avisos.keys()].some((k) => k.startsWith('fora:'));
      if (fora) partes.push('Eu fiquei um tempo fora do ar nesses dias, então pode ter comprovante que eu não vi');
      partes.push('Tiro da lista de mensalistas? Se alguém pagou ou for pra deixar, me diz quem');
      const ok = await c.m.perguntarATodos({ acao: 'tirar', mes, pessoas: vencidos.map((v) => ({ jogadorId: v.jogadorId, nome: v.nome })), porNaoPagar: true }, partes, `tirar dos mensalistas quem não pagou: ${nomes}`, now, 20);
      if (ok) await fez(`perguntou-tirar:${hoje}`);
      return;
    }
  }
}

/** Anota que o robô está vivo e, se ficou fora do ar com o mês aberto, guarda isso. */
async function marcarPresenca(now: Date, mes: string, avisos: Map<string, Date>, c: ContextoDaRotina): Promise<void> {
  const visto = avisos.get('visto');
  if (visto && now.getTime() - visto.getTime() > FORA_DO_AR_MS && dataDe(now) >= maisDias(primeiraQuarta(mes), -6)) {
    await M.anotarAviso(c.db, mes, `fora:${dataDe(visto)}`, now);
    c.log(`mensalistas: fiquei fora do ar desde ${visto.toISOString()}`);
  }
  if (!visto || now.getTime() - visto.getTime() > 20 * 60_000) await M.anotarAviso(c.db, mes, 'visto', now);
}

