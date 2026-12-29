import { describe, expect, it } from 'vitest';
import { canTransition, type PaymentStatus } from '../../src/modules/payments/payment-state.js';

const ALL: PaymentStatus[] = ['creating', 'pending', 'approved', 'declined', 'failed', 'cancelled', 'expired'];

describe('estados do pagamento', () => {
  it('só aprova o que está pendente', () => {
    expect(ALL.filter((from) => canTransition(from, 'approved'))).toEqual(['pending']);
  });

  it.each(ALL.slice(2))('%s é final', (from) => {
    expect(ALL.filter((to) => canTransition(from, to))).toEqual([]);
  });

  it('nunca volta para a criação nem repete o próprio estado', () => {
    for (const from of ALL) expect([canTransition(from, 'creating'), canTransition(from, from)]).toEqual([false, false]);
  });
});
