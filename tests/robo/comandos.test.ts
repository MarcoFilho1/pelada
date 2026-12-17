import { describe, expect, it } from 'vitest';
import {
  TEXTO_AJUDA, TEXTO_AJUDA_COMPLETA,
  TEXTO_SO_3_OU_4,
  TEXTO_NOME_COMPRIDO,
  interpretar,
  respostaFalta,
  respostaFila,
} from '@/robo/comandos';
import { interpretarPrivado } from '@/robo/comandos';
import { TEXTO_COMO_CADASTRAR } from '@/robo/cadastro-zap';
import type { ItemLista } from '@/domain/lista';
import type { EstadoDaSemana } from '@/server/presencas';

const it_ = (nome: string, confirmado: boolean, id = 1): ItemLista => ({ jogadorId: id, nome, tipo: 'M', confirmado });
function estado(principal: ItemLista[], fila: ItemLista[] = []): EstadoDaSemana {
  return {
    aberta: true,
    cancelada: false,
    principal,
    fila,
    vagas: 16,
    peladaId: 1,
    data: '2026-11-11',
    estadoManual: 'auto',
    foraDoPrazo: [],
  } as unknown as EstadoDaSemana;
}

describe('interpretar', () => {
  it.each([
    ['', 'lista'],
    ['   ', 'lista'],
    ['lista', 'lista'],
    ['  LISTA ', 'lista'],
    ['Lista?', 'lista'],
    ['falta', 'falta'],
    ['falta confirmar', 'falta'],
    ['Quem falta', 'falta'],
    ['quem   falta  confirmar?', 'falta'],
    ['fila', 'fila'],
    ['Fíla', 'fila'],
    ['ajuda', 'ajuda'],
    ['AJUDA!', 'ajuda'],
    ['sim', 'sim'],
    ['SIM.', 'sim'],
    ['artilheiro', 'artilheiro'],
    ['Artilheiros?', 'artilheiro'],
    ['artilharia', 'artilheiro'],
    ['garçom', 'garcom'],
    ['GARCOM', 'garcom'],
    ['garçons', 'garcom'],
    ['ranking', 'ranking'],
    ['times', 'times'],
    ['Times?', 'times'],
  ])('"%s" -> %s', (texto, tipo) => {
    expect(interpretar(texto)).toEqual({ tipo });
  });

  it.each([
    ['adicionar Pepe', 'adicionar', 'Pepe'],
    ['Adicionar   João  Pedro!', 'adicionar', 'João Pedro'],
    ['adicionar lista Pepe', 'adicionar', 'Pepe'],
    ['adicionar na lista Pepe', 'adicionar', 'Pepe'],
    ['confirmar Ana Paula', 'confirmar', 'Ana Paula'],
    ['CONFIRMAR bia.', 'confirmar', 'bia'],
    ['remover Caio', 'remover', 'Caio'],
    ['remove Caio', 'remover', 'Caio'],
  ])('"%s" -> %s com o nome', (texto, tipo, nome) => {
    expect(interpretar(texto)).toEqual({ tipo, nome });
  });

  it('nome com mais de 40 caracteres: recusa sem repetir o texto', () => {
    const longo = 'a'.repeat(41);
    expect(interpretar(`adicionar ${longo}`)).toEqual({ tipo: 'recusa', texto: 'Esse nome tá grande demais, manda mais curto' });
    expect(interpretar(`remover ${'b'.repeat(5000)}`)).toEqual({ tipo: 'recusa', texto: 'Esse nome tá grande demais, manda mais curto' });
    expect(interpretar(`confirmar ${'c'.repeat(40)}`)).toEqual({ tipo: 'confirmar', nome: 'c'.repeat(40) });
  });

  it('comando de lista sem nome vira pergunta (ajuda ou IA)', () => {
    expect(interpretar('adicionar')).toEqual({ tipo: 'pergunta', texto: 'adicionar' });
    expect(interpretar('adicionar lista')).toEqual({ tipo: 'pergunta', texto: 'adicionar lista' });
    expect(interpretar('confirmar')).toEqual({ tipo: 'pergunta', texto: 'confirmar' });
  });

  it('texto extra depois do comando vira pergunta', () => {
    expect(interpretar('lista por favor')).toEqual({ tipo: 'pergunta', texto: 'lista por favor' });
    expect(interpretar('  o João   vem? ')).toEqual({ tipo: 'pergunta', texto: 'o João vem?' });
  });
});

