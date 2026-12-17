import { describe, expect, it, vi } from 'vitest';
import { EnvioIncerto, ErroDeLimite } from '@/robo/limite';
import { textoWhatsApp } from '@/domain/copiarLista';
import type { EstadoDaSemana } from '@/server/presencas';
import type { Envio, EstadoDoRobo } from '@/robo/agenda';
import { TEXTO_AJUDA, TEXTO_AJUDA_COMPLETA, TEXTO_AJUDA_PRIVADO, TEXTO_AJUDA_PRIVADO_COMPLETA, TEXTO_SO_3_OU_4, type AcaoNaLista } from '@/robo/comandos';
import { fotografar } from '@/robo/foto';
import { Freio, LIMITE_PERGUNTAS, LIMITE_RESPOSTAS, TEXTO_LIMITE } from '@/robo/freio';
import {
  TEXTO_IMPORTAR_NO_PRIVADO,
  PERGUNTA_MANDAR,
  TEXTO_MANDADOS,
  TEXTO_MANDAR_NO_PRIVADO,
  TEXTO_SEM_ANUNCIO,
  TEXTO_PROPOSTA_VENCIDA,
  TEXTO_SALVOS,
  TEXTO_SEM_PROPOSTA,
  TEXTO_SO_ADMIN_CONFIRMA,
  TEXTO_SO_ADMIN_IMPORTAR,
  TEXTO_TIMES_INDEFINIDOS,
} from '@/robo/responder';
import { DESCONVERSAS } from '@/robo/sigilo';
import { TEXTO_NAO_MEXI, TEXTO_TIMES_DEPOIS, TEXTO_SO_ORGANIZADOR_TIRA } from '@/robo/responder';
import { apelidosDoEnv, calvinhoDoEnv, ferramentasDeMensalistas, ferramentasDoOrganizador, perguntaPendentes, TEXTO_LISTA_MANDADA, TEXTO_JA_MANDEI, lerTrocas, TEXTO_NADA_PARA_DESFAZER, TEXTO_SEM_TIMES_PARA_TROCAR, TEXTO_SO_ADMIN_ANOTAR, ferramentasDeAcao, PREFIXO_NAO_ENTENDI, PREFIXOS_CALVINHO, SALVOS_CALVINHO, configDasRespostas, podeGravarLista, responder, type ContextoDaResposta, type MensagemRecebida } from '@/robo/responder';
import { CALVINHO } from '@/robo/lista-zap';
import { GrupoRecente } from '@/robo/grupo-recente';
import { ConversasPrivadas } from '@/robo/conversa-privada';
import { ErroDeFerramenta, TextoPronto } from '@/robo/ferramentas';
import { INSTRUCOES_VOTO, montarProposta, TEXTO_SO_ADMIN, type AnuncioPendente, type Proposta, type TimesPropostos } from '@/robo/sorteio-zap';
import { TEXTO_COMO_CADASTRAR, TEXTO_MAX_CADASTROS, TEXTO_SO_ADMIN_CADASTRO } from '@/robo/cadastro-zap';

const t = (s: string) => new Date(`${s}-03:00`);
const GRUPO = 'g@g.us';
// Números fictícios.
const ADMIN = '5581990000001';
const OUTRO_ADMIN = '5581990000002';
const QUALQUER = '5581990000009';

const lista: EstadoDaSemana = {
  aberta: true,
  cancelada: false,
  principal: [
    { jogadorId: 1, nome: 'Ana', tipo: 'M', confirmado: true },
    { jogadorId: 2, nome: 'Bia', tipo: 'M', confirmado: false },
  ],
  fila: [{ jogadorId: 3, nome: 'Caio', tipo: 'D', confirmado: false }],
  vagas: 16,
  peladaId: 1,
  data: '2026-11-11',
  estadoManual: null,
  foraDoPrazo: [],
};

const LISTA = textoWhatsApp(lista, lista.data);

function msg(texto: string, over: Partial<MensagemRecebida> = {}): MensagemRecebida {
  return { grupoId: GRUPO, remetenteTelefone: QUALQUER, remetenteNome: 'Zeca', texto, mencionaORobo: true, respondeAoRobo: false, quando: t('2026-11-10T15:40:00'), ...over };
}

const TIMES: TimesPropostos = {
  peladaId: 1,
  times: [
    { jogadores: [{ id: 1, nome: 'Ana', nota: 3 }], completes: [], soma: 3 },
    { jogadores: [{ id: 2, nome: 'Bia', nota: 2.5 }], completes: [], soma: 2.5 },
  ],
};
const BLOCOS = '⚪ Branco (3,0)\n- Ana 3,0\n\n⚫ Preto (2,5)\n- Bia 2,5\n\nDiferença: 0,5';
const textoProposta = (nome = 'Zeca', origem: 'sorteio' | 'importado' = 'sorteio') =>
  `${origem === 'sorteio' ? `Sorteei, pedido de ${nome}` : `Peguei os times que ${nome} mandou`}\n\n${BLOCOS}\n\n${INSTRUCOES_VOTO}`;

function proposta(over: Partial<Proposta> = {}): Proposta {
  return { ...montarProposta('sorteio', { telefone: ADMIN, nome: 'Zeca' }, t('2026-11-11T15:00:00'), TIMES), ...over };
}

function ctx(over: Partial<ContextoDaResposta> = {}, relogio = () => t('2026-11-10T15:40:00')) {
  const c = {
    estadoGrupoId: GRUPO,
    freio: new Freio(relogio),
    admins: [ADMIN, OUTRO_ADMIN],
    ia: { chave: 'chave-falsa', modelo: 'claude-haiku-5-5' },
    ultimo: null as Envio | null,
    proposta: { atual: null as Proposta | null },
    anuncio: { atual: null as AnuncioPendente | null },
    lerLista: vi.fn(async () => lista),
    propor: vi.fn(async (): Promise<TimesPropostos | { erro: string }> => TIMES),
    importar: vi.fn(async (): Promise<TimesPropostos | { erro: string }> => TIMES),
    salvar: vi.fn(async (): Promise<{ ok: true } | { erro: string }> => ({ ok: true })),
    avisarOrganizadores: vi.fn(async () => {}),
    anunciarNoGrupo: vi.fn(async () => {}),
    perguntar: vi.fn(async () => 'O João está na lista.'),
    mexerNaLista: vi.fn(async (): Promise<{ texto: string; mudou: boolean }> => ({ texto: 'Pepe entrou na lista.', mudou: true })),
    consultar: vi.fn(async () => 'Quem mais fez gol em novembro\n🥇 Pepe 5'),
    cadastrar: vi.fn(async (): Promise<{ texto: string; mudou: boolean }> => ({ texto: 'Cadastrei Caio com 2,5', mudou: true })),
    linkAnotar: vi.fn(async (): Promise<{ url: string; data?: string } | { erro: string }> => ({ url: 'https://pelada.exemplo/anotar/CHAVE', data: '2026-11-18' })),
    notas: vi.fn(async () => 'As notas dos 2:\nAna 3,0\nBia 2,5'),
    mudarNota: vi.fn(async (): Promise<{ texto: string; mudou: boolean }> => ({ texto: 'Ana foi de 3,0 pra 3,5', mudou: true })),
    urlSite: 'https://pelada.exemplo',
    enviar: vi.fn(async () => {}),
    log: vi.fn(),
    ...over,
  };
  return c;
}

describe('responder: quando não responde', () => {
  it('sem marcação, outro grupo ou grupo não configurado: ignora', async () => {
    const c = ctx();
    expect(await responder(msg('lista', { mencionaORobo: false }), c)).toBeNull();
    expect(await responder(msg('lista', { grupoId: 'outro@g.us' }), c)).toBeNull();
    expect(await responder(msg('lista'), { ...c, estadoGrupoId: null })).toBeNull();
    expect(c.enviar).not.toHaveBeenCalled();
    expect(c.lerLista).not.toHaveBeenCalled();
  });

  it('silêncio 23:00–08:00: não responde (nem sorteio)', async () => {
    for (const quando of [t('2026-11-10T23:00:00'), t('2026-11-11T02:00:00'), t('2026-11-11T07:59:00')]) {
      const c = ctx();
      expect(await responder(msg('lista', { quando }), c)).toBeNull();
      expect(await responder(msg('sortear', { quando, remetenteTelefone: ADMIN }), c)).toBeNull();
      expect(c.enviar).not.toHaveBeenCalled();
    }
    const c = ctx();
    expect(await responder(msg('ajuda', { quando: t('2026-11-11T08:00:00') }), c)).not.toBeNull();
  });

  it('sem espera por minuto: marcações seguidas são todas respondidas', async () => {
    const c = ctx();
    expect((await responder(msg('ajuda'), c))?.texto).toContain(TEXTO_AJUDA);
    expect((await responder(msg('fila'), c))?.texto).toBe('Na fila tá assim:\n1. Caio');
    expect((await responder(msg('falta'), c))?.texto).toBe('Falta Bia confirmar');
  });

  it('limite de 10 por minuto: a 11ª não responde e não registra resposta', async () => {
    const c = ctx();
    for (let i = 0; i < LIMITE_RESPOSTAS; i++) expect(await responder(msg('fila'), c)).not.toBeNull();
    const registrar = vi.spyOn(c.freio, 'registrarResposta');
    expect(await responder(msg('fila'), c)).toBeNull();
    expect(registrar).not.toHaveBeenCalled();
    expect(vi.mocked(c.enviar).mock.calls.filter((x) => x[0] === 'Na fila tá assim:\n1. Caio')).toHaveLength(LIMITE_RESPOSTAS);
  });

  it('registra a resposta só depois de enviar; envio que falha é registrado no log e não conta', async () => {
    const c = ctx();
    const registrar = vi.spyOn(c.freio, 'registrarResposta');
    await responder(msg('ajuda'), c);
    expect(vi.mocked(c.enviar).mock.calls.map((x) => x[0])).toEqual(TEXTO_AJUDA.split('\n\n'));
    expect(registrar).toHaveBeenCalledTimes(1);
    expect(vi.mocked(c.enviar).mock.invocationCallOrder[0]).toBeLessThan(registrar.mock.invocationCallOrder[0]);

    const f = ctx({ enviar: vi.fn(async () => Promise.reject(new Error('sem rede'))) });
    const registrarF = vi.spyOn(f.freio, 'registrarResposta');
    expect(await responder(msg('ajuda'), f)).toBeNull();
    expect(registrarF).not.toHaveBeenCalled();
    expect(f.log).toHaveBeenCalledWith(expect.stringContaining('sem rede'));
    expect(f.enviar).toHaveBeenCalledTimes(1);
  });
});

describe('responder: comandos fixos', () => {
  it('ajuda sai em mensagens curtas; ajuda completa traz os comandos', async () => {
    const c = ctx({ enviarPartes: vi.fn(async () => undefined) });
    await responder(msg('ajuda'), c);
    expect(c.enviarPartes).toHaveBeenCalledWith(TEXTO_AJUDA.split('\n\n'));
    expect((await responder(msg('ajuda completa'), ctx()))?.texto).toBe(TEXTO_AJUDA_COMPLETA);
  });

  it('sorteio: os times numa mensagem, e como aprovar em mensagens separadas', async () => {
    const c = ctx();
    await responder(msg('sortear', { privado: true, mencionaORobo: false, remetenteTelefone: ADMIN, grupoId: 'p@s' }), c);
    const saiu = vi.mocked(c.enviar).mock.calls.map((x) => x[0]);
    expect(saiu[0]).toMatch(/^Sorteei, pedido de/);
    expect(saiu[0]).not.toContain('Gostou?');
    expect(saiu.slice(-2)).toEqual(INSTRUCOES_VOTO.split('\n\n'));
  });

  it('nota fora da régua: pergunta a certa e a resposta segue dali', async () => {
    const cadastrar = vi.fn(async (p: { nome: string; nota: number | null }[]) =>
      p[0].nota === 7 ? { texto: 'A nota vai de 0 a 6, de meio em meio. Qual a de Zé?', mudou: false } : { texto: 'Cadastrei Zé com 3,5', mudou: true },
    );
    const mudarNota = vi.fn(async (_nome: string, nota: number) => (nota === 7 ? { texto: 'A nota vai de 0 a 6, de meio em meio. Qual a de Caio?', mudou: false } : { texto: 'Caio foi de 3,0 pra 3,5', mudou: true }));
    const c = ctx({ cadastrar, mudarNota, memoria: new ConversasPrivadas() });
    const de = (texto: string) => responder(msg(texto, { privado: true, mencionaORobo: false, remetenteTelefone: ADMIN, grupoId: 'p@s' }), c);
    await de('cadastrar Zé - 7');
    expect((await de('3,5'))!.texto).toContain('Cadastrei Zé com 3,5');
    await de('nota Caio 7');
    expect((await de('3,5'))!.texto).toContain('Caio foi de 3,0 pra 3,5');
    expect(mudarNota).toHaveBeenLastCalledWith('Caio', 3.5, expect.anything());
  });

  it('ajuda, falta confirmar e fila', async () => {
    expect((await responder(msg('ajuda'), ctx({ ia: null })))?.texto).toBe(TEXTO_AJUDA_COMPLETA);
    expect((await responder(msg('falta confirmar'), ctx()))?.texto).toBe('Falta Bia confirmar');
    expect((await responder(msg('fila'), ctx()))?.texto).toBe('Na fila tá assim:\n1. Caio');
  });

  it('respostas que não são a lista completa não marcam ehListaCompleta', async () => {
    const r = await responder(msg('fila'), ctx());
    expect(r?.ehListaCompleta).toBe(false);
  });
});

describe('responder: lista', () => {
  const ultimoSemMudanca: Envio = { quando: t('2026-11-10T15:30:10').toISOString(), rodada: t('2026-11-10T15:30:00').toISOString(), tipo: 'rodada', foto: fotografar(lista) };

  it('sem mudança desde a última mensagem do robô: "Não mudou nada desde a última" + linha em branco + lista completa', async () => {
    const c = ctx({ ultimo: ultimoSemMudanca });
    const r = await responder(msg('lista'), c);
    expect(r?.texto).toBe(`Não mudou nada desde a última\n\n${textoWhatsApp(lista, lista.data)}`);
    expect(r?.texto).toContain('Ana');
    expect(r?.texto).toContain('Caio');
    // Reenvio sem mudança não precisa virar a última lista.
    expect(r?.ehListaCompleta).toBe(false);
    expect(r?.gravar).toBeUndefined();
    expect(c.enviar).toHaveBeenCalledWith(r?.texto);
  });

  it('só o nome de alguém mudou: diz a troca, em vez de "não mudou nada"', async () => {
    const antes = fotografar(lista);
    antes.jogadores[1] = { ...antes.jogadores[1], nome: 'Anna' };
    const r = await responder(msg('lista'), ctx({ ultimo: { ...ultimoSemMudanca, foto: antes } }));
    expect(r?.texto).toBe(`Anna agora tá como Ana\n\n${LISTA}`);
    expect(r?.gravar).toEqual({ tipo: 'rodada', foto: fotografar(lista) });
  });

  it('marcação sem texto também é a lista', async () => {
    const r = await responder(msg(''), ctx({ ultimo: ultimoSemMudanca }));
    expect(r?.texto.startsWith('Não mudou nada desde a última\n\n')).toBe(true);
  });

  it('nunca manda a frase curta antiga', async () => {
    const r = await responder(msg('lista'), ctx({ ultimo: ultimoSemMudanca }));
    expect(r?.texto).not.toContain('não mudou desde');
  });

  it('com mudança: cabeçalho + lista completa, marca ehListaCompleta com a foto para gravar', async () => {
    const antes = fotografar({ ...lista, fila: [] });
    const c = ctx({ ultimo: { ...ultimoSemMudanca, foto: antes } });
    const r = await responder(msg('lista'), c);
    expect(r?.ehListaCompleta).toBe(true);
    expect(r?.texto.split('\n')[0]).toBe('Caio tá na fila');
    expect(r?.texto).toContain('Ana');
    expect(r?.texto).toContain('Caio');
    expect(r?.gravar).toEqual({ tipo: 'rodada', foto: fotografar(lista) });
  });

  it('sem mensagem anterior da semana: lista completa com o título da semana', async () => {
    const c = ctx({ ultimo: { ...ultimoSemMudanca, foto: { ...fotografar(lista), dataQuarta: '2026-11-04' } } });
    const r = await responder(msg('lista'), c);
    expect(r?.texto.startsWith('Tá assim pra quarta, 11/11')).toBe(true);
    expect(r).toMatchObject({ ehListaCompleta: true, gravar: { tipo: 'primeira' } });
  });

  it('fora da janela (sábado): responde a lista, mas não vira a última lista das rodadas', async () => {
    const c = ctx({}, () => t('2026-11-14T10:00:00'));
    const r = await responder(msg('lista', { quando: t('2026-11-14T10:00:00') }), c);
    expect(c.enviar).toHaveBeenCalledTimes(1);
    expect(r?.texto).toContain('Ana');
    expect(podeGravarLista(t('2026-11-14T10:00:05'), r!.gravar!.foto, { ultimo: null, aberturaEnviada: null, grupoId: GRUPO })).toBe(false);
    expect(c.lerLista).toHaveBeenCalledWith(t('2026-11-14T10:00:00'));
  });

  it('pelada cancelada desde a última mensagem: avisa o cancelamento e grava como cancelada', async () => {
    const c = ctx({ ultimo: ultimoSemMudanca, lerLista: vi.fn(async () => ({ ...lista, estadoManual: 'cancelada' as const })) });
    const r = await responder(msg('lista'), c);
    expect(r?.texto).toBe('Gente, não vai ter pelada quarta, 11/11');
    expect(r?.gravar?.tipo).toBe('cancelada');
  });
});

describe('responder: pergunta livre', () => {
  it('sem chave ou sem modelo: responde a lista de comandos', async () => {
    const c = ctx({ ia: null });
    expect((await responder(msg('quem é o artilheiro?'), c))?.texto).toBe(TEXTO_AJUDA_COMPLETA);
    expect(c.perguntar).not.toHaveBeenCalled();
  });

  it('pergunta à IA com o relógio e conta a pergunta', async () => {
    const c = ctx();
    const registrar = vi.spyOn(c.freio, 'registrarPergunta');
    const r = await responder(msg('o João está na lista?'), c);
    expect(r).toMatchObject({ texto: 'O João está na lista.', ehListaCompleta: false });
    expect(c.perguntar).toHaveBeenCalledWith(
      'o João está na lista?',
      expect.objectContaining({ agora: expect.any(Function), quem: 'Zeca', ehJonas: false, acoes: expect.arrayContaining([expect.objectContaining({ nome: 'adicionar_jogador' })]) }),
    );
    expect(registrar).toHaveBeenCalledTimes(1);
  });

  it('passou do limite do dia: texto do limite, sem chamar a IA', async () => {
    const c = ctx();
    for (let i = 0; i < LIMITE_PERGUNTAS; i++) c.freio.registrarPergunta();
    expect((await responder(msg('quem é o artilheiro?'), c))?.texto).toBe(TEXTO_LIMITE);
    expect(c.perguntar).not.toHaveBeenCalled();
  });
});

