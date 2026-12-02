// Ferramentas de organizador no privado do robô: ver e mudar notas e o link do site.
// Só os números de `ROBO_ADMINS` chegam aqui (quem confere é o `responder`).
import type { DB } from '@/db/client';
import { acharJogador, sugerirNome } from '@/domain/nome';
import { formatarNota } from '@/domain/sorteio';
import { ErroDeValidacao } from '@/server/erros';
import { atualizarJogador, listarJogadores, notaValida } from '@/server/jogadores';
import { juntarNomes } from './foto';

export const URL_SITE_PADRAO = 'https://pelada-black.vercel.app';
const MAX_ECO = 30;
const eco = (t: string) => (t.length > MAX_ECO ? `${t.slice(0, MAX_ECO)}…` : t);

/** `ROBO_URL_SITE` (opcional), sem a barra do fim; sem ele, o endereço do site no ar. */
export function urlDoSite(env: Record<string, string | undefined>): string {
  return (env.ROBO_URL_SITE?.trim() || URL_SITE_PADRAO).replace(/\/+$/, '');
}

export const textoDoSite = (url: string) => `O site é ${url}\n\nOrganizador entra por ${url}/admin`;

/** Todos os jogadores ativos com a nota, em ordem alfabética. */
export async function textoDasNotas(db: DB): Promise<string> {
  const ativos = await listarJogadores(db, { incluirInativos: false });
  if (!ativos.length) return 'Não tem ninguém cadastrado ainda';
  return [`As notas dos ${ativos.length}:`, ...ativos.map((j) => `${j.nome} ${formatarNota(j.nota)}`)].join('\n');
}

/** Muda a nota de um jogador ativo achado pelo nome (como o `adicionar`), pela mesma função do site. */
export async function mudarNota(db: DB, texto: string, nota: number): Promise<{ texto: string; mudou: boolean }> {
  if (!notaValida(nota)) return { texto: `A nota vai de 0 a 5, de meio em meio. Qual a de ${eco(texto)}?`, mudou: false };
  const ativos = await listarJogadores(db, { incluirInativos: false });
  const achado = acharJogador(texto, ativos);
  if (!achado) {
    const sugestao = sugerirNome(texto, ativos);
    return { texto: sugestao ? `Não achei "${eco(texto)}". Você quis dizer ${sugestao.nome}?` : `${eco(texto)} não tá cadastrado`, mudou: false };
  }
  if ('varios' in achado) return { texto: `Tem ${juntarNomes(achado.varios.map((j) => j.nome))}, ${achado.varios.length === 2 ? 'qual dos dois' : 'qual deles'}?`, mudou: false };
  const j = achado.jogador;
  if (j.nota === nota) return { texto: `${j.nome} já tá com ${formatarNota(nota)}`, mudou: false };
  await atualizarJogador(db, j.id, { nota });
  return { texto: `${j.nome} foi de ${formatarNota(j.nota)} pra ${formatarNota(nota)}`, mudou: true };
}

/**
 * Troca o nome de um jogador ativo achado pelo nome, pela mesma função do site. `conferir`: não muda nada,
 * só acha o jogador e devolve a pergunta ("troco X por Y, certo?") com o nome achado.
 */
export async function renomearJogador(db: DB, de: string, para: string, conferir: boolean): Promise<{ texto: string; mudou: boolean; nome?: string }> {
  const novo = para.trim().replace(/\s+/g, ' ');
  if (!novo) return { texto: `Qual o nome novo de ${eco(de)}?`, mudou: false };
  const ativos = await listarJogadores(db, { incluirInativos: false });
  const achado = acharJogador(de, ativos);
  if (!achado) {
    const sugestao = sugerirNome(de, ativos);
    return { texto: sugestao ? `Não achei "${eco(de)}". Você quis dizer ${sugestao.nome}?` : `${eco(de)} não tá cadastrado`, mudou: false };
  }
  if ('varios' in achado) return { texto: `Tem ${juntarNomes(achado.varios.map((j) => j.nome))}, ${achado.varios.length === 2 ? 'qual dos dois' : 'qual deles'}?`, mudou: false };
  const j = achado.jogador;
  if (j.nome === novo) return { texto: `Ele já se chama ${j.nome}`, mudou: false };
  if (conferir) return { texto: `Troco o nome de *${j.nome}* pra *${eco(novo)}* (a nota e o histórico continuam), certo?`, mudou: false, nome: j.nome };
  try {
    await atualizarJogador(db, j.id, { nome: novo });
  } catch (e) {
    if (e instanceof ErroDeValidacao) return { texto: e.message, mudou: false };
    throw e;
  }
  return { texto: `Pronto, ${j.nome} agora é ${novo}`, mudou: true };
}