describe('respostas fixas', () => {
  it('falta: pendentes da principal', () => {
    const e = estado([it_('Ana', true, 1), it_('Bia', false, 2), it_('Caio', false, 3), it_('Davi', false, 4)]);
    expect(respostaFalta(e)).toBe('Falta Bia, Caio e Davi confirmar');
  });
  it('falta: um só', () => {
    expect(respostaFalta(estado([it_('Ana', false)]))).toBe('Falta Ana confirmar');
  });
  it('falta: todos confirmaram', () => {
    expect(respostaFalta(estado([it_('Ana', true)]))).toBe('Todo mundo confirmou');
    expect(respostaFalta(estado([]))).toBe('Todo mundo confirmou');
  });
  it('fila numerada', () => {
    const e = estado([], [it_('X', false, 1), it_('Y', false, 2)]);
    expect(respostaFila(e)).toBe('Na fila tá assim:\n1. X\n2. Y');
  });
  it('fila vazia', () => {
    expect(respostaFila(estado([]))).toBe('Não tem ninguém na fila');
  });
  it('ajuda curta são mensagens curtas e diz como ver tudo', () => {
    for (const p of TEXTO_AJUDA.split('\n\n')) expect(p).not.toContain('\n');
    expect(TEXTO_AJUDA).toContain('*ajuda completa*');
    expect(interpretar('ajuda completa')).toEqual({ tipo: 'ajuda_completa' });
  });
  it('ajuda completa cita todos os comandos', () => {
    for (const c of ['lista', 'falta confirmar', 'fila', 'sortear', 'adicionar', 'confirmar', 'remover', 'artilheiro', 'garçom', 'ranking', 'times']) {
      expect(TEXTO_AJUDA_COMPLETA).toContain(c);
    }
  });
});

describe('interpretar: vários nomes numa mensagem', () => {
  const varios = (tipo: string, nomes: string[], excedeu = false) => ({ tipo, nome: nomes[0], nomes, excedeu });
  it.each([
    ['adicionar Ana, Beto, Caio', varios('adicionar', ['Ana', 'Beto', 'Caio'])],
    ['confirmar Ana e Beto', varios('confirmar', ['Ana', 'Beto'])],
    ['remover Ana, Beto e Caio', varios('remover', ['Ana', 'Beto', 'Caio'])],
    ['remover Ana E Beto', varios('remover', ['Ana', 'Beto'])],
    ['adicionar lista Ana, Beto e Caio', varios('adicionar', ['Ana', 'Beto', 'Caio'])],
    ['adicionar na lista Ana e Beto', varios('adicionar', ['Ana', 'Beto'])],
    ['  adicionar   Ana Paula ,  Beto   e   Caio  ', varios('adicionar', ['Ana Paula', 'Beto', 'Caio'])],
    ['adicionar Ana,, Beto, ,Caio.', varios('adicionar', ['Ana', 'Beto', 'Caio'])],
    ['adicionar A, B, C, D, E', varios('adicionar', ['A', 'B', 'C'], true)],
  ])('"%s"', (texto, esperado) => {
    expect(interpretar(texto)).toEqual(esperado);
  });
  it('"é" não separa nomes', () => {
    expect(interpretar('adicionar Pedro é craque')).toEqual({ tipo: 'adicionar', nome: 'Pedro é craque' });
    expect(interpretar('remover Ana é Beto')).toEqual({ tipo: 'remover', nome: 'Ana é Beto' });
  });
  it('nome único (mesmo com vírgula sobrando) segue como antes', () => {
    expect(interpretar('adicionar Pepe,')).toEqual({ tipo: 'adicionar', nome: 'Pepe' });
    expect(interpretar('adicionar Pedro Neves')).toEqual({ tipo: 'adicionar', nome: 'Pedro Neves' });
    expect(interpretar(`adicionar ${'c'.repeat(41)}`)).toEqual({ tipo: 'recusa', texto: TEXTO_NOME_COMPRIDO });
  });
  it('o teto de 40 caracteres vale por nome, não pelo texto todo', () => {
    const a = 'a'.repeat(30);
    const b = 'b'.repeat(30);
    expect(interpretar(`adicionar ${a}, ${b}`)).toEqual(varios('adicionar', [a, b]));
  });
});