describe('responder: sorteio com 2 de 3', () => {
  // Cada passo um minuto depois, para o freio deixar responder.
  const relogio = (() => {
    let n = 0;
    return { agora: () => new Date(t('2026-11-11T15:00:00').getTime() + n * 60_000), andar: () => n++ };
  })();
  const passo = (texto: string, c: ReturnType<typeof ctx>, tel: string | null, over: Partial<MensagemRecebida> = {}) => {
    relogio.andar();
    return responder(msg(texto, { remetenteTelefone: tel, quando: relogio.agora(), ...over }), c);
  };
  const noPrivado = (tel: string, nome: string) => ({ privado: true, grupoId: `${tel}@s.whatsapp.net`, mencionaORobo: false, remetenteNome: nome });

  it('quem não é admin (ou sem telefone) recebe o aviso, sem propor', async () => {
    const c = ctx({}, relogio.agora);
    expect((await passo('sortear', c, QUALQUER))?.texto).toBe(TEXTO_SO_ADMIN);
    expect((await passo('sortear', c, null))?.texto).toBe(TEXTO_SO_ADMIN);
    expect(c.propor).not.toHaveBeenCalled();
    expect(c.proposta.atual).toBeNull();
  });

  it('"sortear 3 times" propõe em 3; "sortear" em 4; "sortear 5 times" recusa sem propor', async () => {
    const c = ctx({}, relogio.agora);
    await passo('sortear 3 times', c, ADMIN);
    expect(c.propor).toHaveBeenLastCalledWith(expect.any(Date), 3, false);
    await passo('sortear', c, ADMIN);
    expect(c.propor).toHaveBeenLastCalledWith(expect.any(Date), 4, false);
    expect((await passo('sortear 5 times', c, ADMIN))?.texto).toBe(TEXTO_SO_3_OU_4);
    expect(c.propor).toHaveBeenCalledTimes(2);
  });

  it('no grupo: a proposta aparece no grupo, mas os outros organizadores só recebem quando quem sorteou aprovar; a nova substitui a antiga', async () => {
    const c = ctx({}, relogio.agora);
    expect((await passo('sortear', c, ADMIN))?.texto).toBe(textoProposta());
    expect(c.avisarOrganizadores).not.toHaveBeenCalled();
    expect(c.proposta.atual).toMatchObject({ origem: 'sorteio', quemPropos: ADMIN, votos: [] });
    await passo('sim', c, ADMIN);
    expect(c.proposta.atual?.votos).toEqual([ADMIN]);
    await passo('sorteia', c, OUTRO_ADMIN);
    expect(c.proposta.atual).toMatchObject({ quemPropos: OUTRO_ADMIN, votos: [] });
  });

  it('erro ao propor: responde o erro e não guarda nada', async () => {
    const c = ctx({ propor: vi.fn(async () => ({ erro: '📅 Hoje não tem pelada para sortear.' })) }, relogio.agora);
    expect((await passo('sortear', c, ADMIN))?.texto).toBe('📅 Hoje não tem pelada para sortear.');
    expect(c.proposta.atual).toBeNull();
    expect(c.avisarOrganizadores).not.toHaveBeenCalled();
  });

  it('no privado: 1º sim de quem sorteou conta e avisa os outros; 2º sim de outro organizador salva, NÃO manda no grupo e pergunta a quem sorteou', async () => {
    const c = ctx({}, relogio.agora);
    expect((await passo('sortear', c, ADMIN, noPrivado(ADMIN, 'Marco')))?.texto).toBe(textoProposta('Marco'));
    expect(c.avisarOrganizadores).not.toHaveBeenCalled();
    expect((await passo('sim', c, ADMIN, noPrivado(ADMIN, 'Marco')))?.texto).toBe('Beleza, mandei pros outros e falta 1 confirmar\n\nQuando confirmarem eu te pergunto se mando no grupo');
    expect(c.avisarOrganizadores).toHaveBeenLastCalledWith(
      `Marco aprovou esses times, responde *sim* que eu salvo no site\n\nSorteei, pedido de Marco\n\n${BLOCOS}`,
      [ADMIN],
    );
    expect((await passo('sim', c, ADMIN, noPrivado(ADMIN, 'Marco')))?.texto).toBe('Tu já confirmou, falta 1');
    expect(c.salvar).not.toHaveBeenCalled();

    const guardada = c.proposta.atual;
    expect((await passo('sim', c, OUTRO_ADMIN, noPrivado(OUTRO_ADMIN, 'Pepe')))?.texto).toBe(`${TEXTO_SALVOS}\n\nMarco decide quando mandar no grupo`);
    expect(c.salvar).toHaveBeenCalledWith(expect.any(Date), { ...guardada, votos: [ADMIN, OUTRO_ADMIN] });
    expect(c.anunciarNoGrupo).not.toHaveBeenCalled();
    // Só quem sorteou recebe a pergunta (todos os outros ficam no `exceto`).
    expect(c.avisarOrganizadores).toHaveBeenLastCalledWith(`Pepe confirmou e salvei os times no site\n\n${PERGUNTA_MANDAR}`, [OUTRO_ADMIN], ['Pepe']);
    expect(c.anuncio.atual).toMatchObject({ texto: `Os times da noite\n\n${BLOCOS}`, quemPropos: ADMIN });
    expect(c.proposta.atual).toBeNull();
    expect((await passo('sim', c, ADMIN, noPrivado(ADMIN, 'Marco')))?.texto).toContain('Não tem nada esperando um sim');
  });

  it('no privado, com times esperando o voto: "Confirmar" (e parecidos) do outro organizador é o voto nos times, não presença na lista', async () => {
    // 25/11: o Pepe recebeu os times, respondeu "Confirmar" e o robô confirmou a presença dele na lista.
    for (const palavra of ['Confirmar', 'confirmo', 'Confirmado!', 'confirmar os times', 'ok', 'Pode ser', 'aprovado', 'fechado']) {
      const c = ctx({}, relogio.agora);
      await passo('sortear', c, ADMIN, noPrivado(ADMIN, 'Marco'));
      await passo('sim', c, ADMIN, noPrivado(ADMIN, 'Marco'));
      expect((await passo(palavra, c, OUTRO_ADMIN, noPrivado(OUTRO_ADMIN, 'Pepe')))?.texto, palavra).toBe(`${TEXTO_SALVOS}\n\nMarco decide quando mandar no grupo`);
      expect(c.mexerNaLista, palavra).not.toHaveBeenCalled();
      expect(c.perguntar, palavra).not.toHaveBeenCalled();
    }
  });

  it('"confirmar" com nome, ou sem times esperando, continua sendo a lista', async () => {
    const comTimes = ctx({}, relogio.agora);
    await passo('sortear', comTimes, ADMIN, noPrivado(ADMIN, 'Marco'));
    await passo('sim', comTimes, ADMIN, noPrivado(ADMIN, 'Marco'));
    await passo('confirmar Ana', comTimes, OUTRO_ADMIN, noPrivado(OUTRO_ADMIN, 'Pepe'));
    expect(comTimes.mexerNaLista).toHaveBeenCalled();
    expect(comTimes.salvar).not.toHaveBeenCalled();
    // Quem já votou e diz "confirmar" de novo não vota outra vez: segue o caminho normal.
    const jaVotou = ctx({}, relogio.agora);
    await passo('sortear', jaVotou, ADMIN, noPrivado(ADMIN, 'Marco'));
    await passo('sim', jaVotou, ADMIN, noPrivado(ADMIN, 'Marco'));
    await passo('confirmar', jaVotou, ADMIN, noPrivado(ADMIN, 'Marco'));
    expect(jaVotou.salvar).not.toHaveBeenCalled();
    const semTimes = ctx({}, relogio.agora);
    await passo('confirmar', semTimes, OUTRO_ADMIN, noPrivado(OUTRO_ADMIN, 'Pepe'));
    expect(semTimes.salvar).not.toHaveBeenCalled();
  });

  it('2º sim no grupo: salva, mas o grupo não recebe os times; quem sorteou recebe a pergunta no privado', async () => {
    const c = ctx({}, relogio.agora);
    await passo('sortear', c, ADMIN);
    await passo('sim', c, ADMIN);
    const r = await passo('sim', c, OUTRO_ADMIN, { remetenteNome: 'Pepe' });
    expect(r?.texto).toBe(`${TEXTO_SALVOS}\n\nZeca decide quando mandar no grupo`);
    expect(r?.texto).not.toContain('Branco');
    expect(c.anunciarNoGrupo).not.toHaveBeenCalled();
  });

  it('outro organizador dá sim antes de quem sorteou aprovar: não conta e ele fica sabendo que precisa esperar', async () => {
    const c = ctx({}, relogio.agora);
    await passo('sortear', c, ADMIN, noPrivado(ADMIN, 'Marco'));
    expect((await passo('sim', c, OUTRO_ADMIN, noPrivado(OUTRO_ADMIN, 'Pepe')))?.texto).toBe('Marco ainda não aprovou, quando aprovar eu te mando');
    expect(c.proposta.atual?.votos).toEqual([]);
    expect(c.salvar).not.toHaveBeenCalled();
  });

  it('com 3 organizadores, no 2º sim o terceiro só é avisado de que está salvo', async () => {
    const c = ctx({ admins: [ADMIN, OUTRO_ADMIN, QUALQUER] }, relogio.agora);
    await passo('sortear', c, ADMIN, noPrivado(ADMIN, 'Marco'));
    await passo('sim', c, ADMIN, noPrivado(ADMIN, 'Marco'));
    await passo('sim', c, OUTRO_ADMIN, noPrivado(OUTRO_ADMIN, 'Pepe'));
    expect(c.avisarOrganizadores).toHaveBeenLastCalledWith('Salvei os times no site, Marco decide quando mandar no grupo', [ADMIN, OUTRO_ADMIN], ['Marco']);
  });

  it('mandar: só quem sorteou, só no privado; aí os times vão ao grupo e os outros são avisados', async () => {
    const c = ctx({}, relogio.agora);
    await passo('sortear', c, ADMIN, noPrivado(ADMIN, 'Marco'));
    await passo('sim', c, ADMIN, noPrivado(ADMIN, 'Marco'));
    await passo('sim', c, OUTRO_ADMIN, noPrivado(OUTRO_ADMIN, 'Pepe'));
    expect((await passo('mandar', c, OUTRO_ADMIN, noPrivado(OUTRO_ADMIN, 'Pepe')))?.texto).toBe('Quem manda esses no grupo é Marco, que propôs');
    expect((await passo('mandar', c, ADMIN))?.texto).toBe(TEXTO_MANDAR_NO_PRIVADO);
    expect(c.anunciarNoGrupo).not.toHaveBeenCalled();
    expect((await passo('pode mandar', c, ADMIN, noPrivado(ADMIN, 'Marco')))?.texto).toBe(TEXTO_MANDADOS);
    expect(c.anunciarNoGrupo).toHaveBeenCalledWith(`Os times da noite\n\n${BLOCOS}`);
    expect(c.avisarOrganizadores).toHaveBeenLastCalledWith('Marco mandou os times no grupo', [ADMIN], ['Marco']);
    expect(c.anuncio.atual).toBeNull();
    expect((await passo('mandar', c, ADMIN, noPrivado(ADMIN, 'Marco')))?.texto).toBe(TEXTO_SEM_ANUNCIO);
  });

  it('enquanto os times salvos esperam o mandar, "times" no grupo não mostra nada; no privado mostra; um sortear novo descarta', async () => {
    const c = ctx({ consultar: vi.fn(async () => 'Os times de quarta, 11/11') }, relogio.agora);
    c.anuncio.atual = { texto: 'Os times da noite\n\nX', quemPropos: ADMIN, quemProposNome: 'Marco', peladaId: 1, criadoEm: relogio.agora() };
    expect((await passo('times', c, QUALQUER))?.texto).toBe(TEXTO_TIMES_INDEFINIDOS);
    expect((await passo('times', c, OUTRO_ADMIN, noPrivado(OUTRO_ADMIN, 'Pepe')))?.texto).toBe('Esses tão salvos, esperando Marco mandar no grupo\n\nOs times da noite\n\nX');
    await passo('sortear', c, ADMIN);
    expect(c.anuncio.atual).toBeNull();
  });

  it('falha ao mandar no grupo: avisa e deixa tentar de novo', async () => {
    const c = ctx({ anunciarNoGrupo: vi.fn(async () => { throw new Error('caiu'); }) }, relogio.agora);
    c.anuncio.atual = { texto: 'T', quemPropos: ADMIN, quemProposNome: 'Marco', peladaId: 1, criadoEm: relogio.agora() };
    expect((await passo('mandar', c, ADMIN, noPrivado(ADMIN, 'Marco')))?.texto).toBe('Não consegui mandar agora, tenta *mandar* de novo daqui a pouco');
    expect(c.anuncio.atual).not.toBeNull();
  });

  it('o site recusa ao salvar: a proposta acaba e todos recebem o motivo', async () => {
    const c = ctx({ salvar: vi.fn(async () => ({ erro: 'A lista mudou depois do sorteio, pede *sortear* de novo' })) }, relogio.agora);
    await passo('sortear', c, ADMIN);
    await passo('sim', c, ADMIN);
    const esperado = 'A lista mudou depois do sorteio, pede *sortear* de novo\n\nOs times não foram salvos';
    expect((await passo('sim', c, OUTRO_ADMIN))?.texto).toBe(esperado);
    expect(c.avisarOrganizadores).toHaveBeenLastCalledWith(esperado, [OUTRO_ADMIN]);
    expect(c.proposta.atual).toBeNull();
    expect(c.anunciarNoGrupo).not.toHaveBeenCalled();
  });

  it('"sim" de quem não é organizador não conta; sem proposta, não tem o que confirmar', async () => {
    const c = ctx({}, relogio.agora);
    expect((await passo('sim', c, QUALQUER))?.texto).toBe(TEXTO_SEM_PROPOSTA);
    await passo('sortear', c, ADMIN);
    expect((await passo('sim', c, QUALQUER))?.texto).toBe(TEXTO_SO_ADMIN_CONFIRMA);
    expect((await passo('sim', c, null))?.texto).toBe(TEXTO_SO_ADMIN_CONFIRMA);
    expect(c.proposta.atual?.votos).toEqual([]);
  });

  it('proposta com 60 minutos: vence e acaba', async () => {
    const c = ctx({}, relogio.agora);
    relogio.andar();
    c.proposta.atual = proposta({ criadaEm: new Date(relogio.agora().getTime() - 60 * 60_000) });
    expect((await passo('sim', c, ADMIN))?.texto).toBe(TEXTO_PROPOSTA_VENCIDA);
    expect(c.proposta.atual).toBeNull();
  });

  it('com o limite de respostas cheio: o "sim" de organizador passa; o de outra pessoa é barrado', async () => {
    const c = ctx({}, relogio.agora);
    relogio.andar();
    const quando = relogio.agora();
    await responder(msg('sortear', { remetenteTelefone: ADMIN, quando }), c);
    for (let i = 1; i < LIMITE_RESPOSTAS; i++) await responder(msg('fila', { quando }), c);
    expect(await responder(msg('sim', { remetenteTelefone: QUALQUER, quando }), c)).toBeNull();
    expect((await responder(msg('sim', { remetenteTelefone: ADMIN, quando }), c))?.texto).toBe('Beleza, mandei pros outros e falta 1 confirmar\n\nQuando confirmarem eu te pergunto se mando no grupo');
  });

  it('"sim" citando o robô, sem marcar: conta; citação sem "sim" ou sem proposta é ignorada', async () => {
    const c = ctx({}, relogio.agora);
    const cita = (texto: string, tel = ADMIN) => passo(texto, c, tel, { mencionaORobo: false, respondeAoRobo: true });
    expect(await cita('sim')).toBeNull();
    await passo('sortear', c, ADMIN);
    expect(await cita('legal')).toBeNull();
    expect((await cita('sim', ADMIN))?.texto).toBe('Beleza, mandei pros outros e falta 1 confirmar\n\nQuando confirmarem eu te pergunto se mando no grupo');
  });

  it('sortear, sim ou importar de remetente sem telefone (só LID): uma linha no log', async () => {
    const c = ctx({}, relogio.agora);
    for (const cmd of ['sortear', 'sim', 'importar Ana']) {
      vi.mocked(c.log).mockClear();
      await passo(cmd, c, null);
      expect(c.log).toHaveBeenCalledWith('marcação de remetente sem telefone (LID): não dá para saber se é organizador');
    }
  });

  it('pedido de sorteio em texto livre vai para a IA, que só sorteia pela ferramenta (sem confirmar)', async () => {
    const c = ctx({}, relogio.agora);
    await passo('sorteia os times aí', c, ADMIN);
    expect(c.propor).not.toHaveBeenCalled();
    expect(c.perguntar).toHaveBeenCalledWith('sorteia os times aí', expect.objectContaining({ acoes: expect.arrayContaining([expect.objectContaining({ nome: 'pedir_sorteio', sorteio: true })]) }));
    expect(c.perguntar).toHaveBeenCalledWith('sorteia os times aí', expect.objectContaining({ acoes: expect.not.arrayContaining([expect.objectContaining({ nome: 'confirmar_sorteio' })]) }));
  });
});

describe('importar times (privado)', () => {
  const privado = (texto: string, tel: string | null = ADMIN) =>
    msg(texto, { privado: true, grupoId: `${ADMIN}@s.whatsapp.net`, remetenteTelefone: tel, mencionaORobo: false, remetenteNome: 'Marco' });

  it('organizador no privado: lê os times colados (com as quebras de linha) e vira proposta importada', async () => {
    const c = ctx();
    const r = await responder(privado('importar times:\nTime 1\nAna\n\nTime 2\nBia'), c);
    expect(c.importar).toHaveBeenCalledWith(expect.any(Date), 'Time 1\nAna\n\nTime 2\nBia');
    expect(r?.texto).toBe(textoProposta('Marco', 'importado'));
    expect(c.proposta.atual).toMatchObject({ origem: 'importado', votos: [] });
    expect(c.avisarOrganizadores).not.toHaveBeenCalled();
  });

  it('nomes com problema: responde o que corrigir e não cria proposta', async () => {
    const c = ctx({ importar: vi.fn(async () => ({ erro: '🤔 Não deu para importar:\n- "Anaa": não achei.' })) });
    expect((await responder(privado('importar Anaa'), c))?.texto).toBe('🤔 Não deu para importar:\n- "Anaa": não achei.');
    expect(c.proposta.atual).toBeNull();
  });

  it('no grupo não importa (os times vazariam); quem não é organizador também não', async () => {
    const c = ctx();
    expect((await responder(msg('importar Ana', { remetenteTelefone: ADMIN }), c))?.texto).toBe(TEXTO_IMPORTAR_NO_PRIVADO);
    expect((await responder(msg('importar Ana', { remetenteTelefone: QUALQUER }), ctx()))?.texto).toBe(TEXTO_SO_ADMIN_IMPORTAR);
    expect(c.importar).not.toHaveBeenCalled();
  });
});

describe('times com proposta pendente (sem vazar)', () => {
  it('no grupo: "ainda não foram definidos", mesmo com times salvos; sem proposta, os salvos', async () => {
    const c = ctx({ consultar: vi.fn(async () => 'Os times de hoje\n\n⚪ Branco\n- Ana') });
    c.proposta.atual = proposta({ criadaEm: t('2026-11-10T15:30:00') });
    expect((await responder(msg('times'), c))?.texto).toBe(TEXTO_TIMES_INDEFINIDOS);
    expect(c.consultar).not.toHaveBeenCalled();
    c.proposta.atual = null;
    expect((await responder(msg('times'), c))?.texto).toBe('Os times de hoje\n\n⚪ Branco\n- Ana');
  });

  it('proposta vencida não trava mais', async () => {
    const c = ctx({ consultar: vi.fn(async () => 'Os times de hoje') });
    c.proposta.atual = proposta({ criadaEm: t('2026-11-10T14:00:00') });
    expect((await responder(msg('times'), c))?.texto).toBe('Os times de hoje');
  });

  it('no privado do organizador: mostra a proposta e quantos votos tem', async () => {
    const c = ctx();
    c.proposta.atual = proposta({ criadaEm: t('2026-11-10T15:30:00'), votos: [ADMIN] });
    const r = await responder(msg('times', { privado: true, grupoId: 'x@s.whatsapp.net', remetenteTelefone: OUTRO_ADMIN, mencionaORobo: false }), c);
    expect(r?.texto).toBe(`Esses tão esperando confirmação, 1 de 2\n\n${textoProposta()}`);
  });

  it('a ferramenta ver_times da IA segue a mesma regra', async () => {
    const c = ctx();
    c.proposta.atual = proposta({ criadaEm: t('2026-11-10T15:30:00') });
    const f = ferramentasDeAcao(msg('x'), c).find((x) => x.nome === 'ver_times')!;
    expect(await f.executar({})).toEqual(new TextoPronto(TEXTO_TIMES_INDEFINIDOS, 'lista'));
  });

  it('ver_times sem times salvos, para organizador: vai à IA como dado, não como texto pronto que repete a fala dela', async () => {
    const c = ctx({ consultar: vi.fn(async () => 'Ainda não sorteamos os times') });
    const m = msg('cadê os times?', { privado: true, grupoId: 'x@s.whatsapp.net', remetenteTelefone: OUTRO_ADMIN, mencionaORobo: false });
    const r = await ferramentasDeAcao(m, c).find((x) => x.nome === 'ver_times')!.executar({});
    expect(r).not.toBeInstanceOf(TextoPronto);
    expect(r).toMatchObject({ times: null });
  });
});

describe('configDasRespostas (.env)', () => {
  it('ANTHROPIC_API_KEY liga as perguntas com o claude-haiku-5-5; admins separados por vírgula', () => {
    expect(configDasRespostas({ ANTHROPIC_API_KEY: ' k ', ROBO_ADMINS: `${ADMIN}, ${OUTRO_ADMIN} ,` })).toEqual({
      ia: { chave: 'k', modelo: 'claude-haiku-5-5' },
      admins: [ADMIN, OUTRO_ADMIN],
    });
  });

  it('ROBO_MODELO troca o modelo', () => {
    expect(configDasRespostas({ ANTHROPIC_API_KEY: 'k', ROBO_MODELO: ' claude-sonnet-5-5 ' }).ia).toEqual({ chave: 'k', modelo: 'claude-sonnet-5-5' });
    expect(configDasRespostas({ ANTHROPIC_API_KEY: 'k', ROBO_MODELO: '  ' }).ia).toEqual({ chave: 'k', modelo: 'claude-haiku-5-5' });
  });

  it('sem chave: perguntas desligadas (a chave antiga da OpenRouter não vale mais); sem admins: lista vazia', () => {
    expect(configDasRespostas({ ROBO_MODELO: 'claude-haiku-5-5' })).toEqual({ ia: null, admins: [] });
    expect(configDasRespostas({ ANTHROPIC_API_KEY: '   ' })).toEqual({ ia: null, admins: [] });
    expect(configDasRespostas({ OPENROUTER_API_KEY: 'k', OPENROUTER_MODEL: 'm/x' })).toEqual({ ia: null, admins: [] });
  });
});

