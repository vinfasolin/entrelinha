import { describe, expect, it, vi } from 'vitest';
import { loadEnv } from '../src/config/env.js';
import { JuntosSeFazGateway } from '../src/modules/payments/juntosefaz-gateway.js';

const input = { method: 'pix' as const, amountCents: 3990, reference: 'ref-1', description: 'Pedido' };
// Formato copiado da documentação pública do staging.
const documented = {
  amount: 39.9, currency: 'BRL', reference: 'ref-1', method: 'pix', id: 'payments_0123456789abcdef',
  type: 'payments', status: 'pending', environment: 'staging', simulated: true,
  created_at: '2026-01-01T12:00:00.000Z', pix_code: 'SIMULATED_PIX_NOT_PAYABLE_payments_0123456789abcdef',
};
const setup = (body: unknown, status = 201) => {
  const fetch = vi.fn(async (_url: string, _init: RequestInit) => Response.json(body, { status }));
  const gateway = new JuntosSeFazGateway({
    baseUrl: 'https://gateway.test/v1', token: 'segredo', timeoutMs: 1000, fetch: fetch as unknown as typeof globalThis.fetch,
  });
  return { gateway, fetch };
};

describe('JuntosSeFazGateway', () => {
  it('converte centavos, autentica e lê a resposta', async () => {
    const { gateway, fetch } = setup(documented);
    expect(await gateway.create(input)).toEqual({ id: documented.id, status: 'pending', pixCode: documented.pix_code });
    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe('https://gateway.test/v1/payments');
    expect(init.headers).toMatchObject({ Authorization: 'Bearer segredo' });
    expect(JSON.parse(init.body as string)).toMatchObject({ amount: 39.9, method: 'pix', reference: 'ref-1' });
  });

  it.each([
    ['valor divergente', { ...documented, amount: 1 }],
    ['status desconhecido', { ...documented, status: 'captured' }],
    ['corpo vazio', null],
  ])('recusa resposta com %s', async (_name, body) => {
    await expect(setup(body).gateway.create(input)).rejects.toMatchObject({ reason: 'invalid_response' });
  });

  it('trata erro HTTP e id trocado', async () => {
    await expect(setup({ error: 'unauthorized' }, 401).gateway.create(input)).rejects.toMatchObject({ reason: 'http' });
    await expect(setup({ ...documented, status: 'approved' }, 200).gateway.act('outro', 'approve')).rejects.toMatchObject({
      reason: 'invalid_response',
    });
  });
});

it('exige o token do gateway na inicialização', () => {
  expect(() => loadEnv({ DATABASE_URL: 'x', GATEWAY_BASE_URL: 'https://gateway.test' })).toThrow('GATEWAY_TOKEN');
});
