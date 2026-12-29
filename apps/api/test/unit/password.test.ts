import { describe, expect, it } from 'vitest';
import { hashPassword, verifyPassword } from '../../src/modules/auth/password.js';

describe('senha', () => {
  it('confere a senha certa e recusa as parecidas', async () => {
    const stored = await hashPassword('uma senha longa');
    expect(await verifyPassword('uma senha longa', stored)).toBe(true);
    for (const wrong of ['uma senha long', 'Uma senha longa', 'uma senha longa ', '']) {
      expect(await verifyPassword(wrong, stored), JSON.stringify(wrong)).toBe(false);
    }
  });

  it('gera um hash diferente para a mesma senha, sem guardar o texto', async () => {
    const [a, b] = await Promise.all([hashPassword('uma senha longa'), hashPassword('uma senha longa')]);
    expect(a).not.toBe(b);
    expect(a).toMatch(/^scrypt\$[0-9a-f]{32}\$[0-9a-f]{64}$/);
    expect(a).not.toContain('senha');
  });

  it('aceita o mesmo acento digitado de formas diferentes', async () => {
    // Alguns teclados enviam "ã" como uma letra; outros, como "a" mais o til.
    expect(await verifyPassword('canc\u0061\u0303o antiga', await hashPassword('canc\u00e3o antiga'))).toBe(true);
  });

  it('recusa hash corrompido sem lançar erro', async () => {
    for (const stored of ['', 'scrypt$', 'scrypt$00$', 'texto puro']) expect(await verifyPassword('x', stored)).toBe(false);
  });
});