describe('ferramentasDeAcao (comandos em linguagem natural pela IA)', () => {
  const nomes = ['adicionar_jogador', 'confirmar_jogador', 'remover_jogador', 'ver_lista', 'quem_falta_confirmar', 'ver_fila', 'ver_times', 'artilheiros', 'garcons', 'ranking', 'cadastrar_jogadores', 'link_de_anotar', 'pedir_sorteio'];
  const achar = (fs: ReturnType<typeof ferramentasDeAcao>, nome: string) => fs.find((f) => f.nome === nome)!;

  it('as treze ações, com schema estrito e nenhuma que confirme sorteio', () => {
    const fs = ferramentasDeAcao(msg('x'), ctx());
    expect(fs.map((f) => f.nome)).toEqual(nomes);
    for (const f of fs) {
      expect(f.parametros).toMatchObject({ type: 'object', additionalProperties: false });
      expect(f.nome).not.toMatch(/confirmar_sorteio|sim/);
    }
    for (const n of ['adicionar_jogador', 'confirmar_jogador', 'remover_jogador']) {
      expect(achar(fs, n).parametros).toEqual({ type: 'object', properties: { nome: expect.objectContaining({ type: 'string' }) }, required: ['nome'], additionalProperties: false });
      expect(achar(fs, n).altera).toBe(true);
    }
    expect(achar(fs, 'pedir_sorteio').sorteio).toBe(true);
    expect(fs.filter((f) => f.altera || f.sorteio).map((f) => f.nome)).toEqual(['adicionar_jogador', 'confirmar_jogador', 'remover_jogador', 'cadastrar_jogadores', 'pedir_sorteio']);
  });

  it('as descrições não mudam com quem pergunta (prefixo do cache estável)', () => {
    const a = ferramentasDeAcao(msg('x'), ctx()).map(({ nome, descricao, parametros }) => ({ nome, descricao, parametros }));
    const b = ferramentasDeAcao(msg('y', { remetenteNome: 'Jonas', remetenteTelefone: ADMIN }), ctx()).map(({ nome, descricao, parametros }) => ({ nome, descricao, parametros }));
    expect(b).toEqual(a);
  });

  it.each([
    ['adicionar_jogador', 'adicionar'],
    ['confirmar_jogador', 'confirmar'],
    ['remover_jogador', 'remover'],
  ] as const)('%s chama mexerNaLista com o nome e devolve o texto com "pedido por" de quem mandou', async (ferramenta, acao) => {
    const c = ctx();
    const m = msg('põe o pepe aí', { remetenteNome: 'Zeca' });
    expect(await achar(ferramentasDeAcao(m, c), ferramenta).executar({ nome: 'Pepe' })).toEqual(new TextoPronto('Pepe entrou na lista. (pedido por Zeca)', 'acao', undefined, ['Pepe']));
    expect(c.mexerNaLista).toHaveBeenCalledWith(acao, 'Pepe', m.quando);
  });

  it('ação que não muda a lista (recusa do site, não achou) ou nome comprido/inválido: erro da ferramenta com o texto, sem "pedido por"', async () => {
    const c = ctx({ mexerNaLista: vi.fn(async () => ({ texto: 'Zé não tá cadastrado', mudou: false })) });
    const fs = ferramentasDeAcao(msg('x'), c);
    await expect(achar(fs, 'adicionar_jogador').executar({ nome: 'Zé' })).rejects.toEqual(new ErroDeFerramenta('Zé não tá cadastrado'));
    await expect(achar(fs, 'adicionar_jogador').executar({ nome: 'x'.repeat(41) })).rejects.toEqual(new ErroDeFerramenta('Esse nome tá grande demais, manda mais curto'));
    await expect(achar(fs, 'adicionar_jogador').executar({ nome: 42 })).rejects.toBeInstanceOf(ErroDeFerramenta);
    await expect(achar(fs, 'adicionar_jogador').executar({ nome: '   ' })).rejects.toBeInstanceOf(ErroDeFerramenta);
    expect(c.mexerNaLista).toHaveBeenCalledTimes(1);
  });

  it('sem pushName: "pedido por alguém", nunca o telefone', async () => {
    const r = (await achar(ferramentasDeAcao(msg('x', { remetenteNome: null }), ctx()), 'remover_jogador').executar({ nome: 'Pepe' })) as TextoPronto;
    expect(r.texto).toBe('Pepe entrou na lista. (pedido por alguém)');
    expect(r.texto).not.toContain(QUALQUER);
  });

  it('consultas devolvem os mesmos textos dos comandos', async () => {
    const c = ctx();
    const fs = ferramentasDeAcao(msg('x'), c);
    // Todas vão como texto pronto: o robô manda inteiro (a IA dizia "aqui está o ranking" e não mandava).
    expect(await achar(fs, 'quem_falta_confirmar').executar({})).toEqual(new TextoPronto('Falta Bia confirmar', 'lista'));
    expect(await achar(fs, 'ver_fila').executar({})).toEqual(new TextoPronto('Na fila tá assim:\n1. Caio', 'lista'));
    const textoLista = (await achar(fs, 'ver_lista').executar({})) as TextoPronto;
    expect(textoLista.como).toBe('lista');
    expect(textoLista.texto).toContain(textoWhatsApp(lista, lista.data));
    // A lista já é a resposta inteira, numa mensagem só: a fala da IA ("a lista tá aí em cima, sem mudança") só a repetia.
    expect(textoLista).toMatchObject({ semFala: true, partes: [textoLista.texto] });
    for (const [ferramenta, tipo] of [['ver_times', 'times'], ['artilheiros', 'artilheiro'], ['garcons', 'garcom'], ['ranking', 'ranking']] as const) {
      expect(await achar(fs, ferramenta).executar({})).toEqual(new TextoPronto('Quem mais fez gol em novembro\n🥇 Pepe 5', 'lista'));
      expect(c.consultar).toHaveBeenLastCalledWith(tipo, expect.any(Date));
    }
  });

  it('pedir_sorteio: admin pelo telefone da mensagem; guarda a proposta como o comando, e o "sim" confirma', async () => {
    const quando = t('2026-11-11T15:00:00');
    const c = ctx({}, () => quando);
    const r = (await achar(ferramentasDeAcao(msg('sorteia aí', { remetenteTelefone: ADMIN, quando }), c), 'pedir_sorteio').executar({ quem_nao_confirmou: 'deixar_de_fora' })) as TextoPronto;
    expect(r).toMatchObject({ texto: textoProposta(), como: 'sorteio' });
    expect(c.propor).toHaveBeenCalledWith(quando, 4, false);
    expect(c.proposta.atual).toMatchObject({ quemPropos: ADMIN, texto: textoProposta() });
    const sim = await responder(msg('sim', { remetenteTelefone: ADMIN, quando: t('2026-11-11T15:02:00') }), c);
    expect(sim?.texto).toBe('Beleza, mandei pros outros e falta 1 confirmar\n\nQuando confirmarem eu te pergunto se mando no grupo');
  });

  it('pedir_sorteio: `times` opcional (3 ou 4) no schema estrito; 3 vai para o sorteio, ausente/estranho vira 4', async () => {
    const quando = t('2026-11-11T15:00:00');
    const c = ctx({}, () => quando);
    const f = achar(ferramentasDeAcao(msg('sorteia em 3 times', { remetenteTelefone: ADMIN, quando }), c), 'pedir_sorteio');
    expect(f.parametros).toEqual({
      type: 'object',
      properties: {
        times: expect.objectContaining({ type: 'integer', enum: [3, 4] }),
        quem_nao_confirmou: expect.objectContaining({ type: 'string', enum: ['incluir', 'deixar_de_fora'] }),
      },
      additionalProperties: false,
    });
    await f.executar({ times: 3, quem_nao_confirmou: 'deixar_de_fora' });
    expect(c.propor).toHaveBeenLastCalledWith(quando, 3, false);
    for (const args of [{}, { times: 4 }, { times: 7 }, { times: '3' }]) {
      await f.executar({ ...args, quem_nao_confirmou: 'deixar_de_fora' });
      expect(c.propor).toHaveBeenLastCalledWith(quando, 4, false);
    }
  });

  it('pedir_sorteio com gente na lista sem confirmar e sem escolha: não sorteia e devolve a pergunta para a IA fazer', async () => {
    const quando = t('2026-11-11T15:00:00');
    const c = ctx({}, () => quando);
    const f = achar(ferramentasDeAcao(msg('quero sortear', { remetenteTelefone: ADMIN, quando }), c), 'pedir_sorteio');
    for (const args of [{}, null, { quem_nao_confirmou: 'talvez' }]) {
      await expect(f.executar(args)).rejects.toEqual(new ErroDeFerramenta(perguntaPendentes(['Bia'])));
    }
    expect(perguntaPendentes(['Bia'])).toContain('Bia está na lista e ainda não confirmou');
    expect(perguntaPendentes(['Bia', 'Caio'])).toContain('Bia e Caio estão na lista e ainda não confirmaram');
    // "Dudu, Bia e Caio tão sem confirmar" (Dudu é quem pediu) virava três pendentes.
    expect(perguntaPendentes(['Bia', 'Caio'])).toContain('não comece pelo nome do organizador');
    expect(c.propor).not.toHaveBeenCalled();
    expect(c.proposta.atual).toBeNull();
  });

  it('pedir_sorteio "incluir": sorteia com quem não confirmou; sem ninguém pendente, sorteia direto', async () => {
    const quando = t('2026-11-11T15:00:00');
    const c = ctx({}, () => quando);
    await achar(ferramentasDeAcao(msg('sorteia com a Bia', { remetenteTelefone: ADMIN, quando }), c), 'pedir_sorteio').executar({ quem_nao_confirmou: 'incluir' });
    expect(c.propor).toHaveBeenLastCalledWith(quando, 4, true);
    const todos = { ...lista, principal: lista.principal.map((i) => ({ ...i, confirmado: true })) };
    const c2 = ctx({ lerLista: vi.fn(async () => todos) }, () => quando);
    await achar(ferramentasDeAcao(msg('sorteia', { remetenteTelefone: ADMIN, quando }), c2), 'pedir_sorteio').executar({});
    expect(c2.propor).toHaveBeenLastCalledWith(quando, 4, false);
  });

  it('mandar_lista_no_grupo: manda a lista de sempre no grupo, vira a última do grupo e responde aqui', async () => {
    const c = ctx({ listaMandadaNoGrupo: vi.fn() });
    const f = achar(ferramentasDoOrganizador(msg('encaminha a lista no grupo', { remetenteTelefone: ADMIN, privado: true }), c), 'mandar_lista_no_grupo');
    expect(await f.executar({})).toEqual(new TextoPronto(TEXTO_LISTA_MANDADA, 'acao'));
    expect(c.anunciarNoGrupo).toHaveBeenCalledTimes(1);
    expect(vi.mocked(c.anunciarNoGrupo).mock.calls[0][0]).toContain(textoWhatsApp(lista, lista.data));
    expect(c.listaMandadaNoGrupo).toHaveBeenCalledWith(expect.objectContaining({ foto: expect.any(Object) }));
  });

  it('mandar_lista_no_grupo: com a lista segurada ou falando de mensalidade, pergunta qual lista em vez de mandar', async () => {
    const conversa = (liberada: boolean) => ({ gestor: () => null, conversa: { listaLiberada: vi.fn(async () => liberada) } }) as unknown as NonNullable<ContextoDaResposta['mensalistas']>;
    const manda = (texto: string, liberada: boolean) => {
      const c = ctx({ mensalistas: conversa(liberada) });
      return { c, f: achar(ferramentasDoOrganizador(msg(texto, { remetenteTelefone: ADMIN, privado: true }), c), 'mandar_lista_no_grupo').executar({}) };
    };
    for (const [texto, liberada] of [['manda a lista atual no grupo', false], ['manda a lista no grupo e pede pra irem pagando', true]] as const) {
      const { c, f } = manda(texto, liberada);
      await expect(f).rejects.toThrow(/qual lista/);
      expect(c.anunciarNoGrupo).not.toHaveBeenCalled();
    }
    for (const [texto, liberada] of [['manda a lista de presença no grupo', false], ['manda a lista no grupo', true]] as const) {
      const { c, f } = manda(texto, liberada);
      await f;
      expect(c.anunciarNoGrupo).toHaveBeenCalledTimes(1);
    }
  });

  it('mandar_aviso_no_grupo não fala de mensalidade: isso tem ferramenta própria', async () => {
    const c = ctx();
    const f = achar(ferramentasDoOrganizador(msg('avisa lá', { remetenteTelefone: ADMIN, privado: true }), c), 'mandar_aviso_no_grupo');
    await expect(f.executar({ texto: 'A mensalidade de R$ 44 já tá aberta, bora pagar' })).rejects.toThrow(/mensalistas_divulgar/);
    expect(c.anunciarNoGrupo).not.toHaveBeenCalled();
  });

  it('mandar_lista_no_grupo que não sai (23h–8h, queda): erro para a IA, nada gravado', async () => {
    const c = ctx({ anunciarNoGrupo: vi.fn(async () => { throw new Error('passou das 23:00'); }), listaMandadaNoGrupo: vi.fn() });
    const f = achar(ferramentasDoOrganizador(msg('manda a lista lá', { remetenteTelefone: ADMIN, privado: true }), c), 'mandar_lista_no_grupo');
    await expect(f.executar({})).rejects.toBeInstanceOf(ErroDeFerramenta);
    expect(c.listaMandadaNoGrupo).not.toHaveBeenCalled();
  });

  it('pedir_sorteio: descartar a proposta (chegou depois do prazo) limpa só ela', async () => {
    const quando = t('2026-11-11T15:00:00');
    const c = ctx({}, () => quando);
    const r = (await achar(ferramentasDeAcao(msg('sorteia', { remetenteTelefone: ADMIN, quando }), c), 'pedir_sorteio').executar({ quem_nao_confirmou: 'deixar_de_fora' })) as TextoPronto;
    expect(c.proposta.atual).not.toBeNull();
    r.descartar?.();
    expect(c.proposta.atual).toBeNull();
  });

  it('pedir_sorteio que dá erro do sorteio (hoje não tem pelada): erro da ferramenta, nada guardado', async () => {
    const c = ctx({ propor: vi.fn(async () => ({ erro: '📅 Hoje não tem pelada para sortear.' })) });
    await expect(achar(ferramentasDeAcao(msg('sorteia', { remetenteTelefone: ADMIN }), c), 'pedir_sorteio').executar({ quem_nao_confirmou: 'deixar_de_fora' })).rejects.toEqual(new ErroDeFerramenta('📅 Hoje não tem pelada para sortear.'));
    expect(c.proposta.atual).toBeNull();
  });

  it('pedir_sorteio de quem não é admin (ou sem telefone): recusa, mesmo que a IA chame a ferramenta', async () => {
    for (const remetenteTelefone of [QUALQUER, null]) {
      const c = ctx();
      await expect(achar(ferramentasDeAcao(msg('sorteia', { remetenteTelefone }), c), 'pedir_sorteio').executar({ telefone: ADMIN })).rejects.toEqual(new ErroDeFerramenta(TEXTO_SO_ADMIN));
      expect(c.propor).not.toHaveBeenCalled();
      expect(c.proposta.atual).toBeNull();
    }
  });
});

describe('podeGravarLista (resposta com a lista não engole as mensagens fixas)', () => {
  const foto = fotografar(lista);
  const antes = fotografar({ ...lista, fila: [] });
  const envio = (iso: string, f = antes): Envio => ({ quando: t(iso).toISOString(), rodada: t(iso.slice(0, 14) + (Number(iso.slice(14, 16)) >= 30 ? '30' : '00') + ':00').toISOString(), tipo: 'rodada', foto: f });
  const estado = (over: Partial<EstadoDoRobo> = {}): EstadoDoRobo => ({ ultimo: envio('2026-11-11T11:30:00'), aberturaEnviada: '2026-11-11', grupoId: GRUPO, ...over });

  it('quarta 12:00:05 com mensalista pendente: não grava (o lembrete ainda vai sair)', () => {
    expect(podeGravarLista(t('2026-11-11T12:00:05'), foto, estado())).toBe(false);
  });

  it('quarta 14:00:05: não grava (o aviso do prazo ainda vai sair)', () => {
    expect(podeGravarLista(t('2026-11-11T14:00:05'), foto, estado({ ultimo: envio('2026-11-11T13:30:00') }))).toBe(false);
  });

  it('segunda 14:00:05 sem abertura enviada: não grava (o "lista abriu" ainda vai sair)', () => {
    expect(podeGravarLista(t('2026-11-09T14:00:05'), foto, estado({ ultimo: null, aberturaEnviada: null }))).toBe(false);
  });

  it('rodada comum ou rodada já enviada: grava', () => {
    expect(podeGravarLista(t('2026-11-10T15:30:05'), foto, estado({ ultimo: envio('2026-11-10T15:00:00') }))).toBe(true);
    expect(podeGravarLista(t('2026-11-10T15:40:00'), foto, estado({ ultimo: envio('2026-11-10T15:30:10', foto) }))).toBe(true);
  });
});

describe('responder: mexer na lista pelo nome', () => {
  it.each([
    ['adicionar Pepe', 'adicionar', 'Pepe'],
    ['adicionar lista pepe', 'adicionar', 'pepe'],
    ['confirmar Ana Paula', 'confirmar', 'Ana Paula'],
    ['remover Caio', 'remover', 'Caio'],
  ])('"%s" chama a ação do site e termina com quem pediu', async (texto, acao, nome) => {
    const c = ctx();
    const r = await responder(msg(texto), c);
    expect(c.mexerNaLista).toHaveBeenCalledWith(acao, nome, t('2026-11-10T15:40:00'));
    // Depois de entrar ou confirmar, a lista atual vai junto; depois de remover, não.
    const esperado = acao === 'remover' ? 'Pepe entrou na lista. (pedido por Zeca)' : `Pepe entrou na lista. (pedido por Zeca)\n\n${LISTA}`;
    // A lista que foi junto vira a última lista do grupo (a rodada da meia hora não repete).
    expect(r).toMatchObject({ texto: esperado, ehListaCompleta: acao !== 'remover' });
    expect(r?.gravar?.tipo).toBe(acao === 'remover' ? undefined : 'rodada');
    expect(c.enviar).toHaveBeenCalledWith(esperado);
  });

  it('sem nome no WhatsApp: "pedido por alguém"; nunca o telefone', async () => {
    const c = ctx();
    const r = await responder(msg('remover Caio', { remetenteNome: null }), c);
    expect(r?.texto).toBe('Pepe entrou na lista. (pedido por alguém)');
    expect(r?.texto).not.toContain(QUALQUER);
    const vazio = await responder(msg('remover Caio', { remetenteNome: '   ' }), ctx());
    expect(vazio?.texto).toBe('Pepe entrou na lista. (pedido por alguém)');
  });

  it('nome comprido demais: "Esse nome tá grande demais, manda mais curto", sem chamar o site', async () => {
    const c = ctx();
    expect((await responder(msg(`adicionar ${'x'.repeat(100)}`), c))?.texto).toBe('Esse nome tá grande demais, manda mais curto');
    expect(c.mexerNaLista).not.toHaveBeenCalled();
  });

  it('recusa ou nome não achado (nada mudou): responde sem "pedido por"', async () => {
    const c = ctx({ mexerNaLista: vi.fn(async () => ({ texto: 'A lista está fechada.', mudou: false })) });
    expect((await responder(msg('adicionar Pepe'), c))?.texto).toBe('A lista está fechada.');
  });

  it('qualquer pessoa pode (não precisa ser admin nem ter telefone)', async () => {
    const c = ctx();
    expect((await responder(msg('confirmar Bia', { remetenteTelefone: null }), c))?.texto).toContain('pedido por Zeca');
    expect(c.mexerNaLista).toHaveBeenCalled();
  });

  it('limite de 10 por minuto e silêncio valem igual', async () => {
    const c = ctx();
    for (let i = 0; i < LIMITE_RESPOSTAS; i++) await responder(msg('ajuda'), c);
    expect(await responder(msg('adicionar Pepe'), c)).toBeNull();
    const s = ctx();
    expect(await responder(msg('adicionar Pepe', { quando: t('2026-11-10T23:30:00') }), s)).toBeNull();
    expect(c.mexerNaLista).not.toHaveBeenCalled();
    expect(s.mexerNaLista).not.toHaveBeenCalled();
  });
});

describe('responder: consultas', () => {
  it.each([
    ['artilheiro', 'artilheiro'],
    ['garçom', 'garcom'],
    ['garcom', 'garcom'],
    ['ranking', 'ranking'],
    ['times', 'times'],
  ])('"%s" → consulta %s', async (texto, tipo) => {
    const c = ctx();
    const r = await responder(msg(texto), c);
    expect(c.consultar).toHaveBeenCalledWith(tipo, t('2026-11-10T15:40:00'));
    expect(r?.texto).toBe('Quem mais fez gol em novembro\n🥇 Pepe 5');
    expect(c.perguntar).not.toHaveBeenCalled();
  });
});

describe('responder: comando desconhecido', () => {
  it('sem IA: responde a lista de comandos', async () => {
    const c = ctx({ ia: null });
    expect((await responder(msg('bom dia robô'), c))?.texto).toBe(TEXTO_AJUDA_COMPLETA);
    expect(c.perguntar).not.toHaveBeenCalled();
  });

  it('ajuda com IA lembra das perguntas livres; sem IA, não', async () => {
    expect((await responder(msg('ajuda'), ctx({ ia: null })))?.texto).toBe(TEXTO_AJUDA_COMPLETA);
    const comIa = (await responder(msg('ajuda'), ctx()))?.texto ?? '';
    expect(comIa).toBe(TEXTO_AJUDA);
  });
});

describe('responder: marcação ignorada (log) e aviso do limite', () => {
  const AVISO = 'Muita gente me chamando, manda de novo daqui a pouco';
  function relogio(inicio: string) {
    let ms = t(inicio).getTime();
    return { agora: () => new Date(ms), andar: (s: number) => (ms += s * 1000) };
  }
  async function encher(c: ReturnType<typeof ctx>, quando: Date) {
    for (let i = 0; i < LIMITE_RESPOSTAS; i++) await responder(msg('ajuda', { quando }), c);
  }
  const linhas = (c: ReturnType<typeof ctx>) => vi.mocked(c.log).mock.calls.map((l) => l[0]);

  it('passou do limite: avisa uma vez e registra no log com o nome, sem telefone', async () => {
    const r = relogio('2026-11-10T15:40:00');
    const c = ctx({}, r.agora);
    await encher(c, r.agora());
    r.andar(12);
    expect(await responder(msg('lista', { quando: r.agora() }), c)).toBeNull();
    expect(c.enviar).toHaveBeenLastCalledWith(AVISO);
    expect(c.lerLista).not.toHaveBeenCalled();
    expect(linhas(c).some((l) => l.startsWith('marcação ignorada (limite de 10 por minuto)') && l.includes('Zeca'))).toBe(true);
    expect(linhas(c).join('\n')).not.toContain(QUALQUER);
  });

  it('no máximo um aviso por 60 s; os outros só vão para o log', async () => {
    const r = relogio('2026-11-10T15:40:00');
    const c = ctx({}, r.agora);
    await encher(c, r.agora());
    r.andar(10);
    await responder(msg('lista', { quando: r.agora() }), c);
    r.andar(10);
    await responder(msg('lista', { quando: r.agora() }), c);
    expect(vi.mocked(c.enviar).mock.calls.filter((x) => x[0] === AVISO)).toHaveLength(1);
    expect(linhas(c).filter((l) => l.startsWith('marcação ignorada (limite de 10 por minuto)'))).toHaveLength(2);
  });

  it('o aviso não conta nas 10: 60 s depois das respostas volta a responder', async () => {
    const r = relogio('2026-11-10T15:40:00');
    const c = ctx({}, r.agora);
    await encher(c, r.agora());
    r.andar(50);
    await responder(msg('fila', { quando: r.agora() }), c); // aviso aos 50 s
    r.andar(10);
    expect((await responder(msg('fila', { quando: r.agora() }), c))?.texto).toBe('Na fila tá assim:\n1. Caio');
  });

  it('aviso que não sai: registra no log e não conta como aviso', async () => {
    const r = relogio('2026-11-10T15:40:00');
    let falhar = false;
    const c = ctx({ enviar: vi.fn(async () => (falhar ? Promise.reject(new Error('sem rede')) : undefined)) }, r.agora);
    await encher(c, r.agora());
    falhar = true;
    r.andar(5);
    await responder(msg('lista', { quando: r.agora() }), c);
    falhar = false;
    r.andar(5);
    await responder(msg('lista', { quando: r.agora() }), c);
    expect(c.enviar).toHaveBeenLastCalledWith(AVISO);
    expect(linhas(c).some((l) => l.includes('sem rede'))).toBe(true);
  });

  it('silêncio, outro grupo e citação sem comando: registra o motivo no log', async () => {
    const c = ctx();
    await responder(msg('lista', { quando: t('2026-11-10T23:30:00') }), c);
    await responder(msg('lista', { grupoId: 'outro@g.us' }), c);
    await responder(msg('legal', { mencionaORobo: false, respondeAoRobo: true }), c);
    expect(linhas(c).some((l) => l.startsWith('marcação ignorada (silêncio 23–08)'))).toBe(true);
    expect(linhas(c).some((l) => l.startsWith('marcação ignorada (outro grupo)'))).toBe(true);
    expect(linhas(c).some((l) => l.startsWith('marcação ignorada (resposta ao robô que não pede resposta)'))).toBe(true);
    expect(c.enviar).not.toHaveBeenCalled();
  });

  it.each(['pode me confirmar', 'Me confirma pra quarta', 'me bota na lista aí', 'me tira da pelada por favor', 'confirma eu', 'me confirme kkkk'])(
    'resposta ao robô pedindo a própria presença ("%s") vale sem marcar (30/11)',
    async (texto) => {
      const c = ctx();
      await responder(msg(texto, { mencionaORobo: false, respondeAoRobo: true }), c);
      expect(c.perguntar).toHaveBeenCalledTimes(1);
      expect(c.enviar).toHaveBeenCalled();
    },
  );

  it.each(['legal', 'kkkk', 'me tira do sério esse robô', 'eu não pedi pra me tirar', 'não me confirma'])('resposta ao robô que é só conversa ("%s") segue ignorada', async (texto) => {
    const c = ctx();
    expect(await responder(msg(texto, { mencionaORobo: false, respondeAoRobo: true }), c)).toBeNull();
    expect(c.perguntar).not.toHaveBeenCalled();
    expect(c.enviar).not.toHaveBeenCalled();
  });

  const citando = (texto: string, citou?: string, over: Partial<MensagemRecebida> = {}) => msg(texto, { mencionaORobo: false, respondeAoRobo: true, ...(citou ? { citou } : {}), ...over });

  it('cita uma fala do robô e comenta: responde, e a IA sabe o que foi citado', async () => {
    const c = ctx();
    await responder(citando('tu errou feio essa', 'Messi é melhor que o Jonas'), c);
    expect(c.perguntar).toHaveBeenCalledWith('tu errou feio essa', expect.objectContaining({ citou: 'Messi é melhor que o Jonas' }));
    expect(c.enviar).toHaveBeenCalledTimes(1);
  });

  it('"sim" a "vcs vão quarta?" é a presença, mesmo com times esperando voto', async () => {
    const c = ctx({ proposta: { atual: proposta({ criadaEm: t('2026-11-10T15:30:00') }) } });
    await responder(citando('sim', 'Bia e Davi, vcs vão quarta?\n\nPelada 11/11\n1. Ana', { remetenteTelefone: ADMIN }), c);
    expect(c.perguntar).toHaveBeenCalledTimes(1);
    expect(c.proposta.atual!.votos).toEqual([]);
  });

  it.each(['Isso', 'sim', 'pode'])('"%s" citando uma pergunta do robô ("Tirar o Beto de novo?"): vai para a IA com a pergunta', async (texto) => {
    const c = ctx();
    await responder(citando(texto, 'Tirar o Beto de novo, Dudu?'), c);
    expect(c.perguntar).toHaveBeenCalledWith(texto, expect.objectContaining({ citou: 'Tirar o Beto de novo, Dudu?' }));
    expect(c.enviar).toHaveBeenCalledTimes(1);
  });

  it('acabaram as perguntas do dia: quem só citou não recebe aviso', async () => {
    const c = ctx();
    for (let i = 0; i < LIMITE_PERGUNTAS; i++) c.freio.registrarPergunta();
    expect(await responder(citando('tu errou feio essa', 'Messi é melhor'), c)).toBeNull();
    expect(c.enviar).not.toHaveBeenCalled();
  });

  it('a própria presença pedida sem marcar nem responder ao robô: não é com ele', async () => {
    const c = ctx();
    expect(await responder(msg('me confirma', { mencionaORobo: false }), c)).toBeNull();
    expect(c.enviar).not.toHaveBeenCalled();
  });

  it('mensagem comum do grupo (sem marcar nem citar o robô): nem log', async () => {
    const c = ctx();
    await responder(msg('bora jogar', { mencionaORobo: false }), c);
    expect(c.log).not.toHaveBeenCalled();
  });
});

