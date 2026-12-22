// "adicionar", "confirmar" e "remover" pelo WhatsApp: acha o jogador pelo nome e chama as mesmas
// funções dos botões do jogador no site ("Entrar na fila", "Vou", "Não vou"). Nenhuma regra nova aqui.
import type { DB } from '@/db/client';
import { acharJogador, acharPeloComeco, normalizarNome, sugerirNome, sugerirPeloApelido } from '@/domain/nome';
import { mensagemParaUsuario } from '@/server/erros';
import { listarJogadores } from '@/server/jogadores';
import { ErroLista } from '@/server/pelada';
import { confirmar, entrarNaFila, estadoDaSemana, fotoDaPresenca, remover, type EstadoDaSemana, type FotoDaPresenca } from '@/server/presencas';
import type { AcaoNaLista } from './comandos';
import { variar } from './persona';
import { juntarNomes } from './foto';
import { paraWhatsApp } from './sorteio-zap';

// O nome escrito → jogador mora no domínio (o site também usa, no "Importar times"); fica reexportado aqui.
export { acharJogador, levenshtein, sugerirNome } from '@/domain/nome';

const MAX_ECO = 30;

/** Como voltar a mudança: a presença do jogador antes dela (o privado guarda para o "desfazer"). */
export type MudancaNaLista = { peladaId: number; jogadorId: number; nome: string; antes: FotoDaPresenca };

/** `mudou`: a lista mudou (a resposta ganha o "pedido por"); `mudanca`: como desfazer. */
export type ResultadoNaLista = { texto: string; mudou: boolean; mudanca?: MudancaNaLista };

// Apelido carinhoso do Jonas no grupo ("calvinho"): brincadeira, não ofensa. Vale pelo jogador achado.
const ehJonas = (nome: string) => normalizarNome(nome) === 'jonas';
const sortear = (variantes: string[], rng: () => number) => variantes[Math.floor(rng() * variantes.length)];
export const CALVINHO = {
  confirmado: [
    'Clarinho que sim! Meu calvinho favorito tá confirmado 😎',
    'Confirmado! O calvo mais brilhante da pelada tá garantido ✨',
    'Jonas confirmado! Já pode passar o protetor solar na cabeça ☀️',
    'Calvinho confirmado! Os refletores agradecem a ajuda 💡',
  ],
  jaConfirmado: ['Calma, calvinho, você já tá confirmado 😂', 'Já tá confirmado, calvinho! Relaxa que a vaga é sua 😎'],
  entrouNaLista: [
    'Olha ele! Meu calvinho favorito entrou na lista 😎',
    'Jonas na lista! Separem os óculos escuros, o calvinho chegou ✨',
    'Entrou o calvinho! A quadra vai ficar mais iluminada hoje 💡',
  ],
  entrouNaFila: ['Calvinho na fila ({n}º)… aguenta firme, calvo 🙏', 'Jonas na fila ({n}º). Torcendo pra abrir vaga pro meu calvinho favorito 🤞'],
  jaNaLista: ['Jonas já tá na lista, calvinho apressado 😂'],
  jaNaFila: ['Jonas já tá na fila, calvinho. Paciência 😂'],
  saiu: [
    'Que pena, meu calvinho favorito não vai conseguir ir 😢',
    'Jonas saiu… a quadra vai ficar menos iluminada hoje 💡',
    'Sem o calvinho hoje? Os refletores vão ter que trabalhar dobrado 🔦',
  ],
  foraDaLista: ['Jonas não tá na lista… cadê o meu calvinho?'],
};

const naoAchei = (texto: string, sugestao: { nome: string } | null, padrao: string) =>
  sugestao ? `Não achei "${eco(texto)}". Você quis dizer ${sugestao.nome}?` : padrao;

/** O que a pessoa digitou, para repetir no grupo: no máximo 30 caracteres. */
const eco = (texto: string) => (texto.length > MAX_ECO ? `${texto.slice(0, MAX_ECO)}…` : texto);

const textoVarios = (js: { nome: string }[]) => `Tem ${juntarNomes(js.map((j) => j.nome))}, ${js.length === 2 ? 'qual dos dois' : 'qual deles'}?`;

/** Recusa do site em texto de WhatsApp (sem "Recarregue a página."). */
const recusa = (e: unknown): ResultadoNaLista => ({ texto: paraWhatsApp(mensagemParaUsuario(e)), mudou: false });

function onde(estado: EstadoDaSemana, jogadorId: number): { lugar: 'lista' | 'fila'; posicao: number; confirmado: boolean } | null {
  const i = estado.principal.findIndex((x) => x.jogadorId === jogadorId);
  if (i >= 0) return { lugar: 'lista', posicao: i + 1, confirmado: estado.principal[i].confirmado };
  const f = estado.fila.findIndex((x) => x.jogadorId === jogadorId);
  return f >= 0 ? { lugar: 'fila', posicao: f + 1, confirmado: false } : null;
}