describe('interpretar: sortear em 3 ou 4 times', () => {
  it.each([
    ['sortear', 4],
    ['Sorteia', 4],
    ['sorteio', 4],
    ['sortear de novo', 4],
    ['Sorteia de novo!', 4],
    ['sortear novamente', 4],
    ['sortear 3', 3],
    ['sortear 3 times', 3],
    ['Sortear 3 Times!', 3],
    ['sorteia 3 times', 3],
    ['sortear em 3 times', 3],
    ['sortear três times', 3],
    ['sortear de novo 3 times', 3],
    ['sortear de novo em 3', 3],
    ['sortear novamente 3 times', 3],
    ['sortear 4 times', 4],
    ['sortear 4', 4],
    ['SORTEAR QUATRO TIMES', 4],
    ['sortear 3 time', 3],
  ])('"%s" -> %i times', (texto, times) => {
    expect(interpretar(texto)).toEqual({ tipo: 'sortear', times });
  });

  it.each(['sortear 2 times', 'sortear 5', 'sortear de novo 6 times', 'sortear 10 times'])('"%s": recusa curta', (texto) => {
    expect(interpretar(texto)).toEqual({ tipo: 'recusa', texto: TEXTO_SO_3_OU_4 });
  });

  it('frase livre com "sortear" continua pergunta', () => {
    expect(interpretar('sortear os times aí')).toEqual({ tipo: 'pergunta', texto: 'sortear os times aí' });
  });
});

describe('TEXTO_AJUDA', () => {
  it('lembra do sorteio em 3 times', () => {
    expect(TEXTO_AJUDA_COMPLETA).toContain('(ou *sortear 3 times*)');
  });

  it('avisa que aceita até 3 nomes', () => {
    expect(TEXTO_AJUDA_COMPLETA.match(/até 3 nomes/g)).toHaveLength(3);
  });
});

describe('interpretar: cadastrar', () => {
  it('um ou vários, com ponto ou vírgula', () => {
    expect(interpretar('cadastrar Caio - 2.5')).toEqual({ tipo: 'cadastrar', pessoas: [{ nome: 'Caio', nota: 2.5 }], excedeu: false });
    expect(interpretar('Cadastra Caio - 2,5 Joao - 2.5')).toEqual({
      tipo: 'cadastrar',
      pessoas: [
        { nome: 'Caio', nota: 2.5 },
        { nome: 'Joao', nota: 2.5 },
      ],
      excedeu: false,
    });
    expect(interpretar('cadastrar:\nCaio 2,5\nJoão 3').tipo).toBe('cadastrar');
  });

  it('sem ninguém: o jeito de mandar', () => {
    expect(interpretar('cadastrar')).toEqual({ tipo: 'recusa', texto: TEXTO_COMO_CADASTRAR });
  });

  it('mais de 10: corta e avisa', () => {
    const muitos = Array.from({ length: 12 }, (_, i) => `J${'a'.repeat(i + 1)} - 3`).join(' ');
    const c = interpretar(`cadastrar ${muitos}`);
    expect(c).toMatchObject({ tipo: 'cadastrar', excedeu: true });
    expect(c.tipo === 'cadastrar' && c.pessoas).toHaveLength(10);
  });

  it('"cadastrar" no meio da frase vai para a IA', () => {
    expect(interpretar('pode cadastrar o Caio?').tipo).toBe('pergunta');
  });
});

describe('interpretarPrivado', () => {
  it('pergunta pelos jogadores cadastrados vira as notas de todos', () => {
    for (const t of ['Quem sao so jogadores cadastrados?', 'Quais são os jogadores cadastrados?', 'cadastrados', 'lista de jogadores', 'jogadores cadastrados no site', 'me manda os jogadores']) {
      expect(interpretarPrivado(t)).toEqual({ tipo: 'notas' });
    }
    expect(interpretarPrivado('Tem algum sil cadastrado?').tipo).toBe('pergunta');
  });

  it('notas, nota de alguém e site', () => {
    expect(interpretarPrivado('notas')).toEqual({ tipo: 'notas' });
    expect(interpretarPrivado('Nota Ana Paula 3,5')).toEqual({ tipo: 'nota', nome: 'Ana Paula', nota: 3.5 });
    expect(interpretarPrivado('nota do Pepe: 4')).toEqual({ tipo: 'nota', nome: 'Pepe', nota: 4 });
    expect(interpretarPrivado('nota Caio pra 2.5')).toEqual({ tipo: 'nota', nome: 'Caio', nota: 2.5 });
    expect(interpretarPrivado('site')).toEqual({ tipo: 'site' });
    expect(interpretarPrivado('Link do site?')).toEqual({ tipo: 'site' });
  });

  it('o resto como no grupo', () => {
    expect(interpretarPrivado('lista')).toEqual({ tipo: 'lista' });
    expect(interpretarPrivado('cadastrar Caio - 2,5').tipo).toBe('cadastrar');
    expect(interpretarPrivado('qual a nota do Pepe?').tipo).toBe('pergunta');
  });
});