describe('responder: brincadeira com o calvinho (quem pede é o Jonas)', () => {
  const JONAS = '5581990000007'; // fictício
  const PREFIXOS: Record<string, string[]> = {
    lista: PREFIXOS_CALVINHO.lista!,
    'falta confirmar': PREFIXOS_CALVINHO.falta!,
    fila: PREFIXOS_CALVINHO.fila!,
    times: PREFIXOS_CALVINHO.times!,
    artilheiro: PREFIXOS_CALVINHO.artilheiro!,
    garçom: PREFIXOS_CALVINHO.garcom!,
    ranking: PREFIXOS_CALVINHO.ranking!,
    ajuda: PREFIXOS_CALVINHO.ajuda!,
  };
  const doJonas = (texto: string, over: Partial<MensagemRecebida> = {}) => msg(texto, { remetenteTelefone: JONAS, remetenteNome: 'Jonas', ...over });
  const consultaTimes = async () => 'Os times de hoje\n\n⚪ Branco\n- Ana';

  it.each(Object.keys(PREFIXOS))('%s: uma das variantes, uma linha antes do texto normal', async (comando) => {
    for (const rng of [() => 0, () => 0.999]) {
      const normal = ctx({ ia: null, ...(comando === 'times' ? { consultar: consultaTimes } : {}) });
      const esperado = (await responder(msg(comando), normal))!.texto;
      const c = ctx({ ia: null, calvinho: [JONAS], rng, ...(comando === 'times' ? { consultar: consultaTimes } : {}) });
      const r = (await responder(doJonas(comando), c))!;
      const [primeira, ...resto] = r.texto.split('\n');
      expect(PREFIXOS[comando]).toContain(primeira);
      expect(resto.join('\n')).toBe(esperado);
    }
  });

  it('quem não é o Jonas não ganha linha nenhuma', async () => {
    const c = ctx({ ia: null, calvinho: [JONAS], rng: () => 0 });
    const r = (await responder(msg('fila', { remetenteNome: 'Jonas' }), c))!;
    expect(r.texto).toBe(`Na fila tá assim:\n1. Caio`);
    expect(r.texto).not.toContain('calvinho');
  });

  it('sem número configurado ou sem telefone: vale o primeiro nome do WhatsApp', async () => {
    const semConfig = ctx({ ia: null, rng: () => 0 });
    expect((await responder(msg('fila', { remetenteNome: 'Jonas Silva' }), semConfig))!.texto.startsWith(PREFIXOS.fila[0])).toBe(true);
    const lid = ctx({ ia: null, calvinho: [JONAS], rng: () => 0 });
    expect((await responder(msg('fila', { remetenteTelefone: null, remetenteNome: 'jonas' }), lid))!.texto.startsWith(PREFIXOS.fila[0])).toBe(true);
    expect((await responder(msg('fila', { remetenteTelefone: null, remetenteNome: 'Maria Jonas' }), lid))!.texto).not.toContain('calvinho');
  });

  it('sortear: linha só com proposta; erro continua sério', async () => {
    const c = ctx({ calvinho: [JONAS], admins: [JONAS], rng: () => 0 });
    expect((await responder(doJonas('sortear'), c))!.texto).toBe(`Sorteando com a sorte do calvinho:\n${textoProposta('Jonas')}`);
    const erro = ctx({ calvinho: [JONAS], admins: [JONAS], propor: vi.fn(async () => ({ erro: 'Tem pouca gente confirmada pra sortear' })) });
    expect((await responder(doJonas('sortear'), erro))!.texto).toBe('Tem pouca gente confirmada pra sortear');
    const naoAdmin = ctx({ calvinho: [JONAS] });
    expect((await responder(doJonas('sortear'), naoAdmin))!.texto).toBe(TEXTO_SO_ADMIN);
  });

  it('sim que fecha no privado: texto salvo do calvinho; erro continua sério', async () => {
    const quando = t('2026-11-10T15:40:00');
    const noPrivado = { privado: true, grupoId: `${JONAS}@s.whatsapp.net`, mencionaORobo: false };
    const c = ctx({ calvinho: [JONAS], admins: [JONAS, ADMIN], proposta: { atual: proposta({ criadaEm: quando, votos: [ADMIN] }) } });
    expect(SALVOS_CALVINHO).toContain((await responder(doJonas('sim', noPrivado), c))!.texto.split('\n')[0]);
    const erro = ctx({ calvinho: [JONAS], admins: [JONAS, ADMIN], proposta: { atual: proposta({ criadaEm: quando, votos: [ADMIN] }) }, salvar: vi.fn(async () => ({ erro: '⚠️ Deu ruim.' })) });
    expect((await responder(doJonas('sim', noPrivado), erro))!.texto).toBe('⚠️ Deu ruim.\n\nOs times não foram salvos');
  });

  it('texto desconhecido sem IA: "não entendi" + ajuda; com IA, só a resposta da IA', async () => {
    const semIa = ctx({ ia: null, calvinho: [JONAS] });
    expect((await responder(doJonas('bora jogar'), semIa))!.texto).toBe(`Não entendi, calvinho. Os comandos são esses:\n${TEXTO_AJUDA_COMPLETA}`);
    const comIa = ctx({ calvinho: [JONAS] });
    expect((await responder(doJonas('o João está na lista?'), comIa))!.texto).toBe('O João está na lista.');
  });

  it('adicionar/confirmar/remover em outra pessoa: linha do calvinho antes; nele mesmo, a brincadeira já vem do texto', async () => {
    const outro = ctx({ calvinho: [JONAS], rng: () => 0, mexerNaLista: vi.fn(async () => ({ texto: 'Fechou, Pepe tá confirmado', mudou: true })) });
    expect((await responder(doJonas('confirmar Pepe'), outro))!.texto).toBe(`${PREFIXOS_CALVINHO.confirmar![0]}\nFechou, Pepe tá confirmado (pedido por Jonas)\n\n${LISTA}`);
    const saiu = ctx({ calvinho: [JONAS], rng: () => 0, mexerNaLista: vi.fn(async () => ({ texto: 'Tirei Pepe da lista', mudou: true })) });
    expect((await responder(doJonas('remover Pepe'), saiu))!.texto).toBe(`${PREFIXOS_CALVINHO.remover![0]}\nTirei Pepe da lista (pedido por Jonas)`);
    const ele = ctx({ calvinho: [JONAS], rng: () => 0, mexerNaLista: vi.fn(async () => ({ texto: 'Fechou, Calvinho tá confirmado Os refletores agradecem a ajuda 💡', mudou: true })) });
    expect((await responder(doJonas('confirmar Jonas'), ele))!.texto.startsWith('Fechou, Calvinho tá confirmado')).toBe(true);
    const nada = ctx({ calvinho: [JONAS], rng: () => 0, mexerNaLista: vi.fn(async () => ({ texto: 'Zé não tá na lista não', mudou: false })) });
    expect((await responder(doJonas('confirmar Zé'), nada))!.texto).toBe('Zé não tá na lista não');
  });

  it('cadastrar e salvar o sorteio também brincam', async () => {
    const c = ctx({ calvinho: [JONAS], admins: [JONAS], rng: () => 0 });
    expect((await responder(doJonas('cadastrar Caio - 2,5'), c))!.texto).toBe(`${PREFIXOS_CALVINHO.cadastrar![0]}\nCadastrei Caio com 2,5 (pedido por Jonas)`);
  });

  it('erro de consulta ou "sem times" fica sério', async () => {
    const c = ctx({ ia: null, calvinho: [JONAS], consultar: vi.fn(async () => 'Ainda não sorteamos os times') });
    expect((await responder(doJonas('times'), c))!.texto).toBe('Ainda não sorteamos os times');
  });

  it('calvinhoDoEnv lê números separados por vírgula; ausente = vazio', () => {
    expect(calvinhoDoEnv({ ROBO_CALVINHO: ' 5581990000007 ,' })).toEqual(['5581990000007']);
    expect(calvinhoDoEnv({})).toEqual([]);
  });

  it('nenhuma variante do Jonas usa a palavra "careca"', () => {
    const todas = [...Object.values(PREFIXOS_CALVINHO).flat(), PREFIXO_NAO_ENTENDI, ...SALVOS_CALVINHO, ...Object.values(CALVINHO).flat()];
    expect(todas.length).toBeGreaterThan(25);
    for (const v of todas) expect(v!.toLowerCase()).not.toContain('careca');
  });
});

describe('responder: vários nomes numa mensagem', () => {
  it('cada nome pelo caminho de um só, "(pedido por X)" em cada mudança, tudo numa mensagem', async () => {
    const c = ctx({
      mexerNaLista: vi.fn(async (_a: AcaoNaLista, nome: string) => (nome === 'Zé' ? { texto: 'Zé não tá na lista não', mudou: false } : { texto: `Fechou, ${nome} tá confirmado`, mudou: true })),
    });
    const r = await responder(msg('confirmar Ana, Zé e Beto'), c);
    const esperado = `Fechou, Ana tá confirmado (pedido por Zeca)\nZé não tá na lista não\nFechou, Beto tá confirmado (pedido por Zeca)\n\n${LISTA}`;
    expect(r?.texto).toBe(esperado);
    expect(c.mexerNaLista).toHaveBeenCalledTimes(3);
    expect(c.enviar).toHaveBeenCalledTimes(1);
    expect(c.enviar).toHaveBeenCalledWith(esperado);
  });
  it('mais de 3 nomes: só os 3 primeiros e o aviso', async () => {
    const c = ctx();
    const r = await responder(msg('adicionar A1, B2, C3 e D4'), c);
    expect(c.mexerNaLista).toHaveBeenCalledTimes(3);
    expect(r?.texto?.split('\n\n')[0].split('\n')).toHaveLength(4);
    expect(r?.texto).toContain('\nFaço até 3 por vez, manda o resto em outra\n\n');
  });
  it('nome comprido no meio: só aquela linha recusa', async () => {
    const c = ctx();
    const r = await responder(msg(`adicionar Ana, ${'x'.repeat(41)}`), c);
    expect(c.mexerNaLista).toHaveBeenCalledTimes(1);
    expect(r?.texto).toBe(`Pepe entrou na lista. (pedido por Zeca)\nEsse nome tá grande demais, manda mais curto\n\n${LISTA}`);
  });
});

describe('responder: nome repetido na mesma mensagem', () => {
  it('"Ana, Ana": o segundo já está na lista', async () => {
    let n = 0;
    const c = ctx({ mexerNaLista: vi.fn(async () => (n++ === 0 ? { texto: 'Botei Ana na lista', mudou: true } : { texto: 'Ana já tá na lista', mudou: false })) });
    const r = await responder(msg('adicionar Ana, Ana'), c);
    expect(r?.texto).toBe(`Botei Ana na lista (pedido por Zeca)\nAna já tá na lista\n\n${LISTA}`);
  });
});

describe('cadastrar', () => {
  it('organizador: cadastra e mostra quem pediu', async () => {
    const c = ctx();
    const m = msg('cadastrar Caio - 2,5', { remetenteTelefone: ADMIN, remetenteNome: 'Marco' });
    const r = await responder(m, c);
    expect(c.cadastrar).toHaveBeenCalledWith([{ nome: 'Caio', nota: 2.5 }], m.quando);
    expect(r?.texto).toBe('Cadastrei Caio com 2,5 (pedido por Marco)');
  });

  it('quem não é organizador, ou sem telefone (LID), não cadastra', async () => {
    for (const tel of [QUALQUER, null]) {
      const c = ctx();
      const r = await responder(msg('cadastrar Caio - 2,5', { remetenteTelefone: tel }), c);
      expect(r?.texto).toBe(TEXTO_SO_ADMIN_CADASTRO);
      expect(c.cadastrar).not.toHaveBeenCalled();
    }
  });

  it('nada cadastrado: sem "pedido por"; mais de 10: avisa', async () => {
    const c = ctx({ cadastrar: vi.fn(async () => ({ texto: 'Caio já tava cadastrado', mudou: false })) });
    const muitos = Array.from({ length: 11 }, (_, i) => `J${'a'.repeat(i + 1)} 3`).join(', ');
    const r = await responder(msg(`cadastrar ${muitos}`, { remetenteTelefone: ADMIN }), c);
    expect(r?.texto).toBe(`Caio já tava cadastrado\n${TEXTO_MAX_CADASTROS}`);
  });

  it('pela IA: cadastrar_jogadores usa o mesmo caminho e confere o organizador', async () => {
    const adminCtx = ctx();
    const doAdmin = ferramentasDeAcao(msg('x', { remetenteTelefone: ADMIN, remetenteNome: 'Marco' }), adminCtx).find((f) => f.nome === 'cadastrar_jogadores')!;
    expect(doAdmin.altera).toBe(true);
    const pronto = await doAdmin.executar({ pessoas: 'Caio - 2.5, Pedro - 2.5' });
    expect(adminCtx.cadastrar).toHaveBeenCalledWith(
      [
        { nome: 'Caio', nota: 2.5 },
        { nome: 'Pedro', nota: 2.5 },
      ],
      expect.any(Date),
    );
    expect(pronto).toBeInstanceOf(TextoPronto);
    expect((pronto as TextoPronto).texto).toBe('Cadastrei Caio com 2,5 (pedido por Marco)');

    const outroCtx = ctx();
    const deOutro = ferramentasDeAcao(msg('x'), outroCtx).find((f) => f.nome === 'cadastrar_jogadores')!;
    await expect(deOutro.executar({ pessoas: 'Caio - 2.5' })).rejects.toThrow(TEXTO_SO_ADMIN_CADASTRO);
    expect(outroCtx.cadastrar).not.toHaveBeenCalled();
    await expect(doAdmin.executar({ pessoas: '' })).rejects.toBeInstanceOf(ErroDeFerramenta);
  });
});

describe('cadastrar sem nota', () => {
  it('ninguém com nota: não cadastra e pede a nota', async () => {
    const c = ctx();
    const r = await responder(msg('cadastrar Pedro, João', { remetenteTelefone: ADMIN }), c);
    expect(c.cadastrar).not.toHaveBeenCalled();
    expect(r?.texto).toBe('Faltou a nota de Pedro e João, manda de novo assim: *cadastrar Pedro - 2,5, João - 3*');
  });

  it('parte com nota: cadastra essa parte e pede a nota do resto', async () => {
    const c = ctx();
    const r = await responder(msg('cadastrar Caio - 2,5, Pedro', { remetenteTelefone: ADMIN, remetenteNome: 'Marco' }), c);
    expect(c.cadastrar).toHaveBeenCalledWith([{ nome: 'Caio', nota: 2.5 }], expect.any(Date));
    expect(r?.texto).toBe('Cadastrei Caio com 2,5 (pedido por Marco)\nFaltou a nota de Pedro, manda de novo assim: *cadastrar Pedro - 2,5*');
  });

  it('pela IA, sem nota: erro para o modelo pedir a nota', async () => {
    const c = ctx();
    const f = ferramentasDeAcao(msg('x', { remetenteTelefone: ADMIN }), c).find((x) => x.nome === 'cadastrar_jogadores')!;
    await expect(f.executar({ pessoas: 'Pedro' })).rejects.toThrow('Faltou a nota de Pedro');
    expect(c.cadastrar).not.toHaveBeenCalled();
  });
});

describe('lista depois de entrar ou confirmar pela IA', () => {
  it('a ferramenta marca; a resposta da IA ganha a lista atual', async () => {
    const c = ctx({
      perguntar: vi.fn(async (_t: string, op: { acoes: ReturnType<typeof ferramentasDeAcao> }) => {
        const r = await op.acoes.find((f) => f.nome === 'confirmar_jogador')!.executar({ nome: 'Ana' });
        return `Beleza!\n${(r as TextoPronto).texto}`;
      }),
    });
    const r = await responder(msg('eu vou'), c);
    expect(r?.texto).toBe(`Beleza!\nPepe entrou na lista. (pedido por Zeca)\n\n${LISTA}`);
  });

  it('sem mudança, ou só remoção: sem lista extra; lista já na resposta: não repete', async () => {
    const remover = ctx({
      perguntar: vi.fn(async (_t: string, op: { acoes: ReturnType<typeof ferramentasDeAcao> }) => {
        await op.acoes.find((f) => f.nome === 'remover_jogador')!.executar({ nome: 'Ana' });
        return 'Feito.';
      }),
    });
    expect((await responder(msg('me tira'), remover))?.texto).toBe('Feito.');
    const comLista = ctx({
      perguntar: vi.fn(async (_t: string, op: { acoes: ReturnType<typeof ferramentasDeAcao> }) => {
        await op.acoes.find((f) => f.nome === 'adicionar_jogador')!.executar({ nome: 'Ana' });
        return `Feito.\n\n${LISTA}`;
      }),
    });
    expect((await responder(msg('bota a Ana'), comLista))?.texto).toBe(`Feito.\n\n${LISTA}`);
  });
});

describe('apelidos (ROBO_APELIDOS)', () => {
  it('lê "telefone=Nome" separados por vírgula, ignorando pares quebrados', () => {
    expect(apelidosDoEnv({ ROBO_APELIDOS: ' 5581990000001 = Marquinho , quebrado, =Zé' })).toEqual([{ telefone: '5581990000001', nome: 'Marquinho' }]);
    expect(apelidosDoEnv({})).toEqual([]);
  });

  it('"confirmar eu" usa o jogador do apelido; sem apelido, o nome do WhatsApp', async () => {
    const c = ctx({ apelidos: [{ telefone: ADMIN, nome: 'Marquinho' }] });
    await responder(msg('confirmar eu', { remetenteTelefone: ADMIN, remetenteNome: 'Marco Filho' }), c);
    expect(c.mexerNaLista).toHaveBeenCalledWith('confirmar', 'Marquinho', expect.any(Date));
    const sem = ctx();
    await responder(msg('confirmar eu', { remetenteNome: 'Zeca' }), sem);
    expect(sem.mexerNaLista).toHaveBeenCalledWith('confirmar', 'Zeca', expect.any(Date));
  });

  it('a IA recebe o nome do jogador de quem fala', async () => {
    const c = ctx({ apelidos: [{ telefone: ADMIN, nome: 'Marquinho' }] });
    await responder(msg('eu vou', { remetenteTelefone: ADMIN, remetenteNome: 'Marco Filho' }), c);
    expect(c.perguntar).toHaveBeenCalledWith('eu vou', expect.objectContaining({ quem: 'Marco Filho', jogador: 'Marquinho' }));
    const outro = ctx({ apelidos: [{ telefone: ADMIN, nome: 'Marquinho' }] });
    await responder(msg('eu vou'), outro);
    expect(outro.perguntar).toHaveBeenCalledWith('eu vou', expect.objectContaining({ jogador: null }));
  });
});

