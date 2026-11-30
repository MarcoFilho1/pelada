// A IA olha uma foto ou PDF mandado no grupo e diz se é um comprovante de Pix concluído, quem
// pagou e quanto. Uma pergunta curta, sem ferramentas.
import type Anthropic from '@anthropic-ai/sdk';
import type { ClienteIA, UsoDaIA } from './ia';

export type LeituraDoComprovante = {
  ehComprovante: boolean;
  pagador: string | null;
  valor: number | null;
  /** Só quando aparecem no comprovante. */
  recebedor?: string;
  /** Dia do pagamento ('YYYY-MM-DD'). */
  data?: string;
  /** O código (ID) da transação do Pix. */
  codigo?: string;
};

const NAO: LeituraDoComprovante = { ehComprovante: false, pagador: null, valor: null };

const IMAGENS = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);

const PERGUNTA =
  'Esta imagem é um comprovante de Pix ou transferência bancária já concluída (não um QR code, nem uma cobrança, nem outra coisa)? ' +
  'Responda só com JSON, sem mais nada: {"comprovante": true ou false, "pagador": "nome de quem pagou (quem enviou o dinheiro) ou null", "valor": valor em reais como número ou null, "recebedor": "nome de quem recebeu ou null", "data": "dia do pagamento como AAAA-MM-DD ou null", "codigo": "ID da transação do Pix, exatamente como aparece, ou null"}';

/** O JSON da resposta (tolera texto em volta); qualquer coisa estranha vale "não é comprovante". */
export function lerResposta(texto: string): LeituraDoComprovante {
  const m = /\{[\s\S]*\}/.exec(texto);
  if (!m) return NAO;
  try {
    const j = JSON.parse(m[0]) as Record<'comprovante' | 'pagador' | 'valor' | 'recebedor' | 'data' | 'codigo', unknown>;
    if (j.comprovante !== true) return NAO;
    const pagador = typeof j.pagador === 'string' && j.pagador.trim() ? j.pagador.trim().slice(0, 80) : null;
    const valor = typeof j.valor === 'number' && Number.isFinite(j.valor) ? j.valor : null;
    const recebedor = typeof j.recebedor === 'string' && j.recebedor.trim() ? j.recebedor.trim().slice(0, 80) : null;
    const data = typeof j.data === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(j.data) ? j.data : null;
    const codigo = typeof j.codigo === 'string' ? j.codigo.replace(/\s+/g, '').slice(0, 80) : '';
    return { ehComprovante: true, pagador, valor, ...(recebedor ? { recebedor } : {}), ...(data ? { data } : {}), ...(codigo.length >= 8 ? { codigo } : {}) };
  } catch {
    return NAO;
  }
}

export async function lerComprovante(
  cliente: ClienteIA,
  modelo: string,
  bytes: Buffer,
  mime: string,
  aoUsar?: (u: UsoDaIA) => void,
): Promise<LeituraDoComprovante> {
  const tipo = mime.split(';')[0].trim().toLowerCase();
  let anexo: Anthropic.ContentBlockParam;
  if (IMAGENS.has(tipo)) {
    anexo = { type: 'image', source: { type: 'base64', media_type: tipo as 'image/jpeg', data: bytes.toString('base64') } };
  } else if (tipo === 'application/pdf') {
    anexo = { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: bytes.toString('base64') } };
  } else {
    return NAO;
  }
  const r = await cliente.messages.create({
    model: modelo,
    max_tokens: 300,
    messages: [{ role: 'user', content: [anexo, { type: 'text', text: PERGUNTA }] }],
  });
  const u = r.usage;
  if (u) aoUsar?.({ entrada: u.input_tokens ?? 0, cacheLido: u.cache_read_input_tokens ?? 0, cacheGravado: u.cache_creation_input_tokens ?? 0, saida: u.output_tokens ?? 0 });
  const texto = r.content.map((b) => (b.type === 'text' ? b.text : '')).join('');
  return lerResposta(texto);
}
