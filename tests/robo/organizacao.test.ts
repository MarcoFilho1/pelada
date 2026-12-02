import { describe, expect, it, vi } from 'vitest';
import { Contadores } from '@/robo/contadores';
import { ConversaDaOrg, GrupoDeOrganizacao, pedidoNaOrg, PROCURAR_A_CADA_MS, respondeAPergunta, TENTAR_DE_NOVO_MS, VALIDADE_DA_PERGUNTA_MS } from '@/robo/organizacao';
import type { MensagemRecebida } from '@/robo/responder';
import { lerEventoDoZapGate } from '@/robo/whatsapp-zapgate';

const T = new Date('2026-12-01T15:00:00-03:00');
const mais = (ms: number) => new Date(T.getTime() + ms);
const g = (id: string) => ({ id, nome: 'Org Pelada 3.0', participantes: 4 });
const msg = (texto: string, over: Partial<MensagemRecebida> = {}): MensagemRecebida => ({ grupoId: 'o@g.us', remetenteTelefone: '5583911110000', remetenteNome: 'Ana', texto, mencionaORobo: false, respondeAoRobo: false, quando: T, privado: true, org: true, ...over });
const criar = (contadores = new Contadores()) => {
  const log = vi.fn();
  return { org: new GrupoDeOrganizacao('Org Pelada 3.0', contadores, log), log };
};

describe('GrupoDeOrganizacao', () => {
  it('acha o grupo só se for um, guarda e não troca depois', async () => {
    const c = new Contadores();
    const { org } = criar(c);
    expect(org.ativo(T)).toBe(false);
    await org.procurar(async () => [g('a@g.us'), g('b@g.us')], 'p@g.us', T);
    expect(org.id).toBeNull();
    await org.procurar(async () => [g('a@g.us')], 'p@g.us', mais(1000)); // ainda não é hora
    expect(org.id).toBeNull();
    await org.procurar(async () => [g('a@g.us')], 'p@g.us', mais(PROCURAR_A_CADA_MS));
    expect(org.id).toBe('a@g.us');
    const outro = vi.fn(async () => [g('z@g.us')]);
    await org.procurar(outro, 'p@g.us', mais(9 * PROCURAR_A_CADA_MS));
    expect(outro).not.toHaveBeenCalled();
    expect(criar(c).org.id).toBe('a@g.us');
  });
  it('o grupo da pelada nunca é o de organização; falha ao procurar fica no registro uma vez', async () => {
    const { org, log } = criar();
    await org.procurar(async () => [g('p@g.us')], 'p@g.us', T);
    expect(org.id).toBeNull();
    for (const i of [1, 2]) await org.procurar(async () => { throw new Error('rede'); }, 'p@g.us', mais(i * PROCURAR_A_CADA_MS));
    expect(log.mock.calls.filter(([l]) => l.includes('rede'))).toHaveLength(1);
  });
  it('sem liberação no ZapGate volta ao privado por um tempo, com uma linha só; outro erro é lançado', async () => {
    const c = new Contadores();
    c.gravar('grupoDeOrganizacao', 'a@g.us');
    const { org, log } = criar(c);
    const recusa = async () => { throw new Error('zapgate recusou (not_a_reply): x'); };
    expect(await org.mandar(recusa, T)).toBe(false);
    expect(org.ativo(mais(1000))).toBe(false);
    expect(await org.mandar(recusa, mais(TENTAR_DE_NOVO_MS))).toBe(false);
    expect(log).toHaveBeenCalledTimes(1);
    const livre = mais(3 * TENTAR_DE_NOVO_MS);
    expect(await org.mandar(async (id) => id, livre)).toBe(true);
    await expect(org.mandar(async () => { throw new Error('zapgate recusou (quiet_hours)'); }, livre)).rejects.toThrow('quiet_hours');
  });
});