describe('privado dos organizadores', () => {
  const privado = (texto: string, over: Partial<MensagemRecebida> = {}) =>
    msg(texto, { grupoId: `${ADMIN}@s.whatsapp.net`, remetenteTelefone: ADMIN, remetenteNome: 'Marco', mencionaORobo: false, privado: true, ...over });

  it('organizador: atende sem marcar, mesmo de madrugada', async () => {
    const c = ctx();
    const r = await responder(privado('notas', { quando: t('2026-11-11T02:00:00') }), c);
    expect(r?.texto).toBe('As notas dos 2:\nAna 3,0\nBia 2,5');
    expect(c.enviar).toHaveBeenCalledWith(r?.texto);
  });

  it('quem não é organizador, ou sem telefone (LID), é ignorado sem resposta', async () => {
    for (const tel of [QUALQUER, null]) {
      const c = ctx();
      expect(await responder(privado('notas', { remetenteTelefone: tel }), c)).toBeNull();
      expect(c.enviar).not.toHaveBeenCalled();
      expect(c.log).toHaveBeenCalled();
    }
  });

  it('nota Fulano 3,5 muda a nota; site dá o link', async () => {
    const c = ctx();
    expect((await responder(privado('nota Ana 3,5'), c))?.texto).toBe('Ana foi de 3,0 pra 3,5');
    expect(c.mudarNota).toHaveBeenCalledWith('Ana', 3.5, expect.any(Date));
    expect((await responder(privado('site'), ctx()))?.texto).toBe('O site é https://pelada.exemplo\n\nOrganizador entra por https://pelada.exemplo/admin');
  });

  it('comandos do grupo valem; a lista no privado nunca vira a "última lista" do grupo', async () => {
    const c = ctx();
    const r = await responder(privado('lista'), c);
    expect(r?.texto).toContain(LISTA);
    expect(r).toMatchObject({ ehListaCompleta: false, gravar: undefined });
    expect((await responder(privado('cadastrar Caio - 2,5'), ctx()))?.texto).toContain('Cadastrei Caio com 2,5 (pedido por Marco)');
  });

  it('ajuda do privado: sem marcar, todos os comandos de organizador e, com IA, a dica de falar normal', async () => {
    expect((await responder(privado('ajuda'), ctx({ ia: null })))?.texto).toBe(TEXTO_AJUDA_PRIVADO_COMPLETA);
    expect((await responder(privado('ajuda'), ctx()))?.texto).toBe(TEXTO_AJUDA_PRIVADO);
    for (const c of ['sortear', 'importar', 'sim', 'times', 'anotar', 'notas', 'nota Fulano', 'cadastrar', 'site', 'lista']) expect(TEXTO_AJUDA_PRIVADO_COMPLETA).toContain(c);
  });

  it('texto livre: a IA recebe as ferramentas de organizador e sabe que é privado; no grupo, não', async () => {
    const c = ctx();
    await responder(privado('qual a nota do Pepe?'), c);
    const op = (c.perguntar as ReturnType<typeof vi.fn>).mock.calls[0][1];
    expect(op.privado).toBe(true);
    expect(op.acoes.map((f: { nome: string }) => f.nome)).toEqual(expect.arrayContaining(['ver_notas', 'mudar_nota', 'link_do_site']));
    const g = ctx();
    await responder(msg('como tá o Pepe?'), g);
    const opGrupo = (g.perguntar as ReturnType<typeof vi.fn>).mock.calls[0][1];
    expect(opGrupo.privado).toBe(false);
    expect(opGrupo.acoes.map((f: { nome: string }) => f.nome)).not.toContain('ver_notas');
  });

  it('mudar_nota pela IA: texto pronto quando muda; erro quando não muda ou nota inválida', async () => {
    const c = ctx();
    const [, mudar] = ferramentasDoOrganizador(privado('x'), c);
    const pronto = (await mudar.executar({ nome: 'Ana', nota: '3.5' })) as TextoPronto;
    expect(pronto.texto).toBe('Ana foi de 3,0 pra 3,5');
    // Já é a resposta inteira: com a fala da IA, a mesma troca de nota saía em duas mensagens.
    expect(pronto.semFala).toBe(true);
    expect(c.mudarNota).toHaveBeenCalledWith('Ana', 3.5, expect.any(Date));
    const nao = ctx({ mudarNota: vi.fn(async () => ({ texto: 'Zé não tá cadastrado', mudou: false })) });
    await expect(ferramentasDoOrganizador(privado('x'), nao)[1].executar({ nome: 'Zé', nota: '3' })).rejects.toThrow('Zé não tá cadastrado');
  });
});

describe('anotar (link temporário)', () => {
  // A data é a da pelada (o link pode ser gerado antes, na segunda), e a validade, a madrugada seguinte a ela.
  const LINK = 'Pra anotar as partidas de quarta, 18/11:\nhttps://pelada.exemplo/anotar/CHAVE\nAbre direto na tela de partidas, sem senha. Vale até as 3h de quinta, 19/11; um link novo cancela este.';

  it('virada de mês: a validade cai no dia 1º', async () => {
    const c = ctx({ linkAnotar: vi.fn(async () => ({ url: 'https://pelada.exemplo/anotar/CHAVE', data: '2026-09-30' })) });
    const r = await responder(msg('anotar', { remetenteTelefone: ADMIN, remetenteNome: 'Marco' }), c);
    expect(r?.texto).toContain('partidas de quarta, 30/09:');
    expect(r?.texto).toContain('Vale até as 3h de quinta, 01/10;');
  });

  it('organizador no grupo: o link vai para o grupo, com quem pediu', async () => {
    const c = ctx();
    const r = await responder(msg('anotar', { remetenteTelefone: ADMIN, remetenteNome: 'Marco' }), c);
    expect(c.linkAnotar).toHaveBeenCalledWith('Marco', expect.any(Date));
    expect(r?.texto).toBe(`${LINK} (pedido por Marco)`);
    expect((await responder(msg('link de anotar', { remetenteTelefone: ADMIN, remetenteNome: 'Marco' }), ctx()))?.texto).toBe(`${LINK} (pedido por Marco)`);
  });

  it('organizador no privado também', async () => {
    const c = ctx();
    const r = await responder(msg('anotar', { grupoId: `${ADMIN}@s.whatsapp.net`, remetenteTelefone: ADMIN, remetenteNome: 'Marco', mencionaORobo: false, privado: true }), c);
    expect(r?.texto).toBe(`${LINK} (pedido por Marco)`);
  });

  it('quem não é organizador, ou sem telefone, não gera link', async () => {
    for (const tel of [QUALQUER, null]) {
      const c = ctx();
      expect((await responder(msg('anotar', { remetenteTelefone: tel }), c))?.texto).toBe(TEXTO_SO_ADMIN_ANOTAR);
      expect(c.linkAnotar).not.toHaveBeenCalled();
    }
  });

  it('sem pelada hoje: o aviso', async () => {
    const c = ctx({ linkAnotar: vi.fn(async () => ({ erro: '📅 Hoje não tem pelada para anotar.' })) });
    expect((await responder(msg('anotar', { remetenteTelefone: ADMIN }), c))?.texto).toBe('📅 Hoje não tem pelada para anotar.');
  });

  it('pela IA: texto pronto para organizador; erro para os outros', async () => {
    const doAdmin = ferramentasDeAcao(msg('x', { remetenteTelefone: ADMIN, remetenteNome: 'Marco' }), ctx()).find((f) => f.nome === 'link_de_anotar')!;
    expect(((await doAdmin.executar({})) as TextoPronto).texto).toBe(`${LINK} (pedido por Marco)`);
    const deOutro = ferramentasDeAcao(msg('x'), ctx()).find((f) => f.nome === 'link_de_anotar')!;
    await expect(deOutro.executar({})).rejects.toThrow(TEXTO_SO_ADMIN_ANOTAR);
  });
});

describe('privado: conversa em mensagens curtas e tudo por linguagem natural', () => {
  const noPrivado = (texto: string, tel = ADMIN, nome = 'Marco') =>
    msg(texto, { privado: true, grupoId: `${tel}@s.whatsapp.net`, remetenteTelefone: tel, remetenteNome: nome, mencionaORobo: false });

  it('a resposta da IA em partes sai em várias mensagens, uma por vez, no privado e no grupo', async () => {
    const c = ctx({ perguntar: vi.fn(async () => ['Opa, Marco!', 'Tá tudo certo pra quarta 💪']) });
    const r = await responder(noPrivado('e aí, como tá a pelada?'), c);
    expect(c.enviar).toHaveBeenNthCalledWith(1, 'Opa, Marco!');
    expect(c.enviar).toHaveBeenNthCalledWith(2, 'Tá tudo certo pra quarta 💪');
    expect(r?.texto).toBe('Opa, Marco!\n\nTá tudo certo pra quarta 💪');
    const g = ctx({ perguntar: vi.fn(async () => ['Opa!', 'Tudo certo.']) });
    await responder(msg('e aí?'), g);
    expect(g.enviar).toHaveBeenNthCalledWith(1, 'Opa!');
    expect(g.enviar).toHaveBeenNthCalledWith(2, 'Tudo certo.');
  });

  it('confirmar_times: o voto é de quem está falando (como o "sim")', async () => {
    const c = ctx();
    c.proposta.atual = proposta({ criadaEm: t('2026-11-10T15:30:00'), quemPropos: OUTRO_ADMIN, votos: [OUTRO_ADMIN] });
    const f = ferramentasDoOrganizador(noPrivado('pode confirmar'), c).find((x) => x.nome === 'confirmar_times')!;
    expect(((await f.executar({})) as TextoPronto).texto).toBe(`${TEXTO_SALVOS}\n\nZeca decide quando mandar no grupo`);
    expect(c.salvar).toHaveBeenCalledWith(expect.any(Date), expect.objectContaining({ votos: [OUTRO_ADMIN, ADMIN] }));
  });

  it('confirmar_times: o texto do voto é a resposta inteira, sem a fala da IA que o repetia ("os times tão salvos" + "agora é você mandar")', async () => {
    const c = ctx();
    c.proposta.atual = proposta({ criadaEm: t('2026-11-10T15:30:00'), quemPropos: OUTRO_ADMIN, votos: [OUTRO_ADMIN] });
    const f = ferramentasDoOrganizador(noPrivado('sim bald'), c).find((x) => x.nome === 'confirmar_times')!;
    expect(((await f.executar({})) as TextoPronto).semFala).toBe(true);
  });

  it('importar_times: lê os times da própria mensagem (sem a linha do pedido) e vira proposta', async () => {
    const c = ctx();
    const f = ferramentasDoOrganizador(noPrivado('importa esses times aí\nTime 1\nAna\n\nTime 2\nBia'), c).find((x) => x.nome === 'importar_times')!;
    expect(f.sorteio).toBe(true);
    expect(((await f.executar({})) as TextoPronto).texto).toBe(textoProposta('Marco', 'importado'));
    expect(c.importar).toHaveBeenCalledWith(expect.any(Date), 'Time 1\nAna\n\nTime 2\nBia');
    const ruim = ctx({ importar: vi.fn(async () => ({ erro: '🤔 Não deu para importar.' })) });
    const g = ferramentasDoOrganizador(noPrivado('Time 1\nAnaa'), ruim).find((x) => x.nome === 'importar_times')!;
    await expect(g.executar({})).rejects.toThrow('Não deu para importar');
  });
});

describe('aviso de dupla separada só no privado', () => {
  const AVISO = '⚠️ Luiz e Jonas estão no mesmo time (dupla separada).\nSó vocês, organizadores, veem este aviso.';
  const comAviso = { ...TIMES, aviso: AVISO };

  it('sortear no grupo: o grupo vê a proposta sem o aviso; quando quem sorteou aprova, os outros recebem com o aviso', async () => {
    const c = ctx({ propor: vi.fn(async () => comAviso) });
    const r = await responder(msg('sortear', { remetenteTelefone: ADMIN }), c);
    expect(r?.texto).toBe(textoProposta());
    await responder(msg('sim', { remetenteTelefone: ADMIN, quando: t('2026-11-10T15:41:00') }), c);
    expect(c.avisarOrganizadores).toHaveBeenLastCalledWith(
      `Zeca aprovou esses times, responde *sim* que eu salvo no site\n\nSorteei, pedido de Zeca\n\n${BLOCOS}\n\n${AVISO}`,
      [ADMIN],
    );
  });

  it('no privado, quem pediu vê o aviso', async () => {
    const c = ctx({ importar: vi.fn(async () => comAviso) });
    const r = await responder(msg('importar Time 1', { privado: true, grupoId: 'x@s.whatsapp.net', remetenteTelefone: ADMIN, remetenteNome: 'Marco', mencionaORobo: false }), c);
    expect(r?.texto).toBe(`${textoProposta('Marco', 'importado')}\n\n${AVISO}`);
  });
});

describe('privado: memória da conversa, troca nos times e desfazer', () => {
  const noPrivado = (texto: string, tel = ADMIN, nome = 'Marco', quando = t('2026-11-10T15:40:00')) =>
    msg(texto, { privado: true, grupoId: `${tel}@s.whatsapp.net`, remetenteTelefone: tel, remetenteNome: nome, mencionaORobo: false, quando });

  it('a IA recebe as falas anteriores do privado; no grupo, só as do grupo', async () => {
    const memoria = new ConversasPrivadas();
    const perguntar = vi.fn(async () => 'Feito!');
    const c = ctx({ memoria, perguntar });
    await responder(noPrivado('sortear'), c);
    await responder(noPrivado('troca o Caio pelo Jonas'), c);
    const op = (perguntar.mock.calls.at(-1) as unknown as [string, { historico?: unknown }])[1];
    expect(op.historico).toEqual([
      { papel: 'user', texto: expect.stringMatching(/\] sortear$/) },
      { papel: 'assistant', texto: c.proposta.atual!.texto },
    ]);
    await responder(msg('e aí?'), c);
    expect((perguntar.mock.calls.at(-1) as unknown as [string, { historico?: unknown }])[1].historico).toBeUndefined();
    await responder(msg('e ele?'), c);
    expect((perguntar.mock.calls.at(-1) as unknown as [string, { historico?: { texto: string }[] }])[1].historico!.map((f) => f.texto).join()).toMatch(/e aí\?[\s\S]*Feito!/);
  });

  it('desfazer: volta as mudanças da última mensagem que mexeu na lista (da última para a primeira)', async () => {
    const memoria = new ConversasPrivadas();
    const mudanca = (nome: string) => ({ peladaId: 1, jogadorId: nome.length, nome, antes: { tipo: 'M' as const, status: 'confirmado' as const, entrouEm: t('2026-11-09T00:00:00') } });
    const desfazer = vi.fn(async () => {});
    const c = ctx({
      memoria,
      desfazer,
      mexerNaLista: vi.fn(async (_a: AcaoNaLista, nome: string) => ({ texto: `Tirei ${nome} da lista`, mudou: true, mudanca: mudanca(nome) })),
    });
    // A IA tira dois na mesma mensagem.
    c.perguntar = vi.fn(async (_t: string, op: { acoes: ReturnType<typeof ferramentasDeAcao> }) => {
      const tirar = op.acoes.find((f) => f.nome === 'remover_jogador')!;
      await tirar.executar({ nome: 'Caio' });
      await tirar.executar({ nome: 'Bia' });
      return 'Pronto.';
    }) as ContextoDaResposta['perguntar'];
    await responder(noPrivado('tira o caio e a bia'), c);
    const f = ferramentasDoOrganizador(noPrivado('desfaz'), c).find((x) => x.nome === 'desfazer_mudanca_na_lista')!;
    const r = (await f.executar({})) as TextoPronto;
    expect(desfazer).toHaveBeenCalledWith([mudanca('Bia'), mudanca('Caio')], expect.any(Date));
    expect(r.texto).toBe(`Voltei Caio e Bia como tavam\n\n${LISTA}`);
    // Já desfeito: não tem mais nada.
    await expect(f.executar({})).rejects.toThrow(TEXTO_NADA_PARA_DESFAZER);
  });

  it('desfazer sem mudança guardada (ou de outro organizador): explica', async () => {
    const memoria = new ConversasPrivadas();
    const c = ctx({ memoria, desfazer: vi.fn(async () => {}), mexerNaLista: vi.fn(async () => ({ texto: 'Tirei Caio da lista', mudou: true, mudanca: { peladaId: 1, jogadorId: 3, nome: 'Caio', antes: null } })) });
    await responder(noPrivado('remover Caio', OUTRO_ADMIN, 'Pepe'), c);
    const f = ferramentasDoOrganizador(noPrivado('desfaz'), c).find((x) => x.nome === 'desfazer_mudanca_na_lista')!;
    await expect(f.executar({})).rejects.toThrow(TEXTO_NADA_PARA_DESFAZER);
    expect(c.desfazer).not.toHaveBeenCalled();
  });

  it('trocar_nos_times: troca na proposta de quem propôs e mostra os times de novo', async () => {
    const nova = proposta({ texto: 'TIMES NOVOS', criadaEm: t('2026-11-10T15:40:00') });
    const trocarNosTimes = vi.fn(async () => ({ proposta: nova, feitas: ['Caio por Jonas'] }));
    const c = ctx({ trocarNosTimes });
    c.proposta.atual = proposta({ criadaEm: t('2026-11-10T15:30:00') });
    const f = ferramentasDoOrganizador(noPrivado('troca o caio pelo jonas'), c).find((x) => x.nome === 'trocar_nos_times')!;
    const r = (await f.executar({ trocas: 'Caio por Jonas' })) as TextoPronto;
    expect(trocarNosTimes).toHaveBeenCalledWith(expect.objectContaining({ quemPropos: ADMIN }), [{ de: 'Caio', por: 'Jonas' }], expect.any(Date));
    expect(r.texto).toBe('Troquei Caio por Jonas\n\nTIMES NOVOS');
    expect(c.proposta.atual).toBe(nova);
    // Ninguém tinha recebido os times ainda: não avisa os outros.
    expect(c.avisarOrganizadores).not.toHaveBeenCalled();
  });

  it('trocar_nos_times depois de quem propôs aprovar: os outros ficam sabendo que aqueles times não valem', async () => {
    const c = ctx({ trocarNosTimes: vi.fn(async () => ({ proposta: proposta(), feitas: ['Ana por Bia'] })) });
    c.proposta.atual = proposta({ criadaEm: t('2026-11-10T15:30:00'), votos: [ADMIN] });
    await ferramentasDoOrganizador(noPrivado('x'), c).find((x) => x.nome === 'trocar_nos_times')!.executar({ trocas: 'Ana por Bia' });
    expect(c.avisarOrganizadores).toHaveBeenCalledWith(expect.stringContaining('Zeca mudou os times'), [ADMIN], ['Zeca']);
  });

  it('trocar_nos_times depois de aprovar: o aviso aos outros não segura a resposta (o envio pelo WhatsApp demora)', async () => {
    // O ZapGate mostra "digitando…" antes de cada envio: dois organizadores passam fácil dos 30 s do prazo da IA.
    // Esperar o aviso estourava o prazo, a troca era desfeita e quem pediu recebia "Não consegui responder agora".
    const c = ctx({ avisarOrganizadores: vi.fn(() => new Promise<void>(() => {})), trocarNosTimes: vi.fn(async () => ({ proposta: proposta(), feitas: ['Ana por Bia'] })) });
    c.proposta.atual = proposta({ criadaEm: t('2026-11-10T15:30:00'), votos: [ADMIN] });
    const f = ferramentasDoOrganizador(noPrivado('x'), c).find((x) => x.nome === 'trocar_nos_times')!;
    const r = await Promise.race([f.executar({ trocas: 'Ana por Bia' }), new Promise((ok) => setTimeout(() => ok('travou'), 300))]);
    expect(r).not.toBe('travou');
    expect((r as TextoPronto).texto).toContain('Troquei Ana por Bia');
    expect(c.avisarOrganizadores).toHaveBeenCalledWith(expect.stringContaining('Zeca mudou os times'), [ADMIN], ['Zeca']);
  });

  it('trocar_nos_times: sem proposta, proposta de outro ou troca que não dá', async () => {
    const semProposta = ctx({ trocarNosTimes: vi.fn() });
    await expect(ferramentasDoOrganizador(noPrivado('x'), semProposta).find((x) => x.nome === 'trocar_nos_times')!.executar({ trocas: 'A por B' })).rejects.toThrow(
      TEXTO_SEM_TIMES_PARA_TROCAR,
    );
    const deOutro = ctx({ trocarNosTimes: vi.fn() });
    deOutro.proposta.atual = proposta({ criadaEm: t('2026-11-10T15:30:00'), quemPropos: OUTRO_ADMIN, quemProposNome: 'Pepe' });
    await expect(ferramentasDoOrganizador(noPrivado('x'), deOutro).find((x) => x.nome === 'trocar_nos_times')!.executar({ trocas: 'A por B' })).rejects.toThrow('Quem troca nesses times é Pepe');
    const recusa = ctx({ trocarNosTimes: vi.fn(async () => ({ erro: '🤔 Ana e Bia já estão no mesmo time.' })) });
    recusa.proposta.atual = proposta({ criadaEm: t('2026-11-10T15:30:00') });
    const antes = recusa.proposta.atual;
    await expect(ferramentasDoOrganizador(noPrivado('x'), recusa).find((x) => x.nome === 'trocar_nos_times')!.executar({ trocas: 'Ana por Bia' })).rejects.toThrow('mesmo time');
    expect(recusa.proposta.atual).toBe(antes);
  });

  it('lerTrocas: "por", "pelo", "x", vírgula não separa, ponto e vírgula e linha separam', () => {
    expect(lerTrocas('Caio por Jonas; Pedro pelo Paulo\nAna x Bia')).toEqual([
      { de: 'Caio', por: 'Jonas' },
      { de: 'Pedro', por: 'Paulo' },
      { de: 'Ana', por: 'Bia' },
    ]);
    expect(lerTrocas('só o Caio')).toEqual([]);
  });
});

describe('limite de envio do ZapGate segurando a resposta', () => {
  const limite = (tipo: 'minuto' | 'hora' | 'dia', esperarMs = 30_000) => new ErroDeLimite(`limite por ${tipo}`, tipo, esperarMs);

  it('comando segurado: espera e manda', async () => {
    const esperas: number[] = [];
    const enviar = vi.fn().mockRejectedValueOnce(limite('minuto', 20_000)).mockResolvedValue(undefined);
    const c = ctx({ enviar, esperar: async (ms: number) => void esperas.push(ms) });
    const r = await responder(msg('lista'), c);
    expect(r?.texto).toContain(LISTA);
    expect(enviar).toHaveBeenCalledTimes(2);
    expect(esperas).toEqual([22_000]);
  });


  it('espera demais (ou limite do dia): desiste', async () => {
    const longo = ctx({ enviar: vi.fn(async () => Promise.reject(limite('hora', 3_400_000))), esperar: async () => {} });
    expect(await responder(msg('lista'), longo)).toBeNull();
    const enviarSempre = vi.fn(async () => Promise.reject(limite('minuto', 60_000)));
    const sempre = ctx({ enviar: enviarSempre, esperar: async () => {} });
    expect(await responder(msg('lista'), sempre)).toBeNull();
    expect(enviarSempre.mock.calls.length).toBeGreaterThan(5);
    const dia = ctx({ enviar: vi.fn(async () => Promise.reject(limite('dia'))), esperar: async () => {} });
    expect(await responder(msg('lista'), dia)).toBeNull();
    expect(dia.enviar).toHaveBeenCalledTimes(1);
  });
});