describe('interpretar: anotar', () => {
  it('anotar e variações', () => {
    for (const t of ['anotar', 'Anotar!', 'link de anotar', 'link pra anotar', 'anotador']) expect(interpretar(t)).toEqual({ tipo: 'anotar' });
  });
});

describe('adicionar: diarista e nota', () => {
  it('"diarista" / "como diarista" / "(D)" no fim não entra no nome', () => {
    expect(interpretar('adicionar jonatha diarista')).toEqual({ tipo: 'adicionar', nome: 'jonatha' });
    expect(interpretar('adicionar Jonatha como diarista')).toEqual({ tipo: 'adicionar', nome: 'Jonatha' });
    expect(interpretar('adicionar Jonatha (D)')).toEqual({ tipo: 'adicionar', nome: 'Jonatha' });
    expect(interpretar('adicionar Ana diarista e Bia')).toMatchObject({ tipo: 'adicionar', nomes: ['Ana', 'Bia'] });
  });

  it('"adicionar Nome - nota" é cadastro (adicionar na lista não tem nota)', () => {
    expect(interpretar('adicionar jonatha - 3')).toEqual({ tipo: 'cadastrar', pessoas: [{ nome: 'Jonatha', nota: 3 }], excedeu: false });
    expect(interpretar('adicionar Caio - 2,5 e João - 3')).toMatchObject({ tipo: 'cadastrar', pessoas: [{ nome: 'Caio', nota: 2.5 }, { nome: 'João', nota: 3 }] });
    // Sem o tracinho, número no nome não vira cadastro.
    expect(interpretar('adicionar Pedro 2')).toEqual({ tipo: 'adicionar', nome: 'Pedro 2' });
  });
});

describe('pedido em frase vai para a IA, não para o comando fixo', () => {
  it('cadastrar + outras tarefas na mesma frase', () => {
    const texto =
      'Cadastre kaio com nota 4 e em seguida adicione na lista. Em seguida mande no grupo a lista atualizada e as mensagens: “pode me marcar da prox vez Kaio, pra facilitar a organização “';
    expect(interpretar(texto).tipo).toBe('pergunta');
    expect(interpretarPrivado(texto).tipo).toBe('pergunta');
  });
  it('adicionar + mandar no grupo', () => {
    expect(interpretar('adicione kaio na lista e mande no grupo').tipo).toBe('pergunta');
    expect(interpretar('adicionar Caio - 2,5 e depois manda a lista').tipo).toBe('pergunta');
  });
  it('"cadastre X como Y, são a mesma pessoa" não vira nome: vai para a IA', () => {
    for (const t of ['Cadastre beto silva como beto, sao a mesma pessoa', 'cadastra o Dudu Lima como Dudu que é ele mesmo', 'cadastre Caio Souza igual ao Caio']) {
      expect([t, interpretar(t).tipo]).toEqual([t, 'pergunta']);
      expect([t, interpretarPrivado(t).tipo]).toEqual([t, 'pergunta']);
    }
  });
  it('"esses jogadores" nunca é nome: com cabeçalho cadastra só as pessoas; sem dar para separar, vai para a IA', () => {
    const dois = { tipo: 'cadastrar', pessoas: [{ nome: 'Zeca', nota: 3 }, { nome: 'Nando', nota: 2 }], excedeu: false };
    expect(interpretar('cadastra esses jogadores:\nZeca - 3\nNando - 2')).toEqual(dois);
    expect(interpretar('adicionar esses jogadores: Zeca - 3, Nando - 2')).toEqual(dois);
    for (const t of ['cadastra esses jogadores com nota 3:\nZeca\nNando', 'remove esses jogadores da lista', 'confirmar estes jogadores']) expect([t, interpretar(t).tipo]).toEqual([t, 'pergunta']);
  });
  it('listas simples continuam no comando fixo', () => {
    expect(interpretar('cadastre kaio com nota 4')).toEqual({ tipo: 'cadastrar', pessoas: [{ nome: 'Kaio', nota: 4 }], excedeu: false });
    expect(interpretar('cadastrar Caio - 2,5 João da Silva - 3').tipo).toBe('cadastrar');
    expect(interpretar('cadastrar Caio')).toMatchObject({ tipo: 'cadastrar', pessoas: [{ nome: 'Caio', nota: null }] });
    expect(interpretar('adicionar Caio, Pedro e João')).toMatchObject({ tipo: 'adicionar', nomes: ['Caio', 'Pedro', 'João'] });
    expect(interpretar('adicionar jonatha diarista')).toEqual({ tipo: 'adicionar', nome: 'jonatha' });
  });
});
