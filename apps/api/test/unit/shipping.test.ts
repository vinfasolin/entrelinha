import { describe, expect, it } from 'vitest';
import { estimate } from '../../src/modules/shipping/rates.js';
import { stateOf, zipField } from '../../src/modules/shipping/zip.js';

describe('UF pelo CEP', () => {
  it.each([
    ['01310100', 'SP'], ['19999999', 'SP'], ['20000000', 'RJ'], ['69005010', 'AM'], ['69300000', 'RR'], ['69400000', 'AM'],
    ['69900000', 'AC'], ['70040010', 'DF'], ['72800000', 'GO'], ['73000000', 'DF'], ['73700000', 'GO'], ['99999999', 'RS'],
  ])('%s é %s', (zip, state) => expect(stateOf(zip)).toBe(state));

  it('não inventa UF para faixa inexistente', () => {
    expect([stateOf('00000000'), stateOf('00999999')]).toEqual([undefined, undefined]);
  });

  it('valida o campo e explica o erro', () => {
    expect(zipField.parse('01310-100')).toBe('01310100');
    const message = (zip: string) => zipField.safeParse(zip).error?.issues.map((i) => i.message);
    expect(message('123')).toEqual(['O CEP tem 8 dígitos.']);
    expect(message('00000-000')).toEqual(['Este CEP não existe.']);
  });
});

describe('frete estimado', () => {
  const economy = (grams: number, zip = '01310100') => estimate(zip, grams)[0]!.priceCents;

  it('cobra a mais só depois de cada 500 g', () => {
    expect([1, 500, 501, 1000, 1001].map((g) => economy(g))).toEqual([1290, 1290, 1590, 1590, 1890]);
  });

  it('atende todas as UFs, e a expressa é mais rápida e mais cara', () => {
    const zips = ['01', '20', '29', '30', '40', '49', '50', '57', '58', '59', '60', '64', '65', '66', '689', '69', '693', '699', '70', '74', '768', '77', '78', '79', '80', '88', '90'];
    const states = new Set(zips.map((z) => stateOf(z.padEnd(8, '0'))));
    expect(states.size).toBe(27);
    for (const zip of zips) {
      const [slow, fast] = estimate(zip.padEnd(8, '0'), 300);
      expect(fast!.priceCents, zip).toBeGreaterThan(slow!.priceCents);
      expect(fast!.days, zip).toBeLessThan(slow!.days);
    }
  });
});
