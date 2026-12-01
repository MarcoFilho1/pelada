import { beforeEach, describe, expect, it } from 'vitest';
import type { DB } from '@/db/client';
import { agendar, lerAgendados, lerQuando, MAX_AGENDADOS, quandoEmTexto, tirarAgendados } from '@/robo/agendados';
import { createTestDb } from '../helpers/db';

const em = (s: string) => new Date(`${s}-03:00`);
const SEG = em('2026-11-30T14:00:00');

describe('lerQuando', () => {
  it.each([
    ['amanhã', '2026-12-01T10:00:00'],
    ['amanha as 10', '2026-12-01T10:00:00'],
    ['amanhã de manhã', '2026-12-01T10:00:00'],
    ['amanhã de tarde', '2026-12-01T15:00:00'],
    ['amanhã 9h30', '2026-12-01T09:30:00'],
    ['amanhã às 6 da tarde', '2026-12-01T18:00:00'],
    ['sexta', '2026-12-04T10:00:00'],
    ['sexta às 18h', '2026-12-04T18:00:00'],
    ['dia 2 ao meio dia', '2026-12-02T12:00:00'],
    ['hoje de noite', '2026-11-30T19:00:00'],
    ['às 18', '2026-11-30T18:00:00'],
    ['18h', '2026-11-30T18:00:00'],
    ['às 10', '2026-12-01T10:00:00'],
    ['daqui a 2 horas', '2026-11-30T16:00:00'],
    ['daqui a 30 minutos', '2026-11-30T14:30:00'],
  ])('%s', (t, d) => expect(lerQuando(t, SEG)).toEqual(em(d)));
  it('fora da hora, no passado e o que não é data', () => {
    expect(lerQuando('amanhã às 23h', SEG)).toBe('silencio');
    expect(lerQuando('amanhã às 6', SEG)).toBe('silencio');
    expect(lerQuando('hoje às 9h', SEG)).toBe('passou');
    for (const t of ['', 'depois', 'qualquer dia', 'às 45h']) expect(lerQuando(t, SEG)).toBeNull();
  });
  it('em texto', () => {
    expect(quandoEmTexto(em('2026-12-01T10:00:00'), SEG)).toBe('amanhã às 10h');
    expect(quandoEmTexto(em('2026-11-30T15:30:00'), SEG)).toBe('hoje às 15h30');
    expect(quandoEmTexto(em('2026-12-10T10:00:00'), SEG)).toBe('10/12 às 10h');
  });
});

describe('a agenda no banco', () => {
  let db: DB;
  beforeEach(async () => {
    db = await createTestDb();
  });
  it('guarda, ordena, tira e tem limite', async () => {
    await agendar(db, { em: '2026-12-02T13:00:00.000Z', oque: 'lembrar', quem: 1 }, SEG);
    await agendar(db, { em: '2026-12-01T13:00:00.000Z', oque: 'aviso', partes: ['oi'], quem: 0 }, SEG);
    expect((await lerAgendados(db)).map((a) => [a.id, a.oque])).toEqual([[2, 'aviso'], [1, 'lembrar']]);
    await tirarAgendados(db, [2], SEG);
    expect(await lerAgendados(db)).toHaveLength(1);
    for (let i = 0; i < MAX_AGENDADOS + 3; i++) await agendar(db, { em: `2026-12-05T13:00:0${i % 10}.000Z`, oque: 'lembrar', quem: 1 }, SEG);
    expect(await lerAgendados(db)).toHaveLength(MAX_AGENDADOS);
  });
});
