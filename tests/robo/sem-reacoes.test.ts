import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const ler = (f: string) => readFileSync(`src/robo/${f}`, 'utf8');

describe('reações', () => {
  it('só o comprovante ganha ✅ (01/12: a conta caiu logo depois de reagir a pedidos)', () => {
    const usam = readdirSync('src/robo').filter((f) => f.endsWith('.ts') && /\breagir\w*\s*[?(.]|\.react\(/u.test(ler(f)));
    expect(usam.sort()).toEqual(['principal.ts', 'whatsapp-zapgate.ts', 'whatsapp.ts']);
    const chamadas = ler('principal.ts').match(/\breagir\w*\s*(?:\?\.)?\(/gu) ?? [];
    expect(chamadas).toHaveLength(1);
    const doComprovante = ler('principal.ts').split('const talvezComprovante')[1].split('const talvezLembrete')[0];
    expect(doComprovante).toContain(".reagir?.(m.grupoId, m.id!, '✅')");
  });
});
