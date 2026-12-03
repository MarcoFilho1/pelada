import { describe, expect, it, vi } from 'vitest';
import { LeituraIncompleta, legendaViraConversa, lerComprovante, lerResposta, olharComoComprovante } from '@/robo/comprovante';
import type { ClienteIA } from '@/robo/ia';
import type { MensagemRecebida } from '@/robo/responder';

describe('lerResposta', () => {
  it('lê o JSON, mesmo com texto em volta', () => {
    expect(lerResposta('{"comprovante": true, "pagador": "JOAO PEDRO", "valor": 15}')).toEqual({ ehComprovante: true, pagador: 'JOAO PEDRO', valor: 15 });
    expect(lerResposta('Claro! {"comprovante": true, "pagador": null, "valor": null} pronto')).toEqual({ ehComprovante: true, pagador: null, valor: null });
  });
  it('qualquer coisa estranha: não é comprovante', () => {
    expect(lerResposta('{"comprovante": false}').ehComprovante).toBe(false);
    expect(lerResposta('não sei').ehComprovante).toBe(false);
    expect(lerResposta('{quebrado').ehComprovante).toBe(false);
    expect(lerResposta('{"comprovante": "sim"}').ehComprovante).toBe(false);
  });
});

describe('lerComprovante', () => {
  const cliente = (texto: string) => {
    const create = vi.fn(async () => ({ content: [{ type: 'text', text: texto }] }));
    return { cliente: { messages: { create } } as unknown as ClienteIA, create };
  };

  it('foto vai como imagem; PDF como documento; outro tipo nem pergunta', async () => {
    const a = cliente('{"comprovante": true, "pagador": "CAIO", "valor": 15}');
    expect(await lerComprovante(a.cliente, 'claude-haiku-5-5', Buffer.from('x'), 'image/jpeg')).toMatchObject({ ehComprovante: true, pagador: 'CAIO' });
    const corpo = (a.create.mock.calls[0] as unknown as [{ messages: { content: { type: string }[] }[] }])[0];
    expect(corpo.messages[0].content[0].type).toBe('image');
    const b = cliente('{"comprovante": false}');
    await lerComprovante(b.cliente, 'm', Buffer.from('x'), 'application/pdf');
    expect((b.create.mock.calls[0] as unknown as [{ messages: { content: { type: string }[] }[] }])[0].messages[0].content[0].type).toBe('document');
    const c = cliente('');
    expect((await lerComprovante(c.cliente, 'm', Buffer.from('x'), 'video/mp4')).ehComprovante).toBe(false);
    expect(c.create).not.toHaveBeenCalled();
  });
});

describe('leitura cortada (01/12: um comprovante sumiu sem aviso)', () => {
  const JSON_OK = '{"comprovante": true, "pagador": "ANA", "valor": 44, "recebedor": null, "data": "2026-12-01", "codigo": "E123456789"}';
  const cliente = (...respostas: { texto: string; parou?: string }[]) => {
    const pedidos: { max_tokens: number }[] = [];
    return {
      pedidos,
      cliente: {
        messages: {
          create: async (p: { max_tokens: number }) => {
            pedidos.push(p);
            const r = respostas[Math.min(pedidos.length, respostas.length) - 1];
            return { stop_reason: r.parou ?? 'end_turn', usage: { input_tokens: 1, output_tokens: 1 }, content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: r.texto }] };
          },
        },
      } as never,
    };
  };
  const ler = (c: ReturnType<typeof cliente>) => lerComprovante(c.cliente, 'm', Buffer.from('x'), 'image/jpeg');
  it('dá espaço para o raciocínio e tenta de novo quando vem cortada ou vazia', async () => {
    for (const ruim of [{ texto: '', parou: 'max_tokens' }, { texto: JSON_OK.slice(0, 50), parou: 'max_tokens' }, { texto: 'não sei' }, { texto: JSON_OK.slice(0, 50) }]) {
      const c = cliente(ruim, { texto: JSON_OK });
      expect(await ler(c)).toMatchObject({ ehComprovante: true, pagador: 'ANA', valor: 44 });
      expect(c.pedidos.map((p) => p.max_tokens)).toEqual([2000, 2000]);
    }
  });
  it('cortada duas vezes é "não li", nunca "não é comprovante"', async () => {
    const c = cliente({ texto: '', parou: 'max_tokens' });
    await expect(ler(c)).rejects.toBeInstanceOf(LeituraIncompleta);
    expect(c.pedidos).toHaveLength(2);
  });
  it('uma resposta clara de que não é comprovante não repete', async () => {
    const c = cliente({ texto: '{"comprovante": false, "pagador": null, "valor": null}' });
    expect((await ler(c)).ehComprovante).toBe(false);
    expect(c.pedidos).toHaveLength(1);
  });
});

describe('foto no grupo da pelada', () => {
  const base: MensagemRecebida = { grupoId: 'g', texto: '', quando: new Date('2026-12-03T11:32:00Z'), privado: false, remetenteNome: 'Fulano', remetenteTelefone: null, mencionaORobo: false, respondeAoRobo: false, midia: { id: 'm1', tipo: 'imagem', mime: 'image/jpeg' } };

  it('com o robô marcado na legenda, ainda é olhada como comprovante (03/12: "toma aí o comprovante" virou conversa)', () => {
    expect(olharComoComprovante({ ...base, texto: 'toma ai o comprovante', mencionaORobo: true }, true)).toBe(true);
    expect(olharComoComprovante(base, true)).toBe(true);
  });

  it('fora do grupo do Pix, no privado ou sem mídia, não', () => {
    expect(olharComoComprovante(base, false)).toBe(false);
    expect(olharComoComprovante({ ...base, privado: true }, true)).toBe(false);
    expect(olharComoComprovante({ ...base, midia: undefined }, true)).toBe(false);
  });

  it('não sendo comprovante, a legenda vira conversa só se chamou ou respondeu o robô', () => {
    expect(legendaViraConversa({ ...base, texto: 'olha isso, Bald', mencionaORobo: true })).toBe(true);
    expect(legendaViraConversa({ ...base, texto: 'e aí?', respondeAoRobo: true })).toBe(true);
    expect(legendaViraConversa({ ...base, texto: 'gol de placa' })).toBe(false);
    expect(legendaViraConversa({ ...base, texto: '  ', mencionaORobo: true })).toBe(false);
  });
});