describe('privado: resposta descartada quando chega outra mensagem', () => {
  const PRIV = { privado: true, grupoId: 'conversa', remetenteTelefone: ADMIN, mencionaORobo: false };

  it('pergunta ou consulta: descarta sem enviar', async () => {
    const cancelar = { pedido: () => true, cancelou: false };
    const c = ctx({ cancelar });
    expect(await responder(msg('como tá a lista?', PRIV), c)).toBeNull();
    expect(cancelar.cancelou).toBe(true);
    expect(c.enviar).not.toHaveBeenCalled();
  });

  it('a IA fez uma ação ou é comando de mudança: não descarta', async () => {
    const acao = { pedido: () => true, cancelou: false };
    const c = ctx({
      cancelar: acao,
      perguntar: vi.fn(async (_t: string, op: { acoes: ReturnType<typeof ferramentasDeAcao> }) => {
        await op.acoes.find((f) => f.nome === 'remover_jogador')!.executar({ nome: 'Ana' });
        return 'Feito';
      }),
    });
    expect(await responder(msg('me tira aí', PRIV), c)).not.toBeNull();
    expect(acao.cancelou).toBe(false);
    const cmd = { pedido: () => true, cancelou: false };
    const d = ctx({ cancelar: cmd });
    await responder(msg('remover Ana', PRIV), d);
    expect(cmd.cancelou).toBe(false);
    expect(d.enviar).toHaveBeenCalled();
  });

  it('sem mensagem nova: envia normal', async () => {
    const cancelar = { pedido: () => false, cancelou: false };
    const c = ctx({ cancelar });
    await responder(msg('como tá a lista?', PRIV), c);
    expect(cancelar.cancelou).toBe(false);
    expect(c.enviar).toHaveBeenCalled();
  });
});

describe('privado: 1ª parte cancelada no ZapGate quando chega outra mensagem', () => {
  const PRIV = { privado: true, grupoId: 'conversa', remetenteTelefone: ADMIN, mencionaORobo: false };

  it('cancelada antes de sair: descarta para refazer (sem ❌ nem resto das partes)', async () => {
    let chegou = false;
    const cancelar = { pedido: () => chegou, cancelou: false };
    const enviar = vi.fn(async (_t: string, op?: { cancelavel?: () => boolean }) => {
      chegou = true; // a pessoa escreveu enquanto a 1ª parte "digitava"
      return op?.cancelavel?.() ? ('cancelada' as const) : undefined;
    });
    const c = ctx({ cancelar, enviar, perguntar: vi.fn(async () => ['Oxe, faço um bocado de coisa', 'Quer começar por qual?']) });
    expect(await responder(msg('o que você faz?', PRIV), c)).toBeNull();
    expect(cancelar.cancelou).toBe(true);
    expect(enviar).toHaveBeenCalledTimes(1);
  });

  it('só a 1ª parte é cancelável; ação feita pela IA nunca é', async () => {
    const enviar = vi.fn(async (...args: [string, { cancelavel?: () => boolean }?]) => void args);
    const c = ctx({ cancelar: { pedido: () => false, cancelou: false }, enviar, perguntar: vi.fn(async () => ['a', 'b']) });
    await responder(msg('oi', PRIV), c);
    expect(enviar.mock.calls.map((x) => typeof x[1]?.cancelavel)).toEqual(['function', 'undefined']);
    const acao = vi.fn(async (...args: [string, { cancelavel?: () => boolean }?]) => void args);
    const d = ctx({
      cancelar: { pedido: () => true, cancelou: false },
      enviar: acao,
      perguntar: vi.fn(async (_t: string, op: { acoes: ReturnType<typeof ferramentasDeAcao> }) => {
        await op.acoes.find((f) => f.nome === 'remover_jogador')!.executar({ nome: 'Ana' });
        return 'Feito';
      }),
    });
    await responder(msg('me tira', PRIV), d);
    expect(acao.mock.calls[0][1]).toBeUndefined();
  });
});

describe('resposta que saiu pela metade', () => {
  it('a 2ª parte bateu no limite: fica no log', async () => {
    const enviar = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValue(new ErroDeLimite('limite por hora', 'hora', 3_000_000));
    const c = ctx({ enviar, esperar: async () => {}, perguntar: vi.fn(async () => ['Oxe, faço um bocado', 'Quer começar por qual?']) });
    const r = await responder(msg('o que você faz?', { privado: true, grupoId: 'conversa', remetenteTelefone: ADMIN, mencionaORobo: false }), c);
    expect(r).not.toBeNull();
    expect(c.log).toHaveBeenCalledWith(expect.stringContaining('resposta saiu pela metade (1 de 2 partes)'));
  });
});

describe('resposta sem confirmação', () => {
  it('nenhuma parte confirmada: o log não diz "pela metade"', async () => {
    const enviar = vi.fn().mockRejectedValue(new EnvioIncerto('O servidor do WhatsApp não confirmou a mensagem a tempo; ela pode ter saído.'));
    const c = ctx({ enviar, esperar: async () => {}, perguntar: vi.fn(async () => ['Oxe, faço um bocado', 'Quer começar por qual?']) });
    const r = await responder(msg('o que você faz?', { privado: true, grupoId: 'conversa', remetenteTelefone: ADMIN, mencionaORobo: false }), c);
    expect(r).not.toBeNull();
    expect(c.log).toHaveBeenCalledWith(expect.stringContaining('resposta sem confirmação do WhatsApp (pode ter saído)'));
    expect(c.log).not.toHaveBeenCalledWith(expect.stringContaining('pela metade'));
  });
});

describe('privado com enviarPartes (ZapGate): uma entrega só', () => {
  const PRIV = { privado: true, grupoId: 'conversa', remetenteTelefone: ADMIN, mencionaORobo: false };

  it('as partes vão juntas, canceláveis; cancelada: descarta para refazer', async () => {
    const enviarPartes = vi.fn(async (...args: [string[], { cancelavel?: () => boolean }?]) => (args[1]?.cancelavel?.() ? ('cancelada' as const) : undefined));
    let chegou = false;
    const c = ctx({ enviarPartes, cancelar: { pedido: () => chegou, cancelou: false }, perguntar: vi.fn(async () => ['Oxe', 'Quer qual?']) });
    await responder(msg('o que você faz?', PRIV), c);
    expect(enviarPartes).toHaveBeenCalledTimes(1);
    expect(enviarPartes.mock.calls[0][0]).toEqual(['Oxe', 'Quer qual?']);
    expect(c.enviar).not.toHaveBeenCalled();
    chegou = true;
    const d = ctx({ enviarPartes, cancelar: { pedido: () => false, cancelou: false }, perguntar: vi.fn(async () => {
      chegou = true;
      return ['a', 'b'];
    }) });
    const cancelar = { pedido: () => chegou, cancelou: false };
    expect(await responder(msg('oi', PRIV), { ...d, cancelar })).toBeNull();
    expect(cancelar.cancelou).toBe(true);
  });

  it('uma parte só: usa enviar', async () => {
    const enviarPartes = vi.fn(async () => undefined);
    const c = ctx({ enviarPartes });
    await responder(msg('como tá a lista?', PRIV), c);
    expect(enviarPartes).not.toHaveBeenCalled();
    expect(c.enviar).toHaveBeenCalled();
  });
});

describe('envio incerto (fila do ZapGate sem confirmação)', () => {
  it('pode ter saído: sem ❌', async () => {
    const enviarPartes = vi.fn(async () => Promise.reject(new EnvioIncerto('sem confirmação')));
    const c = ctx({ enviarPartes, perguntar: vi.fn(async () => ['a', 'b']) });
    await responder(msg('oi', { privado: true, grupoId: 'conversa', remetenteTelefone: ADMIN, mencionaORobo: false }), c);
  });
});

describe('lista mostrada numa resposta vira a última lista do grupo', () => {
  it('confirmou pelo comando: a resposta traz a lista e grava como rodada (a da meia hora não repete)', async () => {
    const c = ctx();
    const r = await responder(msg('confirmar Pepe'), c);
    expect(r?.texto).toContain(LISTA);
    expect(r?.ehListaCompleta).toBe(true);
    expect(r?.gravar?.tipo).toBe('rodada');
    expect(r?.gravar?.foto.dataQuarta).toBe('2026-11-11');
  });

  it('pela IA também; no privado não grava', async () => {
    const pelaIa = ctx({
      perguntar: vi.fn(async (_t: string, op: { acoes: ReturnType<typeof ferramentasDeAcao> }) => {
        await op.acoes.find((f) => f.nome === 'confirmar_jogador')!.executar({ nome: 'Ana' });
        return 'Beleza';
      }),
    });
    expect((await responder(msg('eu vou'), pelaIa))?.gravar?.tipo).toBe('rodada');
    const privado = await responder(msg('confirmar Pepe', { privado: true, grupoId: 'conversa', remetenteTelefone: ADMIN, mencionaORobo: false }), ctx());
    expect(privado?.gravar).toBeUndefined();
  });
});

describe('ferramentas novas do organizador (privado)', () => {
  const PRIV = { privado: true, grupoId: 'conversa', remetenteTelefone: ADMIN, mencionaORobo: false };
  const ferramenta = (c: ReturnType<typeof ctx>, nome: string) => ferramentasDoOrganizador(msg('x', PRIV), c).find((f) => f.nome === nome)!;

  it('mandar_aviso_no_grupo manda o texto no grupo; vazio ou comprido demais, não', async () => {
    const c = ctx();
    expect(await ferramenta(c, 'mandar_aviso_no_grupo').executar({ texto: 'Galera, o horário mudou' })).toBe('Mandei o aviso lá');
    expect(c.anunciarNoGrupo).toHaveBeenCalledWith('Galera, o horário mudou');
    await expect(ferramenta(c, 'mandar_aviso_no_grupo').executar({ texto: ' ' })).rejects.toThrow('Faltou o texto');
    await expect(ferramenta(c, 'mandar_aviso_no_grupo').executar({ texto: 'x'.repeat(700) })).rejects.toThrow('passou de');
  });

  it('mandar_aviso_no_grupo com envio em partes: cada trecho separado por linha em branco vira uma mensagem', async () => {
    const anunciarPartesNoGrupo = vi.fn(async (...args: [string[]]) => void args);
    const c = ctx({ anunciarPartesNoGrupo });
    const texto = 'Maylton chegou pra pelada e já tá na fila, em 1º\n\n\nSe alguém desistir, ele sobe\n\n';
    expect(await ferramenta(c, 'mandar_aviso_no_grupo').executar({ texto })).toBe('Mandei o aviso lá');
    expect(anunciarPartesNoGrupo).toHaveBeenCalledWith(['Maylton chegou pra pelada e já tá na fila, em 1º', 'Se alguém desistir, ele sobe']);
    expect(c.anunciarNoGrupo).not.toHaveBeenCalled();
  });

  it('mandar_aviso_no_grupo: se o envio em partes falhar, avisa que nada foi mandado', async () => {
    const c = ctx({ anunciarPartesNoGrupo: vi.fn(async () => { throw new Error('passou das 23:00'); }) });
    await expect(ferramenta(c, 'mandar_aviso_no_grupo').executar({ texto: 'Oi\n\nGalera' })).rejects.toThrow('Nada foi mandado');
  });

  it('pix: ver a situação e marcar pagamento usam a cobrança; sem cobrança, avisa', async () => {
    const pix = { situacao: vi.fn(() => '💰 Pix da pelada de 18/11'), marcar: vi.fn(() => 'Marquei Bartolomeu') };
    const c = ctx({ pix });
    expect(((await ferramenta(c, 'ver_pagamentos_do_pix').executar({})) as TextoPronto).texto).toBe('💰 Pix da pelada de 18/11');
    expect(((await ferramenta(c, 'marcar_pagamento_do_pix').executar({ nome: 'Bartolomeu' })) as TextoPronto).texto).toBe('Marquei Bartolomeu');
    expect(pix.marcar).toHaveBeenCalledWith('Bartolomeu', expect.any(Date));
    // Com o nome, a fala da IA que só repete o pagamento sai (30/11: o mesmo aviso chegou duas vezes).
    expect(((await ferramenta(c, 'marcar_pagamento_do_pix').executar({ nome: 'Bartolomeu' })) as TextoPronto).nomes).toEqual(['Bartolomeu']);
    const semAchar = ctx({ pix: { ...pix, marcar: vi.fn(() => 'Não achei Xico entre os diaristas: Bartolomeu.') } });
    expect(((await ferramenta(semAchar, 'marcar_pagamento_do_pix').executar({ nome: 'Xico' })) as TextoPronto).nomes).toEqual([]);
    const sem = ctx();
    expect(await ferramenta(sem, 'ver_pagamentos_do_pix').executar({})).toContain('Não tem cobrança');
    expect(await ferramenta(sem, 'marcar_pagamento_do_pix').executar({ nome: 'X' })).toContain('Não tem cobrança');
    expect(await ferramenta(sem, 'marcar_todos_pagos_no_pix').executar({})).toContain('Não tem cobrança');
    expect(await ferramenta(sem, 'parar_lembretes_do_pix').executar({})).toContain('Não tem cobrança');
    const tudo = { ...pix, todosPagaram: vi.fn(() => '✅ Marquei como pago: Ana.'), pararLembretes: vi.fn(() => '🔕 Parei os lembretes.') };
    const c2 = ctx({ pix: tudo });
    expect(((await ferramenta(c2, 'marcar_todos_pagos_no_pix').executar({})) as TextoPronto).texto).toBe('✅ Marquei como pago: Ana.');
    expect(((await ferramenta(c2, 'parar_lembretes_do_pix').executar({})) as TextoPronto).texto).toBe('🔕 Parei os lembretes.');
  });
});

describe('grupo com enviarPartes (ZapGate): mensagens separadas, como no privado', () => {
  it('a resposta da IA em várias mensagens sai em partes, não num texto só', async () => {
    const enviarPartes = vi.fn(async (...args: [string[]]) => void args);
    const c = ctx({ enviarPartes, perguntar: vi.fn(async () => ['Luciano entrou na lista, Marco', 'Bom dia, Calvinho!']) });
    await responder(msg('bota o luciano'), c);
    expect(enviarPartes).toHaveBeenCalledTimes(1);
    expect(enviarPartes.mock.calls[0][0]).toEqual(['Luciano entrou na lista, Marco', 'Bom dia, Calvinho!']);
    expect(c.enviar).not.toHaveBeenCalled();
  });
});

describe('mudança na lista pela IA leva o nome de quem mudou', () => {
  it('"eu" vira o nome do cadastro no texto pronto (para a fala repetida sair)', async () => {
    const mexerNaLista = vi.fn(async () => ({ texto: 'Botei David na lista', mudou: true, mudanca: { peladaId: 1, jogadorId: 7, nome: 'David', antes: null } }));
    const c = ctx({ mexerNaLista });
    const f = ferramentasDeAcao(msg('coloca eu', { remetenteNome: 'David Souza' }), c).find((x) => x.nome === 'adicionar_jogador')!;
    const r = (await f.executar({ nome: 'eu' })) as TextoPronto;
    expect(r.nomes).toEqual(['David']);
    expect(r.texto).toBe('Botei David na lista (pedido por David Souza)');
  });
});

describe('mensalistas no responder', () => {
  const conversa = () => ({
    tratar: vi.fn(async (): Promise<string[] | null> => ['Vou tirar Caio', 'Confirma?']),
    executar: vi.fn(async () => ['feito']),
    responderPelaIA: vi.fn(async () => ['ok']),
    textoDaPergunta: vi.fn(async (): Promise<string | null> => null),
    mexeuNaLista: vi.fn(),
    interessadoPeloNome: vi.fn(async () => '📝 Zeca entrou na fila'),
    quantasPerguntas: vi.fn(() => 0),
    listaLiberada: vi.fn(async () => true), querSairPeloNome: vi.fn(async () => 'ok'), retomar: vi.fn(async (): Promise<string | null> => null), retomou: vi.fn(), perguntouAgora: vi.fn(() => false), respondeu: vi.fn(),
  });
  // Só o primeiro organizador cuida dos mensalistas.
  const com = (k = conversa(), over: Partial<ContextoDaResposta> = {}) => ({
    k,
    c: ctx({ mensalistas: { gestor: (tel: string, nome: string | null) => (tel === ADMIN ? { indice: 0, nome: nome ?? 'x' } : null), conversa: k }, ...over }),
  });
  const privado = (texto: string, tel = ADMIN) => msg(texto, { privado: true, mencionaORobo: false, remetenteTelefone: tel, grupoId: 'p@s' });

  it('quem cuida recebe a resposta em partes', async () => {
    const { k, c } = com();
    await responder(privado('tira o Caio dos mensalistas'), c);
    expect(k.tratar).toHaveBeenCalledWith('tira o Caio dos mensalistas', { indice: 0, nome: 'Zeca' }, expect.any(Date), { temTimes: false });
    expect(c.enviar).toHaveBeenNthCalledWith(1, 'Vou tirar Caio');
    expect(c.enviar).toHaveBeenNthCalledWith(2, 'Confirma?');
  });
  it('outro organizador não mexe, mas "Caio pagou" dele segue como diária', async () => {
    const { k, c } = com();
    await responder(privado('tira o Caio dos mensalistas', OUTRO_ADMIN), c);
    expect(c.enviar).toHaveBeenLastCalledWith('Isso é com quem cuida dos mensalistas');
    await responder(privado('Caio pagou', OUTRO_ADMIN), c);
    expect(k.tratar).not.toHaveBeenCalled();
    expect(c.perguntar).toHaveBeenCalledTimes(1);
  });
  it('quem não é organizador não chega nem perto', async () => {
    const { k, c } = com();
    expect(await responder(privado('tira o Caio dos mensalistas', QUALQUER), c)).toBeNull();
    expect(k.tratar).not.toHaveBeenCalled();
  });
  it('no grupo, os comandos de quem cuida não existem; "quero ser mensalista" vale para qualquer um', async () => {
    const { k, c } = com();
    await responder(msg('tira o Caio dos mensalistas', { remetenteTelefone: ADMIN }), c);
    expect(k.tratar).not.toHaveBeenCalled();
    await responder(msg('quero ser mensalista'), c);
    expect(k.interessadoPeloNome).toHaveBeenCalledWith('Zeca', expect.any(Date));
    expect(c.enviar).toHaveBeenLastCalledWith('📝 Zeca entrou na fila');
  });
  it('banco sem a migração: o resto do privado continua funcionando', async () => {
    const k = conversa();
    k.tratar.mockRejectedValue(new Error('relation "mensalidade_perguntas" does not exist'));
    k.textoDaPergunta.mockRejectedValue(new Error('x'));
    const { c } = com(k);
    await responder(privado('notas'), c);
    expect(c.enviar).toHaveBeenLastCalledWith(expect.stringContaining('As notas'));
    await responder(privado('mensalistas'), c);
    expect(c.enviar).toHaveBeenLastCalledWith(expect.stringContaining('Não consegui ver os mensalistas'));
    await responder(privado('Caio pagou'), c);
    expect(c.perguntar).toHaveBeenCalledTimes(1);
    await responder(privado('e aí, tudo bem?'), c);
    expect(c.perguntar).toHaveBeenCalledTimes(2);
  });
  it('"sim times" vai para os times; a pergunta aberta vai para a IA como contexto', async () => {
    const k = conversa();
    k.tratar.mockResolvedValue(null);
    k.textoDaPergunta.mockResolvedValue('tirar dos mensalistas: Caio');
    const { c } = com(k, { proposta: { atual: proposta() } });
    await responder(privado('sim times'), c);
    expect(k.tratar).not.toHaveBeenCalled();
    await responder(privado('tira, mas acho que o Caio pagou em dinheiro'), c);
    expect(c.perguntar).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ contexto: 'tirar dos mensalistas: Caio' }));
  });
  it('times salvos esperando o "mandar" também disputam o sim; a resposta é avisada à conversa', async () => {
    const { k, c } = com(conversa(), { anuncio: { atual: { texto: 'x', quemPropos: ADMIN, quemProposNome: 'Zeca', peladaId: 1, criadoEm: t('2026-11-10T15:00:00') } as AnuncioPendente } });
    await responder(privado('sim'), c);
    expect(k.tratar).toHaveBeenCalledWith('sim', expect.anything(), expect.any(Date), { temTimes: true });
    expect(k.respondeu).toHaveBeenCalledWith(0, 0, undefined, expect.any(String));
  });
  it('a lista da semana toma de volta o "desfaz"', async () => {
    const k = conversa();
    k.tratar.mockResolvedValue(null);
    const { c } = com(k, { mexerNaLista: vi.fn(async () => ({ texto: '👋 Ana saiu.', mudou: true, mudanca: { peladaId: 1, jogadorId: 1, nome: 'Ana', antes: null } })) });
    await responder(privado('remover Ana'), c);
    expect(k.mexeuNaLista).toHaveBeenCalledWith(0);
  });
  it('a IA não confirma pela pessoa: a pergunta que saiu nesta mensagem espera a próxima', async () => {
    const { k, c } = com();
    k.perguntouAgora.mockReturnValue(true);
    const f = ferramentasDeMensalistas(privado('x'), c).find((x) => x.nome === 'mensalidade_responder')!;
    await expect(f.executar({ resposta: 'sim', exceto: '', somente: '' })).rejects.toThrow('ainda não respondeu');
    expect(k.responderPelaIA).not.toHaveBeenCalled();
  });
  it('outro assunto com pergunta no ar: ela volta no fim, se a resposta não terminou perguntando', async () => {
    const { k, c } = com();
    k.tratar.mockResolvedValue(null);
    k.retomar.mockResolvedValue('E a mensalidade de dezembro, posso abrir?');
    await responder(privado('quem vai quarta'), c);
    expect(c.enviar).toHaveBeenLastCalledWith('E a mensalidade de dezembro, posso abrir?');
    expect(k.retomou).toHaveBeenCalledWith(0, undefined);
    k.retomou.mockClear();
    await responder(privado('e aí'), { ...c, perguntar: vi.fn(async () => 'Quer ver a lista?') });
    expect(k.retomou).not.toHaveBeenCalled();
  });
  it('quem disse que vê depois não recebe a pergunta de volta no fim (03/12)', async () => {
    const { k, c } = com();
    k.tratar.mockResolvedValue(null);
    k.retomar.mockResolvedValue('E sobre Fulano, confirma?');
    for (const t of ['quando chegar do trabalho eu resolvo', 'depois eu vejo', 'ao chegar la eu olho']) {
      k.retomar.mockClear();
      await responder(privado(t), { ...c, perguntar: vi.fn(async () => 'Beleza, fica pra depois') });
      expect([t, k.retomar.mock.calls.length]).toEqual([t, 0]);
    }
  });
  it('as ferramentas da IA só existem para quem cuida e chamam o mesmo pedido', async () => {
    const { k, c } = com();
    expect(ferramentasDeMensalistas(privado('x', OUTRO_ADMIN), c)).toEqual([]);
    expect(ferramentasDeMensalistas(msg('x', { remetenteTelefone: ADMIN }), c)).toEqual([]);
    const fs = ferramentasDeMensalistas(privado('x'), c);
    await fs.find((f) => f.nome === 'mensalistas_mudar')!.executar({ acao: 'tirar', nomes: 'Caio, Ana' });
    expect(k.executar).toHaveBeenCalledWith({ tipo: 'tirar', nomes: ['Caio', 'Ana'] }, expect.anything(), expect.any(Date), { confirmar: true });
    const cobrar = { acao: 'lembrar' };
    await expect(fs.find((f) => f.nome === 'mensalidade_cobranca')!.executar(cobrar)).rejects.toThrow('não pediu');
    await ferramentasDeMensalistas(privado('lembra o pessoal'), c).find((f) => f.nome === 'mensalidade_cobranca')!.executar(cobrar);
    expect(k.executar).toHaveBeenLastCalledWith({ tipo: 'lembrar' }, expect.anything(), expect.any(Date), { confirmar: true });
    await expect(fs.find((f) => f.nome === 'mensalistas_mudar')!.executar({ acao: 'tirar', nomes: '' })).rejects.toThrow(ErroDeFerramenta);
    await expect(fs.find((f) => f.nome === 'mensalidade_responder')!.executar({ resposta: 'talvez', exceto: '' })).rejects.toThrow(ErroDeFerramenta);
  });
});

