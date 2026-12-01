import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

describe('reações', () => {
  it('o robô não reage a mensagens (01/12: a conta caiu logo depois de reagir)', () => {
    const codigo = readdirSync('src/robo').filter((f) => f.endsWith('.ts')).map((f) => readFileSync(`src/robo/${f}`, 'utf8')).join('\n');
    expect(codigo).not.toMatch(/\.react\(|\breagir\w*\s*[?(:]/u);
  });
});