async function adicionar(db: DB, texto: string, now: Date, rng: () => number): Promise<ResultadoNaLista> {
  const ativos = await listarJogadores(db, { incluirInativos: false });
  const achado = acharJogador(texto, ativos);
  if (!achado) return { texto: naoAchei(texto, sugerirNome(texto, ativos), `${eco(texto)} não tá cadastrado, um organizador tem que cadastrar`), mudou: false };
  if ('varios' in achado) return { texto: textoVarios(achado.varios), mudou: false };
  const j = achado.jogador;
  // A foto antes de mudar (sem pelada criada ainda, não havia presença).
  const peladaAntes = (await estadoDaSemana(db, now)).peladaId;
  const antes = peladaAntes === null ? null : await fotoDaPresenca(db, peladaAntes, j.id);
  try {
    await entrarNaFila(db, j.id, now);
  } catch (e) {
    if (e instanceof ErroLista && e.motivo === 'ja_na_lista') {
      const ja = onde(await estadoDaSemana(db, now), j.id);
      const fila = ja?.lugar === 'fila';
      const normal = `${j.nome} já tá na ${fila ? 'fila' : 'lista'}`;
      return { texto: ehJonas(j.nome) ? sortear(fila ? CALVINHO.jaNaFila : CALVINHO.jaNaLista, rng) : normal, mudou: false };
    }
    return recusa(e);
  }
  const estadoDepois = await estadoDaSemana(db, now);
  const agora = onde(estadoDepois, j.id);
  const jonas = ehJonas(j.nome);
  const mudanca = estadoDepois.peladaId === null ? undefined : { peladaId: estadoDepois.peladaId, jogadorId: j.id, nome: j.nome, antes };
  if (agora?.lugar === 'fila') {
    const texto = jonas ? sortear(CALVINHO.entrouNaFila, rng).replace('{n}', String(agora.posicao)) : `Tá cheio, ${j.nome} ficou em ${agora.posicao}º na fila`;
    return { texto, mudou: true, ...(mudanca ? { mudanca } : {}) };
  }
  return { texto: jonas ? sortear(CALVINHO.entrouNaLista, rng) : variar('entrou', [`Botei ${j.nome} na lista`, `${j.nome} tá na lista`]), mudou: true, ...(mudanca ? { mudanca } : {}) };
}

async function confirmarOuRemover(db: DB, acao: 'confirmar' | 'remover', texto: string, now: Date, rng: () => number): Promise<ResultadoNaLista> {
  // O caminho normal da semana, como o site: depois da abertura de segunda, cria a pelada se preciso.
  const estado = await estadoDaSemana(db, now);
  // Para confirmar, quem perdeu o prazo das 14h também é achado: o site recusa com a mensagem dele.
  const candidatos = [...estado.principal, ...estado.fila, ...(acao === 'confirmar' ? estado.foraDoPrazo : [])];
  // "Silvio Viana" (nome do WhatsApp de quem disse "eu não vou") acha o "Silvio" da lista.
  const achado = acharJogador(texto, candidatos) ?? acharPeloComeco(texto, candidatos);
  if (!achado) {
    // O Jonas fora da lista também ganha a brincadeira: ele é achado entre todos os cadastrados.
    const todos = acharJogador(texto, await listarJogadores(db, { incluirInativos: false }));
    if (todos && 'jogador' in todos && ehJonas(todos.jogador.nome)) return { texto: sortear(CALVINHO.foraDaLista, rng), mudou: false };
    // "Gervá Neto" (o nome do WhatsApp) e o Gervásio da lista: pergunta se é ele, em vez de dizer que não está.
    const sugestao = sugerirNome(texto, candidatos) ?? sugerirPeloApelido(texto, candidatos);
    return { texto: naoAchei(texto, sugestao, `${eco(texto)} não tá na lista não`), mudou: false };
  }
  if ('varios' in achado) return { texto: textoVarios(achado.varios), mudou: false };
  const j = achado.jogador;
  const jonas = ehJonas(j.nome);
  const antes = onde(estado, j.jogadorId);
  // Quem está na lista ou na fila já tem presença (a pelada existe): a foto é para o "desfazer".
  const foto = estado.peladaId === null ? null : await fotoDaPresenca(db, estado.peladaId, j.jogadorId);
  const mudanca = estado.peladaId === null ? {} : { mudanca: { peladaId: estado.peladaId, jogadorId: j.jogadorId, nome: j.nome, antes: foto } };
  try {
    if (acao === 'confirmar') {
      if (antes?.lugar === 'lista' && antes.confirmado) return { texto: jonas ? sortear(CALVINHO.jaConfirmado, rng) : `${j.nome} já tava confirmado`, mudou: false };
      await confirmar(db, j.jogadorId, now);
      return { texto: jonas ? sortear(CALVINHO.confirmado, rng) : variar('confirmou', [`Fechou, ${j.nome} tá confirmado`, `${j.nome} confirmado`, `Boa, ${j.nome} tá dentro`]), mudou: true, ...mudanca };
    }
    await remover(db, j.jogadorId, now);
    return { texto: jonas ? sortear(CALVINHO.saiu, rng) : variar('saiu', [`Tirei ${j.nome} da ${antes?.lugar === 'fila' ? 'fila' : 'lista'}`, `${j.nome} tá fora`]), mudou: true, ...mudanca };
  } catch (e) {
    return recusa(e);
  }
}

/** Uma ação na lista pedida pelo WhatsApp, com as regras do jogador no site. */
export async function mexerNaLista(db: DB, acao: AcaoNaLista, texto: string, now: Date, rng: () => number = Math.random): Promise<ResultadoNaLista> {
  return acao === 'adicionar' ? adicionar(db, texto, now, rng) : confirmarOuRemover(db, acao, texto, now, rng);
}