describe('a mensagem é com o robô?', () => {
  const ver = (m: MensagemRecebida, pergunta: string | null = null) => pedidoNaOrg(m, { apelidos: ['Bald', 'Baldinho'], pergunta, nomes: ['Caio', 'Renan Lima'] });
  it('marcado, chamado ou respondido', () => {
    expect(ver(msg('quem falta', { mencionaORobo: true }))).toBe('quem falta');
    expect(ver(msg('Bald, quem falta'))).toBe('quem falta');
    expect(ver(msg('e o Caio?', { respondeAoRobo: true, citou: 'Falta Caio' }))).toBe('e o Caio?');
    expect(ver(msg('kkkk', { respondeAoRobo: true, citou: 'Falta Caio' }))).toBeNull();
    expect(ver(msg('sim', { respondeAoRobo: true, citou: 'Posso abrir?' }))).toBe('sim');
  });
  it('"pode mergear" e "decisão: …" são com ele, mesmo sem marcar (02/12)', () => {
    expect(ver(msg('Pode mergear'))).toBe('Pode mergear');
    expect(ver(msg('pode mergear.'))).toBe('pode mergear.');
    expect(ver(msg('decisão: pode sim'))).toBe('decisão: pode sim');
    expect(ver(msg('pode mergear o do Caio amanhã'))).toBeNull();
  });
  it('conversa entre as pessoas não é com ele', () => {
    for (const t of ['e aí, vamos jogar cedo?', 'acho que 44 tá bom', 'o Caio disse que paga sexta', 'kkkk', 'fala com ele', 'manda a lista pra mim']) expect([t, ver(msg(t), 'Posso abrir a cobrança?')]).toEqual([t, null]);
    expect(ver(msg('sim', { citaOutro: true }), 'Posso abrir?')).toBeNull();
    expect(ver(msg('sim'))).toBeNull();
  });
  it('votação dos times aberta: o "sim" que cita a marcação de outro organizador é voto (02/12)', () => {
    const votacao = 'Beleza, falta 1 confirmar aqui';
    expect(ver(msg('Sim', { citaOutro: true }), votacao)).toBe('Sim');
    expect(ver(msg('sim!', { citaOutro: true }), 'Gostou? Responde *sim* aqui, e vale quando mais um confirmar')).toBe('sim!');
    expect(ver(msg('não', { citaOutro: true }), votacao)).toBeNull();
    expect(ver(msg('sim, chego umas 20h lá', { citaOutro: true }), votacao)).toBeNull();
    expect(ver(msg('sim', { citaOutro: true }), 'Posso abrir?')).toBeNull();
  });
  it('responde ao que ele acabou de perguntar, e só ao que a pergunta pede', () => {
    expect(ver(msg('sim, pode mandar'), 'Posso abrir?')).not.toBeNull();
    expect(ver(msg('não'), 'Posso abrir?')).not.toBeNull();
    expect(ver(msg('pode, menos o Caio'), 'Posso abrir?')).not.toBeNull();
    expect(ver(msg('44'), 'Quanto é a mensalidade?')).not.toBeNull();
    expect(ver(msg('44'), 'Posso abrir?')).toBeNull();
    expect(ver(msg('até quarta dia 02/12'), 'Até quando o pessoal pode pagar?')).not.toBeNull();
    expect(ver(msg('quarta'), 'Posso abrir?')).toBeNull();
    expect(ver(msg('é do Caio'), 'De quem é? Se não for mensalidade, responde ignora')).not.toBeNull();
    expect(ver(msg('Renan'), 'De quem é?')).not.toBeNull();
    expect(ver(msg('Fulano'), 'De quem é?')).toBeNull();
    expect(respondeAPergunta('segura', 'Solto a lista agora ou espero?', T)).toBe(true);
    expect(respondeAPergunta('sim?', 'Posso abrir?', T)).toBe(false);
  });
  it('a pergunta vale 10 minutos e acaba quando ele diz outra coisa ou as pessoas perguntam entre si', () => {
    const c = new ConversaDaOrg();
    c.disse(['Da mensalidade falta Caio', 'Quer que eu lembre no grupo?'], T);
    expect(c.aberta(mais(1000))).toContain('lembre');
    c.ouviu('boa');
    expect(c.aberta(mais(1000))).not.toBeNull();
    expect(c.aberta(mais(VALIDADE_DA_PERGUNTA_MS))).toBeNull();
    c.ouviu('tu vai quarta?');
    expect(c.aberta(mais(1000))).toBeNull();
    c.disse(['Beleza, falta 1 confirmar aqui'], T);
    expect(c.aberta(mais(1000))).not.toBeNull();
    c.disse(['Mandei lá'], T);
    expect(c.aberta(mais(1000))).toBeNull();
  });
  it('o ZapGate diz quando a pessoa citou outra', () => {
    const e = { id: 'M', chat: 'o@g.us', sender: '5583911110000@s.whatsapp.net', is_group: true, timestamp: T.getTime() / 1000, text: 'sim', mentions: [], mentions_me: false, offline: false, reply_to: 'X' };
    expect(lerEventoDoZapGate({ ...e, replies_to_me: false } as never, [], T.getTime() / 1000)!.citaOutro).toBe(true);
    expect(lerEventoDoZapGate({ ...e, replies_to_me: true } as never, [], T.getTime() / 1000)!.citaOutro).toBeUndefined();
  });
});

describe('quem pediu continua a conversa (01/12)', () => {
  const T = new Date('2026-12-01T18:31:37-03:00');
  const em = (seg: number, texto: string, over = {}) => ({ texto, quando: new Date(T.getTime() + seg * 1000), grupoId: 'o', remetenteTelefone: '5583900000001', remetenteNome: 'Ana', mencionaORobo: false, respondeAoRobo: false, ...over }) as never;
  const nova = (para: string | null = '5583900000001') => {
    const c = new ConversaDaOrg();
    c.disse(['Envio no grupo lembrando Bia, certo?'], T, para);
    return c;
  };
  it('a resposta dela vale do jeito que for', () => {
    for (const t of ['Manda', 'envia', 'Pode enviar no grupo', 'sim, lembra eles', 'já pode', 'lembra só a Bia']) expect([t, nova().continua(em(9, t))]).toEqual([t, true]);
  });
  it('outra pessoa, depois de 3 min, risada, citando outro ou com pergunta no meio: não', () => {
    expect(nova().continua(em(9, 'Manda', { remetenteTelefone: '5583900000002' }))).toBe(false);
    expect(nova().continua(em(181, 'Manda'))).toBe(false);
    expect(nova().continua(em(9, 'kkkkk'))).toBe(false);
    expect(nova().continua(em(9, 'valeu'))).toBe(false);
    expect(nova().continua(em(9, 'Manda', { citaOutro: true }))).toBe(false);
    expect(nova(null).continua(em(9, 'Manda'))).toBe(false);
    const c = nova();
    c.ouviu('vai jogar hoje?');
    expect(c.continua(em(20, 'Manda'))).toBe(false);
    const d = new ConversaDaOrg();
    d.disse(['Lembrei lá'], T, '5583900000001');
    expect(d.continua(em(9, 'Manda'))).toBe(false);
  });
});