describe('o fio da conversa do organizador', () => {
  const pv = (texto: string, min = 0, tel = ADMIN) => msg(texto, { privado: true, mencionaORobo: false, remetenteTelefone: tel, grupoId: 'p@s', quando: new Date(t('2026-11-10T15:40:00').getTime() + min * 60_000) });
  const novo = (over: Partial<ContextoDaResposta> = {}) => ctx({ memoria: new ConversasPrivadas(), mudarPelada: vi.fn(async () => ({ data: '2026-11-11' })), ...over });

  it('cancelar a pelada pergunta antes; só o sim cancela, e só na mensagem seguinte', async () => {
    const c = novo();
    expect((await responder(pv('cancela a pelada'), c))!.texto).toBe('Cancelo a pelada de quarta e aviso no grupo, certo?');
    expect(c.mudarPelada).not.toHaveBeenCalled();
    await responder(pv('lista', 1), c);
    expect((await responder(pv('sim', 2), c))!.texto).toContain('Não tem nada esperando um sim');
    await responder(pv('cancela a pelada', 3), c);
    expect((await responder(pv('não', 4), c))!.texto).toBe('Beleza, deixei como tá');
    await responder(pv('cancela a pelada', 5), c);
    expect((await responder(pv('certo', 6), c))!.texto).toContain('Cancelei a pelada de quarta, 11/11');
    expect(c.mudarPelada).toHaveBeenCalledTimes(1);
    await responder(pv('a pelada voltou', 7), c);
    await responder(pv('sim', 30), c);
    expect(c.mudarPelada).toHaveBeenCalledTimes(1);
  });
  it('no grupo e para quem não é organizador, nada disso vale', async () => {
    const c = novo();
    await responder(msg('cancela a pelada', { remetenteTelefone: ADMIN }), c);
    expect(await responder(pv('cancela a pelada', 0, '5583900000000'), c)).toBeNull();
    await responder(msg('sim', { remetenteTelefone: ADMIN }), c);
    expect(c.mudarPelada).not.toHaveBeenCalled();
  });
  it('nome errado: o "sim" completa a nota e a lista', async () => {
    const mudarNota = vi.fn(async (nome: string) => (nome === 'Caio' ? { texto: '✅ Nota de Caio', mudou: true } : { texto: 'Não achei "Cayo". Você quis dizer Caio?', mudou: false }));
    const c = novo({ mudarNota });
    await responder(pv('nota Cayo 3,5'), c);
    expect((await responder(pv('isso', 1), c))!.texto).toBe('✅ Nota de Caio');
    expect(mudarNota).toHaveBeenLastCalledWith('Caio', 3.5, expect.any(Date));
    const mexerNaLista = vi.fn(async (_a: string, nome: string) => (nome === 'Caio' ? { texto: 'Fechou, Caio tá confirmado', mudou: true } : { texto: 'Não achei "Cayo". Você quis dizer Caio?', mudou: false }));
    const c2 = novo({ mexerNaLista });
    await responder(pv('confirmar Cayo'), c2);
    expect((await responder(pv('sim', 1), c2))!.texto).toContain('Caio tá confirmado');
  });
  it('cadastro: pede a nota, aceita só o número e oferece pôr na lista', async () => {
    const c = novo({ cadastrar: vi.fn(async () => ({ texto: 'Cadastrei Zé com 2,5', mudou: true })) });
    expect((await responder(pv('cadastrar Zé'), c))!.texto).toContain('Qual a nota de Zé?');
    expect((await responder(pv('2,5', 1), c))!.texto).toContain('Quer que eu ponha Zé na lista de quarta?');
    expect(c.cadastrar).toHaveBeenCalledWith([{ nome: 'Zé', nota: 2.5 }], expect.any(Date));
    await responder(pv('pode', 2), c);
    expect(c.mexerNaLista).toHaveBeenCalledWith('adicionar', 'Zé', expect.any(Date));
  });
  it('ofereceu pôr 5 na lista: o "sim" põe os 5, numa mensagem só', async () => {
    const c = novo({
      cadastrar: vi.fn(async () => ({ texto: 'Cadastrei os 5', mudou: true })),
      mexerNaLista: vi.fn(async (_a: string, nome: string) => ({ texto: `Botei ${nome} na lista`, mudou: true })),
    });
    await responder(pv('cadastrar Zé - 3, Nando - 3, Tito - 2, Ugo - 3, Vava - 3,5'), c);
    vi.mocked(c.enviar).mockClear();
    const r = await responder(pv('sim', 1), c);
    expect(vi.mocked(c.mexerNaLista).mock.calls.map((x) => (x as unknown[])[1])).toEqual(['Zé', 'Nando', 'Tito', 'Ugo', 'Vava']);
    expect(r!.texto).not.toContain('Faço até 3');
    expect(c.enviar).toHaveBeenCalledTimes(1);
  });
  it('times vencidos: oferece sortear de novo', async () => {
    const c = novo({ proposta: { atual: proposta({ criadaEm: t('2026-11-10T10:00:00') }) } });
    expect((await responder(pv('sim'), c))!.texto).toContain('Quer que eu sorteie de novo?');
    await responder(pv('bora', 1), c);
    expect(c.propor).toHaveBeenCalled();
  });
});

describe('responder o que ficou no grupo', () => {
  const AGORA = t('2026-11-10T15:40:00');
  const com = (over: Partial<ContextoDaResposta> = {}) => {
    const grupoRecente = new GrupoRecente();
    grupoRecente.ouviu({ id: 'A', quem: 'Gabriel', texto: 'Bald, quem falta?', quando: t('2026-11-10T15:00:00'), comEle: true }, AGORA);
    const c = ctx({ grupoRecente, anunciarNoGrupo: vi.fn(async () => undefined), ...over });
    const m = msg('responde quem falou contigo', { privado: true, mencionaORobo: false, remetenteTelefone: ADMIN, grupoId: 'p@s', quando: AGORA });
    const f = (nome: string) => ferramentasDoOrganizador(m, c).find((x) => x.nome === nome)!;
    return { c, f, grupoRecente };
  };
  it('mostra o que ficou sem resposta e manda a resposta no grupo', async () => {
    const { c, f, grupoRecente } = com();
    expect(await f('ver_ultimas_do_grupo').executar({})).toMatchObject({ sem_resposta: [{ n: 1, quem: 'Gabriel', hora: '15:00', texto: 'Bald, quem falta?' }] });
    expect(await f('responder_no_grupo').executar({ numeros: '1', texto: 'Gabriel, falta só o Caio' })).toBe('Respondi lá no grupo');
    expect(c.anunciarNoGrupo).toHaveBeenCalledWith('Gabriel, falta só o Caio');
    expect(grupoRecente.semResposta(AGORA)).toEqual([]);
  });
  it('quem cuida dos mensalistas vê antes; a resposta pode falar de mensalista', async () => {
    const executar = vi.fn(async () => ['Envio no grupo: "Gabriel, os mensalistas são 13", certo?']);
    const { c, f } = com({ mensalistas: { gestor: () => ({ indice: 0, nome: 'Pepe' }), conversa: { executar } } as never });
    expect(await f('responder_no_grupo').executar({ numeros: '1', texto: 'Gabriel, os mensalistas são 13' })).toMatchObject({ texto: expect.stringContaining('certo?') });
    expect(executar).toHaveBeenCalledTimes(1);
    expect(c.anunciarNoGrupo).not.toHaveBeenCalled();
  });
  it('recusa número que não existe, texto demais e, se não sair, a pergunta volta', async () => {
    const { f } = com();
    await expect(f('responder_no_grupo').executar({ numeros: '9', texto: 'oi' })).rejects.toThrow('nenhuma dessas falas');
    await expect(f('responder_no_grupo').executar({ numeros: '1', texto: Array(6).fill('a').join('\n\n') })).rejects.toThrow('no máximo 5');
    const falha = com({ anunciarNoGrupo: vi.fn(async () => Promise.reject(new Error('fora'))) });
    await expect(falha.f('responder_no_grupo').executar({ numeros: '1', texto: 'oi' })).rejects.toThrow('Não consegui mandar');
    expect(falha.grupoRecente.semResposta(AGORA)).toHaveLength(1);
  });
  it('no grupo, essas ferramentas não existem', () => {
    const { c } = com();
    expect(ferramentasDeAcao(msg('oi'), c, { entrouOuConfirmou: false }).map((x) => x.nome)).not.toContain('responder_no_grupo');
  });
});

describe('recado a outro organizador', () => {
  const recado = () => ({ achar: vi.fn((n: string) => (/pepe/i.test(n) ? 'Pepe' : null)), mandar: vi.fn(async () => undefined) });
  const priv = (texto: string) => msg(texto, { privado: true, mencionaORobo: false, remetenteTelefone: ADMIN, grupoId: 'p@s' });
  it('mostra o texto, e só manda com o "certo"', async () => {
    const r = recado();
    const c = ctx({ memoria: new ConversasPrivadas(), recadoAoOrganizador: r });
    const f = ferramentasDoOrganizador(priv('fala pro pepe'), c).find((x) => x.nome === 'mandar_recado_a_organizador')!;
    expect(await f.executar({ para: 'pepe', texto: 'Pepe, agora eu cuido dos mensalistas\n\nPode me usar' })).toMatchObject({ texto: 'Mando isso pro Pepe: "Pepe, agora eu cuido dos mensalistas / Pode me usar", certo?' });
    expect(r.mandar).not.toHaveBeenCalled();
    expect((await responder(priv('certo'), c))!.texto).toBe('Mandei pro Pepe');
    expect(r.mandar).toHaveBeenCalledWith('Pepe', ADMIN, ['Pepe, agora eu cuido dos mensalistas', 'Pode me usar']);
  });
  it('"não" larga; quem não é organizador não recebe; recado comprido não vai', async () => {
    const r = recado();
    const c = ctx({ memoria: new ConversasPrivadas(), recadoAoOrganizador: r });
    const f = ferramentasDoOrganizador(priv('x'), c).find((x) => x.nome === 'mandar_recado_a_organizador')!;
    await expect(f.executar({ para: 'Gabriel', texto: 'oi' })).rejects.toThrow('não é um deles');
    await expect(f.executar({ para: 'Pepe', texto: 'a'.repeat(401) })).rejects.toThrow('resuma');
    await expect(f.executar({ para: 'Pepe', texto: 'a\n\nb\n\nc\n\nd' })).rejects.toThrow('3 mensagens');
    await f.executar({ para: 'Pepe', texto: 'oi' });
    expect((await responder(priv('não'), c))!.texto).toBe('Beleza, deixei como tá');
    expect(r.mandar).not.toHaveBeenCalled();
  });
  it.each(['Sim, pode enviar', 'manda aí', 'sim, pode mandar pro Pepe', 'isso, manda'])('"%s" também manda (01/12)', async (t) => {
    const r = recado();
    const c = ctx({ memoria: new ConversasPrivadas(), recadoAoOrganizador: r });
    await ferramentasDoOrganizador(priv('x'), c).find((x) => x.nome === 'mandar_recado_a_organizador')!.executar({ para: 'Pepe', texto: 'oi' });
    expect((await responder(priv(t), c))!.texto).toBe('Mandei pro Pepe');
    expect(c.perguntar).not.toHaveBeenCalled();
  });
  it('o que não é um sim claro vai à IA, que pode confirmar uma vez; "sim, mas" não manda sozinho', async () => {
    const r = recado();
    let confirmou: unknown[] = [];
    const c = ctx({ memoria: new ConversasPrivadas(), recadoAoOrganizador: r, perguntar: vi.fn(async (_t: string, o: { acoes: ReturnType<typeof ferramentasDeAcao> }) => {
      const f = o.acoes.find((x) => x.nome === 'confirmar_recado')!;
      confirmou = [await f.executar({}), await f.executar({}).catch((e: Error) => e.message)];
      return 'ok';
    }) });
    const propor = () => ferramentasDoOrganizador(priv('x'), c).find((x) => x.nome === 'mandar_recado_a_organizador')!.executar({ para: 'Pepe', texto: 'oi' });
    await propor();
    expect(r.mandar).not.toHaveBeenCalled();
    await responder(priv('pô, por mim tá massa, solta'), c);
    expect(confirmou[0]).toMatchObject({ texto: 'Mandei pro Pepe' });
    expect(confirmou[1]).toContain('Nada foi mandado');
    expect(r.mandar).toHaveBeenCalledTimes(1);
    const sem = ferramentasDoOrganizador(priv('oi'), c).find((x) => x.nome === 'confirmar_recado')!;
    await expect(sem.executar({})).rejects.toThrow('Nada foi mandado');
  });
  it('a IA não manda o recado que acabou de criar, nem com um "não" na frase', async () => {
    const r = recado();
    const c = ctx({ memoria: new ConversasPrivadas(), recadoAoOrganizador: r });
    const usar = (m: ReturnType<typeof priv>, nome: string, args = {}) => ferramentasDoOrganizador(m, c).find((x) => x.nome === nome)!.executar(args);
    const m = priv('fala pro pepe');
    await usar(m, 'mandar_recado_a_organizador', { para: 'Pepe', texto: 'oi' });
    await expect(usar(m, 'confirmar_recado')).rejects.toThrow('Nada foi mandado');
    await expect(usar(m, 'mandar_recado_a_organizador', { para: 'Pepe', texto: 'oi!' })).rejects.toThrow('nesta resposta');
    await expect(usar(priv('sim, mas não manda ainda'), 'confirmar_recado')).rejects.toThrow('não disse para mandar');
    await expect(usar(priv('massa'), 'mandar_recado_a_organizador', { para: 'Pepe', texto: 'oi' })).rejects.toThrow('já foi mostrado');
    expect(r.mandar).not.toHaveBeenCalled();
    // Outro assunto no meio: o recado continua valendo para a IA.
    await responder(priv('fila'), c);
    // O "certo" solto pode ser para a outra pergunta.
    await expect(usar(priv('certo'), 'confirmar_recado')).rejects.toThrow('outra coisa');
    expect(await usar(priv('pode mandar o recado'), 'confirmar_recado')).toMatchObject({ texto: 'Mandei pro Pepe' });
    await expect(usar(priv('manda'), 'confirmar_recado')).rejects.toThrow('Nada foi mandado');
    expect(r.mandar).toHaveBeenCalledTimes(1);
  });
  it('recusado ou vencido, o recado não sai mais', async () => {
    const r = recado();
    const c = ctx({ memoria: new ConversasPrivadas(), recadoAoOrganizador: r });
    const usar = (m: ReturnType<typeof priv>, nome: string, args = {}) => ferramentasDoOrganizador(m, c).find((x) => x.nome === nome)!.executar(args);
    const m = priv('fala pro pepe');
    await usar(m, 'mandar_recado_a_organizador', { para: 'Pepe', texto: 'oi' });
    await responder(priv('não manda não'), c);
    await expect(usar(priv('manda'), 'confirmar_recado')).rejects.toThrow('Nada foi mandado');
    await usar(m, 'mandar_recado_a_organizador', { para: 'Pepe', texto: 'oi' });
    const tarde = { ...priv('manda'), quando: new Date(m.quando.getTime() + 16 * 60_000) };
    await expect(usar(tarde, 'confirmar_recado')).rejects.toThrow('Nada foi mandado');
    expect(r.mandar).not.toHaveBeenCalled();
  });
  it('texto que acabou de sair: avisa em vez de ficar mudo', async () => {
    const enviar = vi.fn().mockRejectedValueOnce(new Error('zapgate recusou (duplicate_content): o mesmo texto acabou de ir para esta conversa')).mockResolvedValue(undefined);
    const c = ctx({ enviar });
    expect((await responder(priv('fila'), c))!.texto).toBe(TEXTO_JA_MANDEI);
    expect(enviar).toHaveBeenLastCalledWith(TEXTO_JA_MANDEI);
    const grupo = ctx({ enviar: vi.fn().mockRejectedValue(new Error('zapgate recusou (duplicate_content)')) });
    expect(await responder(msg('fila'), grupo)).toBeNull();
    expect(grupo.enviar).toHaveBeenCalledTimes(1);
  });
  it('no grupo não existe', () => {
    expect(ferramentasDeAcao(msg('oi'), ctx({ recadoAoOrganizador: recado() }), { entrouOuConfirmou: false }).map((x) => x.nome)).not.toContain('mandar_recado_a_organizador');
  });
});

it('pedir ajuda com uma pergunta de mensalidade no ar não puxa o assunto de volta', async () => {
  const conversa = { tratar: vi.fn(async () => null), quantasPerguntas: () => 0, respondeu: vi.fn(), retomar: vi.fn(async () => 'E a mensalidade de dezembro, posso abrir?'), retomou: vi.fn(), textoDaPergunta: vi.fn(async () => null), mexeuNaLista: vi.fn() };
  const c = ctx({ memoria: new ConversasPrivadas(), mensalistas: { gestor: () => ({ indice: 0, nome: 'Pepe' }), conversa } as never });
  const priv = (texto: string) => msg(texto, { privado: true, mencionaORobo: false, remetenteTelefone: ADMIN, grupoId: 'p@s' });
  await responder(priv('ajuda'), c);
  expect(conversa.retomar).not.toHaveBeenCalled();
  await responder(priv('fila'), c);
  expect(conversa.retomar).toHaveBeenCalledTimes(1);
});

describe('lista editada no lugar', () => {
  const entrou = () => ({ mexerNaLista: vi.fn(async () => ({ texto: 'Ana confirmado', mudou: true, mudanca: { peladaId: 1, jogadorId: 1, nome: 'Ana', antes: null } })) });
  const textos = (c: ReturnType<typeof ctx>) => (c.enviar as unknown as { mock: { calls: [string][] } }).mock.calls.map((x) => x[0]);
  it('quem confirma não faz a lista ir de novo', async () => {
    const editarLista = vi.fn(async () => true);
    const c = ctx({ ...(entrou() as never as object), editarLista });
    const r = await responder(msg('confirmar Ana'), c);
    expect(editarLista).toHaveBeenCalledTimes(1);
    expect(textos(c).join()).toContain('Ana confirmado');
    expect(textos(c).join()).not.toContain('Interessados pra diarista');
    expect(r!.ehListaCompleta).toBe(true);
  });
  it('sem dar para editar, ou pedindo a lista, ela vai', async () => {
    const c = ctx({ ...(entrou() as never as object), editarLista: vi.fn(async () => false) });
    await responder(msg('confirmar Ana'), c);
    expect(textos(c).join()).toContain('Interessados pra diarista');
    const editarLista = vi.fn(async () => true);
    const pede = ctx({ editarLista });
    await responder(msg('lista'), pede);
    expect(editarLista).not.toHaveBeenCalled();
    expect(textos(pede).join()).toContain('Interessados pra diarista');
  });
});

