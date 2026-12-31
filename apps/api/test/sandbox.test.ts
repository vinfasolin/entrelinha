import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createSandbox } from '../../sandbox/src/app.js';
import { JuntosSeFazGateway } from '../src/modules/payments/juntosefaz-gateway.js';

// Integração por HTTP real: o adaptador de produção contra o sandbox local.
const input = { method: 'pix' as const, amountCents: 18990, reference: 'ref-1', description: 'Pedido' };
let server: Server;
let origin: string;

const gateway = (token = 'certo') =>
  new JuntosSeFazGateway({ baseUrl: `${origin}/gateway/api/v1`, token, timeoutMs: 200 });
const setScenario = (scenario: string) =>
  fetch(`${origin}/_sandbox/scenario`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ scenario }),
  });

beforeAll(async () => {
  server = createSandbox({ token: 'certo', slowMs: 1000 }).listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => {
  server.close();
  server.closeAllConnections();
});
beforeEach(() => setScenario('normal'));

describe('adaptador contra o sandbox local', () => {
  it('cria o Pix e aplica cada decisão', async () => {
    const payment = await gateway().create(input);
    expect(payment).toMatchObject({ status: 'pending', pixCode: `SIMULATED_PIX_NOT_PAYABLE_${payment.id}` });
    expect((await gateway().act(payment.id, 'approve')).status).toBe('approved');
    expect((await gateway().act(payment.id, 'decline')).status).toBe('declined');
    expect((await gateway().act(payment.id, 'cancel')).status).toBe('cancelled');
  });

  it('identifica o provedor pelo endereço', () => {
    expect(gateway().name).toBe('sandbox-local');
    const official = new JuntosSeFazGateway({
      baseUrl: 'https://www.juntosefaz.com.br/gateway/api/v1', token: 'x', timeoutMs: 1,
    });
    expect(official.name).toBe('juntosefaz');
  });

  it('recusa token inválido', async () => {
    await expect(gateway('errado').create(input)).rejects.toMatchObject({ reason: 'http', message: 'HTTP 401' });
  });

  it('segue a documentação: valida o valor e não guarda estado', async () => {
    const headers = { Authorization: 'Bearer certo', 'Content-Type': 'application/json' };
    const url = `${origin}/gateway/api/v1/payments`;
    const invalid = await fetch(url, { method: 'POST', headers, body: '{"amount":0}' });
    expect([invalid.status, await invalid.json()]).toEqual([422, { error: 'invalid_amount' }]);
    const { id } = await gateway().create(input);
    await gateway().act(id, 'approve');
    expect(await (await fetch(`${url}/${id}`, { headers })).json()).toMatchObject({ id, status: 'pending' });
  });

  it.each([
    ['slow', 'timeout'],
    ['unavailable', 'http'],
    ['rate_limited', 'http'],
    ['invalid_response', 'invalid_response'],
  ])('cenário %s vira erro %s', async (scenario, reason) => {
    await setScenario(scenario);
    await expect(gateway().create(input)).rejects.toMatchObject({ reason });
  });
});
