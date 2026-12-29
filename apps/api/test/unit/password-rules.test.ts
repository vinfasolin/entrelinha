import { describe, expect, it } from 'vitest';
import { missingRules } from '../../src/modules/auth/password-rules.js';

describe('senha segura', () => {
  it.each([
    ['Uma senha l0nga!', []],
    ['Ação2026#ok', []],
    ['Abc1!', ['10 caracteres']],
    ['uma senha l0nga!', ['letra maiúscula']],
    ['UMA SENHA L0NGA!', ['letra minúscula']],
    ['Uma senha longa!', ['número']],
    ['Uma senha l0nga', ['caractere especial']],
    ['123456789', ['10 caracteres', 'letra maiúscula', 'letra minúscula', 'caractere especial']],
    ['', ['10 caracteres', 'letra maiúscula', 'letra minúscula', 'número', 'caractere especial']],
  ])('%j: falta %j', (password, missing) => expect(missingRules(password)).toEqual(missing));

  it('acento decomposto não conta como caractere especial', () => {
    expect(missingRules('Canca\u0303o antiga 1')).toEqual(['caractere especial']);
  });
});
