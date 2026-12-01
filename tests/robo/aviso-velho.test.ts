// 01/12: o tablet ficou mudo. O ZapGate entrega os eventos em ordem e repete o que não foi confirmado; o
// "desconectado" velho (de antes de conectar o número novo) derrubava o robô antes da confirmação, e as
// mensagens ficavam presas atrás dele, de 5 em 5 minutos.
import { createHmac } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { EnvioIncerto } from '@/robo/limite';
import type { MensagemRecebida } from '@/robo/responder';
import type { WhatsApp } from '@/robo/whatsapp';
import { conectarMotor } from '@/robo/whatsapp-zapgate';

const SEGREDO = 'segredo-do-teste-segredo-do-teste';
const ROBO = '5583999990000@s.whatsapp.net';
const porta = (s: Server) => (s.address() as { port: number }).port;
const livre = async () => {
  const s = createServer();
  await new Promise<void>((ok) => s.listen(0, '127.0.0.1', () => ok()));
  const p = porta(s);
  await new Promise((ok) => s.close(ok));
  return p;
};

describe('aviso velho de desconexão', () => {
  let gateway: Server;
  let estado: string | null;
  let wa: WhatsApp;
  let hook: number;
  let falhas: string[];
  let recebidas: MensagemRecebida[];
  let mudou: boolean[];

  beforeEach(async () => {
    estado = 'connected';
    falhas = [];
    recebidas = [];
    mudou = [];
    gateway = createServer((_req, res) => {
      if (estado === null) return void res.writeHead(503, { 'Content-Type': 'application/json' }).end('{"error":{"code":"x","detail":"x"}}');
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ id: 'pelada', state: estado, expected_number: ROBO, own_address: ROBO, own_lid: '1@lid', sending: 'enabled', queue_length: 0, warmup_factor: 1 }));
    });
    await new Promise<void>((ok) => gateway.listen(0, '127.0.0.1', () => ok()));
    hook = await livre();
    wa = await conectarMotor({ url: `http://127.0.0.1:${porta(gateway)}`, chave: 'x', sessao: 'pelada', portaWebhook: hook, segredoWebhook: SEGREDO, prazoMs: 5_000, log: () => {}, aoReceber: (m) => recebidas.push(m), aoFalhar: (e) => falhas.push(e.message), aoMudar: (c) => mudou.push(c) });
  });
  afterEach(async () => {
    await wa.fechar();
    await new Promise((ok) => gateway.close(ok));
  });

  let n = 0;
  const entregar = async (type: string, data: unknown, at = new Date(), id = `e${++n}`) => {
    const corpo = JSON.stringify({ id, type, session: 'pelada', at: at.toISOString(), data });
    const t = Math.floor(Date.now() / 1000);
    const v1 = createHmac('sha256', SEGREDO).update(`${t}.${corpo}`).digest('hex');
    const r = await fetch(`http://127.0.0.1:${hook}/`, { method: 'POST', headers: { 'x-zapgate-signature': `t=${t},v1=${v1}` }, body: corpo });
    return r.status;
  };
  const instante = () => new Promise((ok) => setTimeout(ok, 400));

  it('o ZapGate está conectado: confirma o aviso velho, segue de pé e recebe o que vem atrás', async () => {
    expect(await entregar('session.state', { state: 'logged_out', reason: 'LoggedOut' }, new Date(Date.now() - 3_600_000))).toBe(200);
    await instante();
    expect(falhas).toEqual([]);
    expect(mudou).toEqual([]);
    await entregar('message.received', { id: 'M1', chat: '5583911110000@s.whatsapp.net', sender: '5583911110000@s.whatsapp.net', is_group: false, timestamp: Math.floor(Date.now() / 1000), text: 'oi', mentions: [], mentions_me: false, offline: false });
    expect(recebidas.map((m) => m.texto)).toEqual(['oi']);
  });

  it('desconectou de verdade: confirma o aviso (não trava a fila) e só depois para', async () => {
    estado = 'logged_out';
    expect(await entregar('session.state', { state: 'logged_out' })).toBe(200);
    await instante();
    expect(falhas).toHaveLength(1);
  });

  it('não dá para perguntar ao ZapGate: aviso novo para, aviso velho não', async () => {
    estado = null;
    expect(await entregar('session.state', { state: 'logged_out' }, new Date(Date.now() - 10 * 60_000))).toBe(200);
    await instante();
    expect(falhas).toEqual([]);
    expect(await entregar('session.state', { state: 'banned' })).toBe(200);
    await instante();
    expect(falhas).toHaveLength(1);
  });

  it('"desconectou por um instante" velho não mexe na calma', async () => {
    await entregar('session.state', { state: 'disconnected' }, new Date(Date.now() - 3_600_000));
    expect(mudou).toEqual([]);
    await entregar('session.state', { state: 'disconnected' });
    expect(mudou).toEqual([false]);
  });
  it('o mesmo aviso entregue duas vezes vale uma só', async () => {
    const oi = { id: 'M9', chat: '5583911110000@s.whatsapp.net', sender: '5583911110000@s.whatsapp.net', is_group: false, timestamp: Math.floor(Date.now() / 1000), text: 'sorteia', mentions: [], mentions_me: false, offline: false };
    expect(await entregar('message.received', oi, new Date(), 'igual')).toBe(200);
    expect(await entregar('message.received', oi, new Date(), 'igual')).toBe(200);
    expect(await entregar('message.received', { ...oi, text: 'outra' }, new Date(), 'outro')).toBe(200);
    expect(recebidas.map((m) => m.texto)).toEqual(['sorteia', 'outra']);
  });

  it('sem a confirmação do WhatsApp, o envio é incerto (quem começou não repete)', async () => {
    gateway.removeAllListeners('request');
    gateway.on('request', (_q, res) => res.writeHead(503, { 'Content-Type': 'application/json' }).end('{"error":{"code":"no_ack","detail":"x"}}'));
    await expect(wa.enviar('g@g.us', 'oi')).rejects.toBeInstanceOf(EnvioIncerto);
    await expect(wa.enviarCancelavel!('g@g.us', ['oi', 'tudo'])).rejects.toBeInstanceOf(EnvioIncerto);
  });
  it('editar manda o texto novo com o id da original; recusado ou sem resposta, avisa quem chamou', async () => {
    const corpos: { content: { type: string; message_id?: string; body?: string } }[] = [];
    let status = 200;
    let resposta = '{"ref":"r","status":"acked","id":"E1"}';
    gateway.removeAllListeners('request');
    gateway.on('request', (req, res) => {
      let t = '';
      req.on('data', (d) => (t += d)).on('end', () => {
        corpos.push(JSON.parse(t));
        res.writeHead(status, { 'Content-Type': 'application/json' }).end(resposta);
      });
    });
    await wa.editar!('g@g.us', 'M1', 'nova');
    expect(corpos[0].content).toEqual({ type: 'edit', message_id: 'M1', body: 'nova' });
    [status, resposta] = [409, '{"error":{"code":"not_editable","detail":"x"}}'];
    await expect(wa.editar!('g@g.us', 'M1', 'nova')).rejects.toThrow('not_editable');
    [status, resposta] = [503, '{"error":{"code":"no_ack","detail":"x"}}'];
    await expect(wa.editar!('g@g.us', 'M1', 'nova')).rejects.toBeInstanceOf(EnvioIncerto);
  });
});