describe('grupo da pelada: mensalistas e sigilo', () => {
  const conversa = (over = {}) => ({ querSairPeloNome: vi.fn(async (n: string) => `Beleza ${n}`), ...over });
  const com = (over: Parameters<typeof ctx>[0] = {}, k = conversa()) => ({ k, c: ctx({ mensalistas: { gestor: () => null, conversa: k } as never, ...over }) });
  it('"remove Fulano dos mensalistas" nunca mexe na lista de presença', async () => {
    const { k, c } = com();
    for (const [texto, nome] of [['remove Rodrigo dos mensalistas', 'Rodrigo'], ['me tira dos mensalistas', 'Rodrigo'], ['não quero mais ser mensalista', 'Rodrigo']] as const) {
      k.querSairPeloNome.mockClear();
      await responder(msg(texto, { remetenteNome: 'Rodrigo' }), c);
      expect(k.querSairPeloNome).toHaveBeenCalledWith(nome, null, expect.any(Date), null);
    }
    expect(c.mexerNaLista).not.toHaveBeenCalled();
    expect(c.perguntar).not.toHaveBeenCalled();
  });
  it('de outra pessoa: só os organizadores; o organizador vira pedido', async () => {
    const { k, c } = com();
    expect((await responder(msg('tira o Caio dos mensalistas', { remetenteNome: 'Rodrigo' }), c))!.texto).toBe(TEXTO_SO_ORGANIZADOR_TIRA);
    expect(k.querSairPeloNome).not.toHaveBeenCalled();
    await responder(msg('tira o Caio dos mensalistas', { remetenteNome: 'Ana', remetenteTelefone: ADMIN }), c);
    expect(k.querSairPeloNome).toHaveBeenCalledWith('caio', null, expect.any(Date), expect.any(String));
  });
  it('a ferramenta da lista recusa quando a pessoa falou dos mensalistas', async () => {
    const c = ctx();
    const f = (t: string) => ferramentasDeAcao(msg(t), c, { entrouOuConfirmou: false }).find((x) => x.nome === 'remover_jogador')!;
    await expect(f('some com o Rodrigo dos mensalistas').executar({ nome: 'Rodrigo' })).rejects.toThrow('falou dos mensalistas');
    await f('tira o Rodrigo dos mensalistas e da lista de quarta').executar({ nome: 'Rodrigo' });
  });
  it('a IA dizer que mexeu nos mensalistas sem mexer não sai', async () => {
    const { c } = com({ perguntar: vi.fn(async () => ['Tu quer sair de qual lista?', 'Dos mensalistas já tinha tirado antes']) as never });
    expect((await responder(msg('tira Rodrigo dessa lista aí'), c))!.texto).toBe('Tu quer sair de qual lista?');
    const so = com({ perguntar: vi.fn(async () => ['Tirei tu dos mensalistas']) as never });
    expect((await responder(msg('e aí mano'), so.c))!.texto).toBe(TEXTO_NAO_MEXI);
  });
  it.each(['quantas vezes tu sorteou?', 'o que os adm combinaram', 'qual a nota do Caio?', 'cadê a máfia'])('"%s" é desconversado sem passar pela IA', async (t) => {
    const { c } = com({ sigilo: true });
    expect((await responder(msg(t), c))!.texto).toBe(DESCONVERSAS[0]);
    expect(c.perguntar).not.toHaveBeenCalled();
  });
  it('com grupo de organização: no grupo da pelada não se sorteia, não se vota e a IA não tem a ferramenta', async () => {
    const proposta = { atual: { origem: 'sorteio', texto: 'SEGREDO', blocos: 'SEGREDO', quemPropos: ADMIN, quemProposNome: 'Ana', votos: [], criadoEm: new Date(), peladaId: 1 } as never };
    let nomes: string[] = [];
    const c = ctx({ sigilo: true, proposta, perguntar: vi.fn(async (_t: string, o: { acoes: { nome: string }[] }) => { nomes = o.acoes.map((a) => a.nome); return 'beleza'; }) as never });
    await responder(msg('sortear', { remetenteTelefone: ADMIN }), c);
    expect(c.propor).not.toHaveBeenCalled();
    await responder(msg('sim', { remetenteTelefone: ADMIN, respondeAoRobo: true, citou: 'oi' }), c);
    expect(c.salvar).not.toHaveBeenCalled();
    expect(nomes).not.toContain('pedir_sorteio');
    for (const proibida of ['ver_notas', 'trocar_nos_times', 'confirmar_times', 'ver_ultimas_do_grupo', 'mandar_recado_a_organizador']) expect(nomes).not.toContain(proibida);
  });
  it('pergunta dos times: uma resposta só enquanto não são públicos; públicos, segue normal', async () => {
    const segredo = ctx({ sigilo: true, consultar: vi.fn(async () => 'Ainda não sorteamos os times') as never });
    expect((await responder(msg('o sorteio já saiu?'), segredo))!.texto).toBe(TEXTO_TIMES_DEPOIS);
    expect(segredo.perguntar).not.toHaveBeenCalled();
    const publico = ctx({ sigilo: true, consultar: vi.fn(async () => 'Os times de hoje') as never });
    await responder(msg('o sorteio já saiu?'), publico);
    expect(publico.perguntar).toHaveBeenCalled();
    const solta = ctx({ sigilo: true, consultar: vi.fn(async () => 'Ainda não sorteamos os times') as never, perguntar: vi.fn(async () => ['Oi Zé', 'Não tem sorteio salvo']) as never });
    expect((await responder(msg('e aí mano, conta as novas'), solta))!.texto).toBe(`Oi Zé\n\n${TEXTO_TIMES_DEPOIS}`);
  });
  it('"times" responde o mesmo com e sem proposta em andamento', async () => {
    const sem = ctx({ sigilo: true, consultar: vi.fn(async () => 'Ainda não sorteamos os times') as never });
    const comAnuncio = ctx({ sigilo: true, anuncio: { atual: { texto: 'SEGREDO', quemPropos: ADMIN, quemProposNome: 'Ana', peladaId: 1, criadoEm: new Date() } as never } });
    const a = (await responder(msg('times'), sem))!.texto;
    const b = (await responder(msg('times'), comAnuncio))!.texto;
    expect(a).toBe(b);
    expect(a).not.toContain('SEGREDO');
  });
  it('a conversa da organização nunca entra no contexto do grupo', async () => {
    const memoria = new ConversasPrivadas();
    memoria.registrarRobo('organizacao', ['SEGREDO da org'], msg('x').quando);
    memoria.registrar('organizacao', 'Ana: SEGREDO', 'ok', msg('x').quando);
    const perguntar = vi.fn(async () => 'oi');
    await responder(msg('e aí, tudo certo'), ctx({ memoria, perguntar: perguntar as never }));
    expect(JSON.stringify(perguntar.mock.calls)).not.toContain('SEGREDO');
  });
  it('aviso ao grupo que conta o que não foi pedido é recusado', async () => {
    const c = ctx({});
    const m = msg('avisa que o jogo é 20h30', { privado: true, org: true, remetenteTelefone: ADMIN, grupoId: 'o@g.us' });
    const f = ferramentasDoOrganizador(m, c).find((x) => x.nome === 'mandar_aviso_no_grupo')!;
    await expect(f.executar({ texto: 'Jogo 20h30, e o sorteio foi refeito 4 vezes' })).rejects.toThrow('só dos organizadores');
    expect(c.anunciarNoGrupo).not.toHaveBeenCalled();
  });
});

describe('grupo de organização no responder', () => {
  const naOrg = (texto: string, nome: string, tel = ADMIN) => msg(texto, { privado: true, org: true, mencionaORobo: false, remetenteTelefone: tel, remetenteNome: nome, grupoId: 'o@g.us' });
  it('a IA perguntou "quer que eu faça assim?": o "sim" e o "cadastre" sem nome seguem com ela', async () => {
    for (const resposta of ['Sim', 'Cadastre']) {
      const memoria = new ConversasPrivadas();
      memoria.registrar('organizacao', 'Ana: troca o nome do Zé por Zé Lima', 'Não consigo renomear\nPosso cadastrar um *Zé Lima* novo com a nota 3. Quer que eu faça assim?', msg('x').quando);
      const perguntar = vi.fn(async () => 'Cadastrei Zé Lima com 3');
      const r = await responder(naOrg(resposta, 'Ana'), ctx({ memoria, perguntar: perguntar as never }));
      expect(perguntar).toHaveBeenCalled();
      expect(r!.texto).not.toContain('Não tem nada esperando');
      expect(r!.texto).not.toBe(TEXTO_COMO_CADASTRAR);
    }
  });
  it('"troque o nome": a ferramenta mostra a troca sem mudar nada, e só o "sim" troca', async () => {
    const memoria = new ConversasPrivadas();
    const renomear = vi.fn(async (de: string, para: string, conferir: boolean) =>
      conferir ? { texto: `Troco o nome de *Zé* pra *${para}*, certo?`, mudou: false, nome: 'Zé' } : { texto: `Pronto, ${de} agora é ${para}`, mudou: true });
    const c = ctx({ memoria, renomear });
    const m = naOrg('Troque o nome de Zé por Zé Lima', 'Ana');
    const f = ferramentasDoOrganizador(m, c).find((x) => x.nome === 'renomear_jogador')!;
    const pronto = (await f.executar({ de: 'Zé', para: 'Zé Lima' })) as TextoPronto;
    expect(pronto.texto).toContain('certo?');
    expect(renomear).toHaveBeenCalledWith('Zé', 'Zé Lima', true, m.quando);
    expect(renomear).not.toHaveBeenCalledWith(expect.anything(), expect.anything(), false, expect.anything());
    const r = await responder(naOrg('sim', 'Ana'), c);
    expect(renomear).toHaveBeenLastCalledWith('Zé', 'Zé Lima', false, expect.anything());
    expect(r!.texto).toBe('Pronto, Zé agora é Zé Lima');
  });
  it('com times vencidos guardados, o "sim" é para a pergunta que a IA acabou de fazer', async () => {
    const vencida = { atual: proposta({ criadaEm: t('2026-11-10T10:00:00') }) };
    const memoria = new ConversasPrivadas();
    memoria.registrar('organizacao', 'Ana: e o Zé?', 'O Zé ainda não entrou. Ponho ele agora?', msg('x').quando);
    const perguntar = vi.fn(async () => 'Botei o Zé');
    const r = await responder(naOrg('Sim', 'Ana'), ctx({ memoria, proposta: vencida, perguntar: perguntar as never }));
    expect(perguntar).toHaveBeenCalled();
    expect(r!.texto).not.toContain('venceram');
  });
  it('com times ainda valendo, o "sim" continua sendo o voto', async () => {
    const memoria = new ConversasPrivadas();
    memoria.registrar('organizacao', 'Ana: e o Zé?', 'O Zé ainda não entrou. Ponho ele agora?', msg('x').quando);
    const perguntar = vi.fn(async () => 'oi');
    const r = await responder(naOrg('Sim', 'Ana'), ctx({ memoria, proposta: { atual: proposta({ criadaEm: t('2026-11-10T15:30:00') }) }, perguntar: perguntar as never }));
    expect(perguntar).not.toHaveBeenCalled();
    expect(r!.texto).toContain('falta 1 confirmar');
  });
  it('sem pergunta da IA no ar, o "sim" solto continua dizendo que não tem nada esperando', async () => {
    const perguntar = vi.fn(async () => 'oi');
    const r = await responder(naOrg('Sim', 'Ana'), ctx({ memoria: new ConversasPrivadas(), perguntar: perguntar as never }));
    expect(perguntar).not.toHaveBeenCalled();
    expect(r!.texto).toContain('Não tem nada esperando');
  });
  it('o histórico é um só, com o nome de quem falou; o do privado é outro', async () => {
    const memoria = new ConversasPrivadas();
    const vistos: unknown[] = [];
    const c = ctx({ memoria, admins: [ADMIN, '5583922220000'], perguntar: vi.fn(async (_t: string, o: { historico?: unknown; org?: boolean }) => { vistos.push(o); return 'ok'; }) as never });
    await responder(naOrg('como tá a resenha hoje mano', 'Ana'), c);
    await responder(naOrg('e aí mano, me conta', 'Bia', '5583922220000'), c);
    expect(JSON.stringify(vistos[1])).toContain('Ana: como tá a resenha');
    expect((vistos[1] as { org?: boolean }).org).toBe(true);
    await responder({ ...naOrg('e no privado, mano', 'Ana'), org: undefined, grupoId: 'p@s' }, c);
    expect(JSON.stringify(vistos[2])).not.toContain('resenha hoje');
  });
  it('o fio é do grupo: um pergunta e o outro responde; o privado não pega', async () => {
    const memoria = new ConversasPrivadas();
    const mandar = vi.fn(async () => undefined);
    const c = ctx({ memoria, admins: [ADMIN, '5583922220000'], recadoAoOrganizador: { achar: () => 'Pepe', mandar } });
    await ferramentasDoOrganizador(naOrg('fala pro pepe', 'Ana'), c).find((x) => x.nome === 'mandar_recado_a_organizador')!.executar({ para: 'Pepe', texto: 'oi' });
    await responder({ ...naOrg('certo', 'Ana'), org: undefined, grupoId: 'p@s' }, c);
    expect(mandar).not.toHaveBeenCalled();
    expect((await responder(naOrg('certo', 'Bia', '5583922220000'), c))!.texto).toBe('Mandei pro Pepe');
  });
  it('mudança na lista pelo privado é contada no grupo; pelo grupo, não', async () => {
    const contarNaOrg = vi.fn();
    const c = ctx({ memoria: new ConversasPrivadas(), contarNaOrg, mexerNaLista: vi.fn(async () => ({ texto: 'Caio tá dentro', mudou: true, mudanca: { peladaId: 1, jogadorId: 1, nome: 'Caio', antes: null } })) as never });
    await responder({ ...naOrg('confirmar Caio', 'Ana'), org: undefined, grupoId: 'p@s' }, c);
    expect(contarNaOrg).toHaveBeenCalledTimes(1);
    expect(contarNaOrg.mock.calls[0][0]).toMatch(/^Ana mexeu na lista pelo privado: Caio tá dentro/);
    await responder(naOrg('confirmar Caio', 'Ana'), c);
    expect(contarNaOrg).toHaveBeenCalledTimes(1);
  });
});

describe('o que ficou sem resposta vai para a auto-revisão', () => {
  it('resposta recusada e resposta ao robô ignorada contam; a que saiu, não', async () => {
    const ficouSem = vi.fn();
    await responder(msg('fila'), ctx({ ficouSem, enviar: vi.fn().mockRejectedValue(new Error('zapgate recusou (recipient_not_allowed)')) }));
    expect(ficouSem).toHaveBeenCalledWith(expect.stringContaining('recipient_not_allowed'));
    ficouSem.mockClear();
    await responder({ ...msg('valeu'), mencionaORobo: false, respondeAoRobo: true }, ctx({ ficouSem }));
    expect(ficouSem).toHaveBeenCalledWith(expect.stringContaining('ignorada'));
    ficouSem.mockClear();
    await responder(msg('fila'), ctx({ ficouSem }));
    expect(ficouSem).not.toHaveBeenCalled();
  });
});

describe('histórico das diárias, para os organizadores', () => {
  const diarias = () => ({
    pelada: vi.fn(async (data: string | null) => (data === '2026-11-25' || data === null ? 'Da pelada de 25/11 pagaram Ana\n\nFalta Bia' : null)),
    dividas: vi.fn(async () => '25/11: Bia'),
    cobrancaNoGrupo: vi.fn(async (data: string | null) => (data === '2026-11-18' ? { data, partes: null } : { data: data ?? '2026-11-25', partes: ['Bia, ficou a diária de 25/11', 'R$ 12,00 no Pix chave@pix', 'Manda o comprovante aqui quando pagar'] })),
    perdoar: vi.fn(async () => 'Pronto, Bia não deve mais a diária de 25/11'),
    liberar: vi.fn(async () => 'Beleza, Bia pode entrar na lista, mas continua devendo a diária de 25/11'),
  });
  const priv = (texto: string) => msg(texto, { privado: true, mencionaORobo: false, remetenteTelefone: ADMIN, grupoId: 'p@s', quando: new Date('2026-12-07T10:00:00-03:00') });
  const usar = async (c: ReturnType<typeof ctx>, nome: string, args = {}) => ferramentasDoOrganizador(priv('x'), c).find((f) => f.nome === nome)!.executar(args);
  it('uma pelada passada, quem deve, e sem registro diz que não tem', async () => {
    const d = diarias();
    const c = ctx({ diarias: d });
    expect(await usar(c, 'diaristas_de_uma_pelada', { data: '25/11' })).toMatchObject({ texto: 'Da pelada de 25/11 pagaram Ana\n\nFalta Bia' });
    expect(await usar(c, 'diaristas_de_uma_pelada', { data: '11/11' })).toContain('Não tenho essa pelada guardada');
    expect(await usar(c, 'quem_deve_diaria')).toMatchObject({ texto: '25/11: Bia' });
  });
  it('sem cobrança aberta, ver os pagamentos mostra a última pelada guardada', async () => {
    const c = ctx({ diarias: diarias(), pix: { situacao: () => null, marcar: () => '' } });
    expect(await usar(c, 'ver_pagamentos_do_pix')).toMatchObject({ texto: expect.stringContaining('Da pelada de 25/11') });
  });
  it('cobrar no grupo mostra o texto e só manda com o "certo"', async () => {
    const anunciarPartesNoGrupo = vi.fn(async () => undefined);
    const cobrado = vi.fn(async () => undefined);
    const c = ctx({ diarias: { ...diarias(), cobrado }, memoria: new ConversasPrivadas(), anunciarPartesNoGrupo });
    expect(await usar(c, 'cobrar_diarias_no_grupo', {})).toMatchObject({ texto: 'Mando isso no grupo: "Bia, ficou a diária de 25/11 / R$ 12,00 no Pix chave@pix / Manda o comprovante aqui quando pagar", certo?' });
    expect(anunciarPartesNoGrupo).not.toHaveBeenCalled();
    expect((await responder(priv('certo'), c))!.texto).toBe('Mandei no grupo');
    expect(anunciarPartesNoGrupo).toHaveBeenCalledWith(['Bia, ficou a diária de 25/11', 'R$ 12,00 no Pix chave@pix', 'Manda o comprovante aqui quando pagar']);
    // Fica marcado: o lembrete da noite e o diário não repetem a cobrança.
    expect(cobrado).toHaveBeenCalledWith('2026-11-25', expect.any(Date));
    expect(await usar(c, 'cobrar_diarias_no_grupo', { data: '18/11' })).toMatchObject({ texto: 'Da pelada de 18/11 todo mundo pagou' });
  });
  it('"não" não manda; perdoar e liberar pedem o nome', async () => {
    const anunciarPartesNoGrupo = vi.fn(async () => undefined);
    const c = ctx({ diarias: diarias(), memoria: new ConversasPrivadas(), anunciarPartesNoGrupo });
    await usar(c, 'cobrar_diarias_no_grupo', {});
    expect((await responder(priv('não'), c))!.texto).toBe('Beleza, deixei como tá');
    expect(anunciarPartesNoGrupo).not.toHaveBeenCalled();
    await expect(usar(c, 'perdoar_diaria', {})).rejects.toThrow('Faltou o nome');
    expect(await usar(c, 'liberar_quem_deve_diaria', { nome: 'Bia' })).toMatchObject({ texto: expect.stringContaining('pode entrar na lista') });
  });
  it('perdoar já é a resposta inteira: a fala da IA que repete ("Feito, a Bia não deve mais...") não sai junto', async () => {
    const c = ctx({ diarias: diarias() });
    expect(await usar(c, 'perdoar_diaria', { nome: 'Bia' })).toMatchObject({ texto: 'Pronto, Bia não deve mais a diária de 25/11', semFala: true });
  });
  it('"quem tá devendo diária?" responde sem a IA; no grupo da pelada as ferramentas não existem', async () => {
    const c = ctx({ diarias: diarias() });
    expect((await responder(priv('quem tá devendo diária?'), c))!.texto).toBe('25/11: Bia');
    expect(c.perguntar).not.toHaveBeenCalled();
    expect(ferramentasDeAcao(msg('oi'), c, { entrouOuConfirmou: false }).map((f) => f.nome)).not.toContain('cobrar_diarias_no_grupo');
  });
  it('marcar o Pix espera o histórico (diária antiga)', async () => {
    const c = ctx({ pix: { situacao: () => null, marcar: async () => 'Marquei Bia na diária de 25/11' } });
    expect(await usar(c, 'marcar_pagamento_do_pix', { nome: 'Bia' })).toMatchObject({ texto: 'Marquei Bia na diária de 25/11' });
  });
});

it('a cobrança de quem deve diária sai como está, sem a IA reescrever (e inventar o Pix)', async () => {
  const texto = 'Bia ainda tá com a diária de 25/11 em aberto (R$ 12)\n\nÉ só mandar no Pix chave@pix e mandar o comprovante aqui, que entra na lista';
  const c = ctx({ mexerNaLista: vi.fn(async () => ({ texto, mudou: false, pronto: true })) });
  const f = ferramentasDeAcao(msg('Bald, me bota na lista', { remetenteNome: 'Bia' }), c, { entrouOuConfirmou: false }).find((x) => x.nome === 'adicionar_jogador')!;
  expect(await f.executar({ nome: 'eu' })).toMatchObject({ texto, semFala: true });
});

describe('sugestão para a próxima revisão', () => {
  const priv = (texto: string) => msg(texto, { privado: true, mencionaORobo: false, remetenteTelefone: ADMIN, grupoId: 'p@s' });
  it('guarda na hora, com as palavras de quem pediu, e mostra o que entendeu (02/12)', async () => {
    const guardarSugestao = vi.fn(async () => undefined);
    const c = ctx({ memoria: new ConversasPrivadas(), guardarSugestao });
    const f = ferramentasDoOrganizador(priv('feedback: quando confirma alguem ele envia duas mensagens'), c).find((x) => x.nome === 'anotar_sugestao')!;
    const r = await f.executar({ entendi: 'Entendi que ao confirmar alguém eu mando uma mensagem só.' });
    expect(r).toMatchObject({ texto: expect.stringContaining('Anotei pra próxima revisão') });
    expect(guardarSugestao).toHaveBeenCalledWith(
      'Entendi que ao confirmar alguém eu mando uma mensagem só.\n(palavras de quem pediu: "feedback: quando confirma alguem ele envia duas mensagens")',
      expect.any(String),
      expect.any(Date),
    );
  });
  it('a correção vira outra sugestão guardada, sem pergunta no meio', async () => {
    const guardarSugestao = vi.fn(async () => undefined);
    const c = ctx({ memoria: new ConversasPrivadas(), guardarSugestao });
    const f = ferramentasDoOrganizador(priv('Errado, voce deve mandar a lista mas sem mensagens duplicadas'), c).find((x) => x.nome === 'anotar_sugestao')!;
    await f.executar({ entendi: 'Entendi que ao confirmar eu mando a lista, sem repetir a confirmação.' });
    expect(guardarSugestao).toHaveBeenCalledTimes(1);
    expect((guardarSugestao.mock.calls[0] as unknown[])[0]).toContain('palavras de quem pediu: "Errado, voce deve mandar a lista');
  });
  it('texto curto demais não vai; banco fora avisa; sem revisão, não existe', async () => {
    const guardarSugestao = vi.fn(async () => undefined);
    const c = ctx({ memoria: new ConversasPrivadas(), guardarSugestao });
    const f = ferramentasDoOrganizador(priv('x'), c).find((x) => x.nome === 'anotar_sugestao')!;
    await expect(f.executar({ entendi: 'cobrar' })).rejects.toThrow('1 ou 2 frases');
    expect(guardarSugestao).not.toHaveBeenCalled();
    const quebrado = ctx({ memoria: new ConversasPrivadas(), guardarSugestao: vi.fn(async () => { throw new Error('banco fora'); }) });
    const g = ferramentasDoOrganizador(priv('x'), quebrado).find((x) => x.nome === 'anotar_sugestao')!;
    await expect(g.executar({ entendi: 'Entendi que eu devo guardar quem jogou de diarista.' })).rejects.toThrow('Não consegui anotar');
    expect(ferramentasDoOrganizador(priv('x'), ctx({})).map((x) => x.nome)).not.toContain('anotar_sugestao');
  });
});
