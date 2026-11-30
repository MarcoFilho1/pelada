// O que o robô faz sozinho no mês: pergunta se pode abrir, lembra, conta a situação, pergunta se pode tirar
// quem não pagou e oferece a vaga. Roda de tempos em tempos; o que já saiu fica anotado no banco, então
// reiniciar ou trocar de aparelho não repete nada. Nunca fala no silêncio.
import type { DB } from '@/db/client';
import { mesDaVez, primeiraQuarta, reais, valorProporcional } from '@/domain/mensalidade';
import { dataDe, diaMes, inicioJogo, nomeDoMes } from '@/domain/tempo';
import * as M from '@/server/mensalidades';
import { emSilencio } from './agenda';
import { juntarNomes } from './foto';
import { cobraveis, textoDaSituacao, type Mensalistas } from './mensalistas';

const HORA_MS = 3_600_000;
const DIA_MS = 24 * HORA_MS;
/** Por quantos dias o robô insiste em perguntar se pode tirar quem não pagou. */
export const DIAS_PERGUNTANDO = 3;
/** Sem rodar por mais que isto, ele diz que ficou fora do ar. */
const FORA_DO_AR_MS = 2 * HORA_MS;

const horaDe = (now: Date) => new Date(now.getTime() - 3 * HORA_MS).getUTCHours();
const maisDias = (data: string, n: number) => new Date(Date.parse(`${data}T12:00:00Z`) + n * DIA_MS).toISOString().slice(0, 10);
const curto = (mes: string) => nomeDoMes(mes).split(' ')[0];

export type ContextoDaRotina = { db: DB; m: Mensalistas; log: (l: string) => void };

/** Uma passada. Faz no máximo uma conversa nova por vez. */
export async function rotinaDosMensalistas(now: Date, c: ContextoDaRotina): Promise<void> {
  const config = await M.lerConfig(c.db);
  if (!config) return;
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
    if (avisos.has('nao-abrir') || avisos.has(`perguntou-abrir:${hoje}`)) return;
    const l = await M.nomesDosMensalistas(c.db, mes);
    if (!l.length) return;
    const lista = juntarNomes(l.map((x) => x.nome));
    const valor = reais(config.valorCentavos);
    const ok = await c.m.perguntarATodos(
      { acao: 'abrir', mes, fora: [] },
      [`Tá chegando a mensalidade de ${curto(mes)}`, `Os mensalistas são ${l.length}: ${lista}`, `Posso abrir a cobrança de ${valor} e avisar no grupo? Se alguém sair da lista, me diz quem`],
      `abrir a mensalidade de ${curto(mes)} (${valor}) para ${lista}`,
      now,
      20,
    );
    if (ok) await fez(`perguntou-abrir:${hoje}`);
    return;
  }

  // 2. Recados que não saíram na hora, e o aviso de abertura que não saiu na hora.
  await c.m.entregarRecados();
  if (!avisos.has('abertura')) await c.m.avisarAbertura(mes, now);

  // 3. Ofertas de vaga que venceram.
  for (const nome of await M.vencerOfertas(c.db, mes, now)) {
    await c.m.recado([`${nome} não pagou em 24 horas, então a vaga de mensalista tá livre de novo`], now);
  }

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

  // Comprovantes aceitos: conta a quem cuida, juntando os que chegarem em 3 minutos.
  const novidade = avisos.get('novidade');
  const contada = avisos.get('novidade-contada');
  if (novidade && (!contada || novidade > contada) && now.getTime() - novidade.getTime() >= 3 * 60_000) {
    const novos = aberto.itens.filter((i) => i.situacao === 'paga' && i.origem === 'comprovante' && i.pagaEm && (!contada || i.pagaEm > contada));
    if (novos.length) {
      const partes = [`Caiu a mensalidade de ${juntarNomes(novos.map((x) => x.nome))}`, textoDaSituacao(aberto)];
      const podeLembrar = faltam.length > 0 && !aberto.semLembrete && !avisos.has(`lembrete:${hoje}`) && !avisos.has(`sem-lembrete:${hoje}`) && hora < 20;
      const perguntou = podeLembrar && (await c.m.perguntarATodos({ acao: 'lembrar', mes }, [...partes, 'Quer que eu lembre no grupo quem falta?'], 'lembrar no grupo quem falta', now, 2));
      if (!perguntou) await c.m.recado(partes, now);
    }
    await fez('novidade-contada');
    return;
  }

  // 5. Segunda e terça antes do vencimento, e o próprio dia: situação, e o lembrete no grupo mais tarde.
  if (!aberto.semLembrete && hoje <= primeira && hoje >= maisDias(primeira, -2)) {
    const horaDoGrupo = hoje === primeira ? 13 : 18;
    const perguntou = avisos.get(`perguntou-lembrete:${hoje}`);
    const abriuHoje = dataDe(aberto.abertaEm) === hoje;
    if (faltam.length && !perguntou && hora >= 10 && hora < horaDoGrupo && !(abriuHoje && hoje !== primeira)) {
      const ok = await c.m.perguntarATodos(
        { acao: 'lembrete_marcado', mes, dia: hoje, hora: horaDoGrupo },
        [textoDaSituacao(aberto), `${hoje === primeira ? 'Hoje é o último dia. ' : ''}Pensei em lembrar ${juntarNomes(faltam.map((f) => f.nome))} no grupo às ${horaDoGrupo}h. Concorda?`],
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

  // 7. Vaga livre e gente na fila: pergunta se oferece ao primeiro.
  if (hora >= 10 && hora < 21) {
    const ofertas = aberto.itens.filter((i) => i.situacao === 'oferta').length;
    const livres = (await M.vagasDeMensalista(c.db, mes)) - ofertas;
    if (livres > 0 && valorProporcional(aberto.valorCentavos, mes, now) > 0) {
      const jaOfertados = new Set(aberto.itens.filter((i) => ['oferta', 'paga', 'dispensada', 'aberta'].includes(i.situacao)).map((i) => i.jogadorId));
      const vezes = (id: number) => [...avisos.keys()].filter((k) => k.startsWith(`perguntou-oferta:${id}:`)).length;
      const proximo = (await M.listarInteressados(c.db)).find((x) => !jaOfertados.has(x.jogadorId) && !avisos.has(`nao-oferecer:${x.jogadorId}`) && !avisos.has(`perguntou-oferta:${x.jogadorId}:${hoje}`) && vezes(x.jogadorId) < DIAS_PERGUNTANDO);
      // Enquanto o mês não venceu, quem deve ainda tem a vaga dele: só as vagas livres de verdade contam.
      if (proximo) {
        const valor = reais(valorProporcional(aberto.valorCentavos, mes, now));
        const ok = await c.m.perguntarATodos(
          { acao: 'oferecer', mes, pessoa: proximo },
          [`Tem vaga de mensalista e ${proximo.nome} é o próximo da fila`, `Ofereço por ${valor}? Só entra se pagar em 24 horas`],
          `oferecer a vaga de mensalista a ${proximo.nome} por ${valor}`,
          now,
          20,
        );
        if (ok) await fez(`perguntou-oferta:${proximo.jogadorId}:${hoje}`);
      }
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

