import { createHash, createHmac, randomUUID } from 'node:crypto';
import pg from 'pg';
import { pino } from 'pino';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { hashPassword } from '../src/modules/auth/password.js';
import { createApp } from '../src/app.js';
import { migrate } from '../src/db/migrate.js';
import { createPool, type Db } from '../src/db/pool.js';
import { GatewayError, type PaymentGateway } from '../src/modules/payments/gateway.js';
import { AddressLookup } from '../src/modules/shipping/address-lookup.js';
import { MelhorEnvio } from '../src/modules/shipping/melhor-envio.js';
import { FakeGateway } from './fake-gateway.js';

const ADMIN_URL =
  process.env.TEST_DATABASE_ADMIN_URL ?? 'postgres://entrelinha:entrelinha_dev@localhost:5433/entrelinha';
// Banco exclusivo, criado e apagado aqui: os testes nunca tocam os dados de desenvolvimento.
const TEST_DB = `entrelinha_test_${process.pid}`;

const WEBHOOK_SECRET = 'segredo_de_teste_0123456789';

let db: Db;
let gateway: PaymentGateway;
let variantId: number;

const env = { ORDER_TTL_MINUTES: 15, ENABLE_PAYMENT_SIMULATION: true, TRUST_PROXY_HOPS: 0, WEBHOOK_SECRET, COOKIE_SECURE: false };
const build = (overrides = {}) =>
  createApp({ db, gateway, env: { ...env, ...overrides }, log: pino({ level: 'silent' }), writesPerMinute: 1000, loginsPerMinute: 1000 });

const body = (quantity = 1) => ({
  customer: { name: 'Clarice Teste', email: 'clarice@example.com', phone: '(11) 91234-5678' },
  shipping: { zip: '01310-100', street: 'Av. Paulista', number: '1000', district: 'Bela Vista', city: 'São Paulo', state: 'sp' },
  items: [{ variantId, quantity }],
});
type App = ReturnType<typeof build>['app'];
// Quem compra nos testes: toda compra pertence a uma conta. `.set('Cookie', …)` troca de pessoa.
const TOKEN = 'a'.repeat(64);
const BUYER = `entrelinha_session=${TOKEN}`;
const post = (app: App, path: string, payload: object = {}) =>
  request(app).post(`/api/v1${path}`).set('Cookie', BUYER).send(payload);
const get = (app: App, path: string) => request(app).get(`/api/v1${path}`).set('Cookie', BUYER);
const createOrder = async (app: App, quantity = 1) => {
  const res = await post(app, '/orders', body(quantity)).set('Idempotency-Key', randomUUID());
  expect(res.status).toBe(201);
  return res.body.data.id as string;
};
const stock = async () =>
  (await db.query('SELECT stock FROM product_variants WHERE id = $1', [variantId])).rows[0].stock as number;

async function admin(sql: string) {
  const client = new pg.Client(ADMIN_URL);
  await client.connect();
  await client.query(sql).finally(() => client.end());
}

beforeAll(async () => {
  await admin(`CREATE DATABASE ${TEST_DB}`);
  const url = new URL(ADMIN_URL);
  url.pathname = `/${TEST_DB}`;
  db = createPool(url.href);
  await migrate(db);
  variantId = (await db.query('SELECT id FROM product_variants ORDER BY id LIMIT 1')).rows[0].id;
});
afterAll(async () => {
  await db?.end();
  await admin(`DROP DATABASE IF EXISTS ${TEST_DB}`);
});
beforeEach(async () => {
  gateway = new FakeGateway();
  await db.query('TRUNCATE webhook_events, payment_events, payments, order_items, orders, addresses, sessions, users');
  const buyer = await db.query(`INSERT INTO users (name, email, password_hash) VALUES ('Compra Teste', 'compra@example.com', '-') RETURNING id`);
  await db.query(`INSERT INTO sessions VALUES ($1, $2, now() + interval '1 day')`, [createHash('sha256').update(TOKEN).digest('hex'), buyer.rows[0].id]);
  await db.query('UPDATE product_variants SET stock = 5 WHERE id = $1', [variantId]);
});

describe('catálogo', () => {
  it('filtra por categoria e recusa categoria desconhecida', async () => {
    const { app } = build();
    const res = await request(app).get('/api/v1/products?category=acessorios');
    expect(res.body.data).toHaveLength(3);
    expect(res.body.data[0].photos[0]).toEqual({
      url: expect.stringMatching(/^\/fotos\/.+-1\.webp$/), thumbUrl: expect.stringMatching(/-1-720\.webp$/), alt: expect.any(String),
    });
    expect((await request(app).get('/api/v1/products?category=x')).status).toBe(422);
    expect((await request(app).get('/api/v1/products/nao-existe')).status).toBe(404);
  });

  it('busca sem acento, trata curingas como texto e ordena', async () => {
    const { app } = build();
    const names = async (query: string) =>
      (await request(app).get(`/api/v1/products?${query}`)).body.data.map((p: { name: string }) => p.name);
    expect(await names('q=BONE')).toEqual(['Boné Parênteses']);
    expect(await names('q=_')).toEqual([]);
    expect(await names('q=nada-disso')).toEqual([]);
    const prices = (await request(app).get('/api/v1/products?sort=price_desc')).body.data.map((p: { priceCents: number }) => p.priceCents);
    expect(prices).toEqual([...prices].sort((a, b) => b - a));
    expect((await request(app).get('/api/v1/products?sort=id;drop')).status).toBe(422);
  });
});

describe('entrega', () => {
  const lookup = (replies: (() => Response)[]) => {
    const urls: string[] = [];
    const fetcher = (async (url: string) => {
      urls.push(url);
      return replies.shift()!();
    }) as unknown as typeof fetch;
    return { urls, addresses: new AddressLookup(pino({ level: 'silent' }), fetcher) };
  };
  const paulista = { logradouro: 'Avenida Paulista', bairro: 'Bela Vista', localidade: 'São Paulo', uf: 'SP' };
  const withAddresses = (addresses: AddressLookup) =>
    createApp({ db, gateway, env, addresses, log: pino({ level: 'silent' }) }).app;

  it('busca o endereço uma vez e guarda a resposta', async () => {
    const { urls, addresses } = lookup([() => Response.json(paulista)]);
    const app = withAddresses(addresses);
    for (const zip of ['01310-100', '01310100']) {
      const res = await request(app).get(`/api/v1/shipping/address/${zip}`);
      expect(res.body.data).toEqual({ zip: '01310100', street: 'Avenida Paulista', district: 'Bela Vista', city: 'São Paulo', state: 'SP' });
    }
    expect(urls).toHaveLength(1);
  });

  it('usa o segundo serviço quando o primeiro falha e recusa resposta incoerente', async () => {
    const down = () => new Response('', { status: 503 });
    const backup = { street: 'Avenida Paulista', neighborhood: 'Bela Vista', city: 'São Paulo', state: 'SP' };
    const good = lookup([down, () => Response.json(backup)]);
    expect((await request(withAddresses(good.addresses)).get('/api/v1/shipping/address/01310100')).body.data.city).toBe('São Paulo');
    const wrong = lookup([down, () => Response.json({ ...backup, state: 'PR' })]);
    expect((await request(withAddresses(wrong.addresses)).get('/api/v1/shipping/address/01310100')).status).toBe(502);
  });

  it('distingue CEP inexistente de CEP inválido', async () => {
    const { addresses } = lookup([() => Response.json({ erro: 'true' })]);
    const app = withAddresses(addresses);
    expect((await request(app).get('/api/v1/shipping/address/99999999')).status).toBe(404);
    expect((await request(app).get('/api/v1/shipping/address/123')).status).toBe(422);
    expect((await request(app).get('/api/v1/shipping/address/00000000')).status).toBe(422);
  });

  it('cobra por região e peso', async () => {
    const { app } = build();
    const prices = async (zip: string, quantity: number) =>
      (await request(app).get(`/api/v1/shipping/quote?zip=${zip}&items=${variantId}:${quantity}`)).body.data
        .map((o: { priceCents: number }) => o.priceCents);
    expect(await prices('01310100', 1)).toEqual([1290, 1990]);
    expect(await prices('01310100', 5)).toEqual([1590, 2590]); // 1 kg
    expect(await prices('69005010', 1)).toEqual([2990, 5290]);
    expect((await request(app).get('/api/v1/shipping/quote?zip=01310100&items=999999:1')).status).toBe(422);
    expect((await request(app).get('/api/v1/shipping/quote?zip=01310100&items=x')).status).toBe(422);
  });

  it('recalcula o frete no pedido e confere a UF com o CEP', async () => {
    const { app } = build();
    const send = (payload: object) => post(app, '/orders', payload).set('Idempotency-Key', randomUUID());
    const express = await send({ ...body(), delivery: 'express', shippingCents: 1 });
    expect(express.body.data).toMatchObject({ totalCents: 8990 + 1990, delivery: { service: 'express', priceCents: 1990, days: 1 } });
    const wrong = await send({ ...body(), shipping: { ...body().shipping, state: 'RJ' } });
    expect(wrong.body.error.fields).toEqual([{ path: 'shipping.state', message: 'A UF não corresponde ao CEP.' }]);
  });
});

describe('cotação na transportadora', () => {
  // Formato da documentação do Melhor Envio.
  const answer = [
    { id: 2, name: 'SEDEX', price: '40.00', custom_price: '46.23', custom_delivery_time: 4 },
    { id: 1, name: 'PAC', price: '37.79', custom_price: '37.79', custom_delivery_time: 9 },
  ];
  const withCarrier = (replies: (() => Response)[]) => {
    const calls: { url: string; init: RequestInit }[] = [];
    const carrier = new MelhorEnvio({
      baseUrl: 'https://frete.example', token: 'token-de-teste', contact: 'contato@example.com', originZip: '01310100',
      fetch: (async (url: string, init: RequestInit) => {
        calls.push({ url, init });
        return replies.shift()!();
      }) as unknown as typeof fetch,
    });
    const { app } = createApp({ db, gateway, env, carrier, log: pino({ level: 'silent' }), writesPerMinute: 1000 });
    const quote = async () => (await request(app).get(`/api/v1/shipping/quote?zip=20040002&items=${variantId}:2`)).body.data;
    return { app, calls, quote };
  };
  const rio = () => ({ ...body(2), shipping: { ...body().shipping, zip: '20040002', city: 'Rio de Janeiro', state: 'RJ' } });

  it('envia medidas e peso, sem dados de quem compra, e usa a mesma cotação no pedido', async () => {
    const { app, calls, quote } = withCarrier([() => Response.json(answer)]);
    expect(await quote()).toEqual([
      { service: 'economy', name: 'PAC', priceCents: 3779, days: 9, source: 'melhor-envio' },
      { service: 'express', name: 'SEDEX', priceCents: 4623, days: 4, source: 'melhor-envio' },
    ]);
    const res = await post(app, '/orders', { ...rio(), delivery: 'express', expectedShippingCents: 4623 }).set('Idempotency-Key', randomUUID());
    expect(res.body.data).toMatchObject({ totalCents: 2 * 8990 + 4623, delivery: { service: 'express', priceCents: 4623, days: 4 } });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe('https://frete.example/api/v2/me/shipment/calculate');
    expect(JSON.parse(calls[0]!.init.body as string)).toEqual({
      from: { postal_code: '01310100' }, to: { postal_code: '20040002' }, services: '1,2',
      options: { receipt: false, own_hand: false },
      products: [{ id: String(variantId), width: 25, height: 3, length: 30, weight: 0.2, insurance_value: 89.9, quantity: 2 }],
    });
  });

  it('usa a estimativa quando a transportadora falha, sem insistir a cada cliente', async () => {
    const { calls, quote } = withCarrier([() => new Response('', { status: 401 })]);
    for (const _ of [1, 2]) expect((await quote())[0]).toMatchObject({ priceCents: 1790, source: 'estimate' });
    expect(calls).toHaveLength(1);
  });

  it('ignora serviço que não atende o trecho', async () => {
    const { quote } = withCarrier([() => Response.json([answer[1], { id: 2, name: 'SEDEX', error: 'Trecho não atendido.' }])]);
    expect((await quote()).map((o: { name: string }) => o.name)).toEqual(['PAC']);
  });

  it('recusa o pedido se o frete não for mais o que a pessoa viu', async () => {
    const { app } = build();
    const before = await stock();
    const res = await post(app, '/orders', { ...rio(), expectedShippingCents: 1 }).set('Idempotency-Key', randomUUID());
    expect([res.status, res.body.error.code]).toEqual([409, 'shipping_changed']);
    expect(await stock()).toBe(before);
  });
});

describe('criação do pedido', () => {
  it('calcula o total no servidor, ignora preço do cliente e reserva o estoque', async () => {
    const { app } = build();
    const res = await post(app, '/orders', { ...body(2), totalCents: 1 }).set('Idempotency-Key', randomUUID());
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ status: 'awaiting_payment', totalCents: 17980 + 1290, customerEmail: 'c•••@example.com', delivery: { service: 'economy', priceCents: 1290 } });
    expect(await stock()).toBe(3);
  });

  it('aponta os campos inválidos', async () => {
    const { app } = build();
    const res = await post(app, '/orders', { ...body(), customer: { name: 'Clarice', email: 'x', phone: '1' } }).set(
      'Idempotency-Key', randomUUID(),
    );
    expect(res.status).toBe(422);
    expect(res.body.error.fields.map((f: { path: string }) => f.path)).toEqual(['customer.email', 'customer.phone']);
  });

  it('é idempotente mesmo com requisições simultâneas', async () => {
    const { app } = build();
    const key = randomUUID();
    const all = await Promise.all([1, 2, 3].map(() => post(app, '/orders', body()).set('Idempotency-Key', key)));
    expect(new Set(all.map((r) => r.body.data.id)).size).toBe(1);
    expect(await stock()).toBe(4);
    expect((await post(app, '/orders', body(2)).set('Idempotency-Key', key)).status).toBe(409);
  });

  it('não vende acima do estoque sob concorrência', async () => {
    const { app } = build();
    const all = await Promise.all(
      Array.from({ length: 8 }, () => post(app, '/orders', body()).set('Idempotency-Key', randomUUID())),
    );
    expect(all.filter((r) => r.status === 201)).toHaveLength(5);
    expect(all.filter((r) => r.status === 409)).toHaveLength(3);
    expect(await stock()).toBe(0);
  });
});

describe('conta na compra', () => {
  it('recusa pedido sem conta e não reserva estoque', async () => {
    const res = await request(build().app).post('/api/v1/orders').set('Idempotency-Key', randomUUID()).send(body());
    expect([res.status, res.body.error.code]).toEqual([401, 'unauthenticated']);
    expect(await stock()).toBe(5);
  });

  it('a primeira compra guarda o telefone e o endereço padrão; as outras não repetem o endereço', async () => {
    const { app } = build();
    await createOrder(app);
    expect((await get(app, '/auth/me')).body.data.phone).toBe('11912345678');
    const { data } = (await get(app, '/addresses')).body;
    expect(data).toEqual([{
      id: expect.any(String), label: 'Principal', isDefault: true, zip: '01310100', street: 'Av. Paulista', number: '1000',
      complement: '', district: 'Bela Vista', city: 'São Paulo', state: 'SP',
    }]);
    await Promise.all([createOrder(app), createOrder(app)]);
    expect((await get(app, '/addresses')).body.data).toHaveLength(1);
  });

  it('compras simultâneas de uma conta nova deixam um só endereço', async () => {
    const { app } = build();
    await Promise.all([1, 2, 3, 4].map(() => createOrder(app)));
    expect((await get(app, '/addresses')).body.data).toHaveLength(1);
  });

  it('pedido recusado não guarda nada', async () => {
    const { app } = build();
    expect((await post(app, '/orders', body(9)).set('Idempotency-Key', randomUUID())).status).toBe(409);
    expect((await get(app, '/addresses')).body.data).toEqual([]);
    expect((await get(app, '/auth/me')).body.data.phone).toBeNull();
  });
});

describe('endereços', () => {
  const home = { label: ' Casa ', ...body().shipping, complement: 'Apto 12' };
  const work = { ...home, label: 'Trabalho', zip: '20040002', city: 'Rio de Janeiro', state: 'RJ' };
  const list = async (app: App) =>
    (await get(app, '/addresses')).body.data.map((a: { label: string; isDefault: boolean }) => (a.isDefault ? `*${a.label}` : a.label));
  const change = (app: App, method: 'put' | 'delete', id: string, payload?: object) =>
    request(app)[method](`/api/v1/addresses/${id}`).set('Cookie', BUYER).send(payload);

  it('salva, edita, troca o padrão e exclui', async () => {
    const { app } = build();
    const first = await post(app, '/addresses', home);
    expect(first.status).toBe(201);
    expect(first.body.data).toMatchObject({ label: 'Casa', isDefault: true, state: 'SP', complement: 'Apto 12' });
    const second = (await post(app, '/addresses', work)).body.data;
    expect(await list(app)).toEqual(['*Casa', 'Trabalho']);
    expect((await post(app, `/addresses/${second.id}/default`)).body.data.isDefault).toBe(true);
    expect(await list(app)).toEqual(['*Trabalho', 'Casa']);
    const edited = await change(app, 'put', second.id, { ...work, label: 'Escritório', number: '5' });
    expect(edited.body.data).toMatchObject({ label: 'Escritório', number: '5', isDefault: true });
    // Sem o padrão, o que sobra assume o lugar.
    expect((await change(app, 'delete', second.id)).status).toBe(204);
    expect(await list(app)).toEqual(['*Casa']);
    expect((await change(app, 'delete', second.id)).status).toBe(404);
  });

  it('valida os campos', async () => {
    const { app } = build();
    const res = await post(app, '/addresses', { ...home, label: ' ', number: '' });
    expect([res.status, res.body.error.fields]).toEqual([422, [
      { path: 'label', message: 'Dê um nome ao endereço.' }, { path: 'number', message: 'Informe o número.' },
    ]]);
    expect((await post(app, '/addresses', { ...home, state: 'RJ' })).body.error.fields).toEqual([{ path: 'state', message: 'A UF não corresponde ao CEP.' }]);
  });

  it('ninguém vê nem muda o endereço de outra conta', async () => {
    const { app } = build();
    const { id } = (await post(app, '/addresses', home)).body.data;
    const other = await signUp(app, 'Machado');
    expect((await other.get('/api/v1/addresses')).body.data).toEqual([]);
    expect((await other.put(`/api/v1/addresses/${id}`).send(work)).status).toBe(404);
    expect((await other.post(`/api/v1/addresses/${id}/default`)).status).toBe(404);
    expect((await other.delete(`/api/v1/addresses/${id}`)).status).toBe(404);
    for (const method of ['get', 'post'] as const) expect((await request(app)[method]('/api/v1/addresses')).status).toBe(401);
    expect(await list(app)).toEqual(['*Casa']);
  });

  it('tem limite, e pedidos simultâneos mantêm um só padrão', async () => {
    const { app } = build();
    const all = await Promise.all(Array.from({ length: 12 }, () => post(app, '/addresses', home)));
    expect(all.filter((r) => r.status === 201)).toHaveLength(10);
    expect(all.filter((r) => r.body.error?.code === 'address_limit')).toHaveLength(2);
    await Promise.all(all.slice(0, 10).filter((r) => r.status === 201).map((r) => post(app, `/addresses/${r.body.data.id}/default`)));
    expect((await list(app)).filter((label: string) => label.startsWith('*'))).toHaveLength(1);
  });
});

describe('pagamento', () => {
  it('vai do Pix pendente ao pedido pago e registra a trilha', async () => {
    const { app } = build();
    const id = await createOrder(app);
    const started = await post(app, `/orders/${id}/payments`);
    expect(started.status).toBe(201);
    expect(started.body.data.payment).toMatchObject({ status: 'pending', amountCents: 8990 + 1290 });

    const paid = await post(app, `/orders/${id}/simulate`, { action: 'approve' });
    expect(paid.body.data).toMatchObject({ status: 'paid', payment: { status: 'approved' } });
    const events = await db.query('SELECT to_status FROM payment_events ORDER BY id');
    expect(events.rows.map((e) => e.to_status)).toEqual(['creating', 'pending', 'approved']);

    expect((await post(app, `/orders/${id}/cancel`)).status).toBe(409);
    expect(await stock()).toBe(4);
  });

  it.each(['credit_card', 'debit_card', 'boleto'])('aceita %s simulado, sem código Pix', async (method) => {
    const { app } = build();
    const id = await createOrder(app);
    const started = await post(app, `/orders/${id}/payments`, { method });
    expect(started.status).toBe(201);
    expect(started.body.data.payment).toMatchObject({ method, status: 'pending', pixCode: null });
    await post(app, `/orders/${id}/simulate`, { action: 'decline' });
    // Depois da recusa, dá para trocar de meio.
    expect((await post(app, `/orders/${id}/payments`)).body.data.payment).toMatchObject({ method: 'pix', status: 'pending' });
    const { data } = (await get(app, `/orders/${id}/payments`)).body;
    expect(data.map((p: { method: string }) => p.method)).toEqual(['pix', method]);
  });

  it('recusa meio de pagamento desconhecido e ignora dados de cartão', async () => {
    const { app } = build();
    const id = await createOrder(app);
    const invalid = await post(app, `/orders/${id}/payments`, { method: 'cheque' });
    expect(invalid.status).toBe(422);
    expect(invalid.body.error.fields).toEqual([{ path: 'method', message: 'Escolha Pix, cartão ou boleto.' }]);
    await post(app, `/orders/${id}/payments`, { method: 'credit_card', cardNumber: '4111111111111111' });
    const { rows } = await db.query('SELECT row_to_json(p)::text AS row FROM payments p');
    expect(rows).toHaveLength(1);
    expect(rows[0].row).not.toContain('4111');
  });

  it('gera uma única cobrança com cliques simultâneos', async () => {
    const { app } = build();
    const id = await createOrder(app);
    await Promise.all([1, 2, 3, 4].map(() => post(app, `/orders/${id}/payments`)));
    expect((await db.query('SELECT 1 FROM payments')).rowCount).toBe(1);
  });

  it('permite nova tentativa após recusa', async () => {
    const { app } = build();
    const id = await createOrder(app);
    await post(app, `/orders/${id}/payments`);
    const declined = await post(app, `/orders/${id}/simulate`, { action: 'decline' });
    expect(declined.body.data).toMatchObject({ status: 'awaiting_payment', payment: { status: 'declined' } });
    expect((await post(app, `/orders/${id}/payments`)).status).toBe(201);
  });

  it('cancela e devolve o estoque uma única vez', async () => {
    const { app } = build();
    const id = await createOrder(app, 2);
    await post(app, `/orders/${id}/payments`);
    expect((await post(app, `/orders/${id}/cancel`)).body.data.status).toBe('cancelled');
    expect((await post(app, `/orders/${id}/cancel`)).status).toBe(409);
    expect(await stock()).toBe(5);
  });

  it('expira o pedido, devolve o estoque e impede aprovação tardia', async () => {
    const { app, payments } = build();
    const id = await createOrder(app);
    await post(app, `/orders/${id}/payments`);
    await db.query(`UPDATE orders SET expires_at = now() - interval '1 second'`);
    expect((await post(app, `/orders/${id}/simulate`, { action: 'approve' })).status).toBe(409);
    expect(await payments.expireOverdue()).toBe(1);
    const res = await get(app, `/orders/${id}`);
    expect(res.body.data).toMatchObject({ status: 'expired', payment: { status: 'expired' } });
    expect(await stock()).toBe(5);
  });

  it('não aprova se o pedido vencer durante a chamada ao gateway', async () => {
    const { app } = build();
    const id = await createOrder(app);
    await post(app, `/orders/${id}/payments`);
    gateway.act = async (remoteId) => {
      await db.query(`UPDATE orders SET expires_at = now() - interval '1 second'`);
      return { id: remoteId, status: 'approved', pixCode: null };
    };
    expect((await post(app, `/orders/${id}/simulate`, { action: 'approve' })).status).toBe(409);
    expect((await get(app, `/orders/${id}`)).body.data.status).toBe('awaiting_payment');
  });

  it('falha do gateway vira 502, não aprova nada e permite repetir', async () => {
    const { app } = build();
    const id = await createOrder(app);
    const original = gateway.create.bind(gateway);
    gateway.create = async () => {
      throw new GatewayError('http', 'HTTP 500');
    };
    expect((await post(app, `/orders/${id}/payments`)).status).toBe(502);
    expect((await get(app, `/orders/${id}`)).body.data.payment.status).toBe('failed');
    gateway.create = original;
    expect((await post(app, `/orders/${id}/payments`)).status).toBe(201);
  });

  it('esconde a simulação quando desativada', async () => {
    const { app } = build({ ENABLE_PAYMENT_SIMULATION: false });
    const id = await createOrder(app);
    await post(app, `/orders/${id}/payments`);
    expect((await post(app, `/orders/${id}/simulate`, { action: 'approve' })).status).toBe(404);
  });
});

const person = (name: string) => ({ name: `${name} Teste`, email: `${name.toLowerCase()}@example.com`, password: 'Uma senha l0nga!' });
async function signUp(app: App, name: string) {
  const agent = request.agent(app);
  expect((await agent.post('/api/v1/auth/register').send(person(name))).status).toBe(201);
  return agent;
}

describe('documentação', () => {
  it('serve o contrato em JSON e como página', async () => {
    const { app } = build();
    expect((await request(app).get('/api/v1/openapi.json')).body.openapi).toMatch(/^3\.1/);
    const page = await request(app).get('/api/v1/docs/');
    expect(page.status).toBe(200);
    expect(page.text).toContain('Entrelinha API');
  });
});

describe('meus dados', () => {
  const put = (agent: Awaited<ReturnType<typeof signUp>>, path: string, body: object) => agent.put(`/api/v1/auth${path}`).send(body);
  const password = 'Uma senha l0nga!';

  it('altera nome e telefone', async () => {
    const agent = await signUp(build().app, 'Clarice');
    const saved = await put(agent, '/me', { name: ' Clarice Lispector ', phone: '(11) 98888-7777', role: 'admin' });
    expect(saved.body.data).toEqual({ name: 'Clarice Lispector', email: 'clarice@example.com', role: 'customer', phone: '11988887777' });
    expect((await put(agent, '/me', { name: 'Clarice Lispector', phone: null })).body.data.phone).toBeNull();
    const invalid = await put(agent, '/me', { name: 'A', phone: '1' });
    expect(invalid.status).toBe(422);
    expect(invalid.body.error.fields.map((f: { path: string }) => f.path)).toEqual(['name', 'phone']);
  });

  it('troca o e-mail só com a senha atual e sem repetir o de outra conta', async () => {
    const { app } = build();
    await signUp(app, 'Ana');
    const agent = await signUp(app, 'Clarice');
    const wrong = await put(agent, '/email', { email: 'nova@example.com', currentPassword: 'errada' });
    expect(wrong.status).toBe(422);
    expect(wrong.body.error.fields).toEqual([{ path: 'currentPassword', message: 'Senha atual incorreta.' }]);
    expect((await put(agent, '/email', { email: 'ANA@example.com', currentPassword: password })).body.error.code).toBe('email_taken');
    expect((await put(agent, '/email', { email: 'Nova@Example.com', currentPassword: password })).body.data.email).toBe('nova@example.com');
    expect((await post(app, '/auth/login', { email: 'nova@example.com', password })).status).toBe(200);
    expect((await post(app, '/auth/login', { email: 'clarice@example.com', password })).status).toBe(401);
  });

  it('troca a senha, mantém esta sessão e encerra as outras', async () => {
    const { app } = build();
    const agent = await signUp(app, 'Clarice');
    const other = request.agent(app);
    await other.post('/api/v1/auth/login').send({ email: 'clarice@example.com', password }).expect(200);
    const next = 'Outra senha 2026#';
    expect((await put(agent, '/password', { currentPassword: 'errada', newPassword: next })).status).toBe(422);
    expect((await put(agent, '/password', { currentPassword: password, newPassword: 'fraca' })).status).toBe(422);
    expect((await put(agent, '/password', { currentPassword: password, newPassword: next })).status).toBe(204);
    expect((await agent.get('/api/v1/auth/me')).body.data).not.toBeNull();
    expect((await other.get('/api/v1/auth/me')).body.data).toBeNull();
    expect((await post(app, '/auth/login', { email: 'clarice@example.com', password })).status).toBe(401);
    expect((await post(app, '/auth/login', { email: 'clarice@example.com', password: next })).status).toBe(200);
  });

  it('exige sessão', async () => {
    const { app } = build();
    for (const path of ['me', 'email', 'password']) expect((await request(app).put(`/api/v1/auth/${path}`).send({})).status).toBe(401);
  });
});

describe('contas', () => {
  it('cria conta, entra, sai e nunca devolve a senha', async () => {
    const { app } = build();
    const agent = await signUp(app, 'Clarice');
    const me = await agent.get('/api/v1/auth/me');
    expect(me.body.data).toEqual({ name: 'Clarice Teste', email: 'clarice@example.com', role: 'customer', phone: null });
    await agent.post('/api/v1/auth/logout').expect(204);
    expect((await agent.get('/api/v1/auth/me')).body.data).toBeNull();

    const login = await post(app, '/auth/login', { email: 'CLARICE@example.com', password: 'Uma senha l0nga!' });
    expect(login.status).toBe(200);
    expect(login.headers['set-cookie']![0]).toMatch(/HttpOnly; SameSite=Lax/);
    const stored = await db.query(`SELECT password_hash, token_hash FROM users JOIN sessions ON user_id = id WHERE email = 'clarice@example.com'`);
    expect(stored.rows[0].password_hash).toMatch(/^scrypt\$/);
    expect(login.headers['set-cookie']![0]).not.toContain(stored.rows[0].token_hash);
  });

  it('dá a mesma resposta para senha errada e e-mail desconhecido', async () => {
    const { app } = build();
    await signUp(app, 'Clarice');
    const wrong = await post(app, '/auth/login', { email: 'clarice@example.com', password: 'errada' });
    const unknown = await post(app, '/auth/login', { email: 'ninguem@example.com', password: 'errada' });
    expect([wrong.status, wrong.body]).toEqual([401, unknown.body]);
    expect((await post(app, '/auth/register', person('Clarice'))).status).toBe(409);
    expect((await post(app, '/auth/register', { ...person('Ana'), password: 'curta' })).status).toBe(422);
  });

  it.each([
    ['nome curto', { name: 'Al' }, 'name', 'Informe seu nome completo.'],
    ['nome só com espaços', { name: '     ' }, 'name', 'Informe seu nome completo.'],
    ['e-mail sem domínio', { email: 'clarice@' }, 'email', 'E-mail inválido.'],
    ['sem e-mail', { email: undefined }, 'email', 'Informe seu e-mail.'],
    ['senha curta', { password: 'Abc1!' }, 'password', 'Falta na senha: 10 caracteres.'],
    ['senha sem variedade', { password: 'umasenhalonga' }, 'password', 'Falta na senha: letra maiúscula, número, caractere especial.'],
    ['senha de 132 caracteres', { password: 'Aa1!'.repeat(33) }, 'password', 'Use até 128 caracteres.'],
    ['sem senha', { password: undefined }, 'password', 'Informe uma senha.'],
  ])('recusa cadastro com %s', async (_, change, path, message) => {
    const res = await post(build().app, '/auth/register', { ...person('Clarice'), ...change });
    expect([res.status, res.body.error.fields]).toEqual([422, [{ path, message }]]);
    expect(res.headers['set-cookie']).toBeUndefined();
  });

  it('pede a senha quando ela vem vazia, em vez de dizer que está errada', async () => {
    const res = await post(build().app, '/auth/login', { email: 'clarice@example.com', password: '' });
    expect([res.status, res.body.error.fields]).toEqual([422, [{ path: 'password', message: 'Informe sua senha.' }]]);
  });

  it('trata o mesmo e-mail com outra escrita como a mesma conta, mesmo em cadastros simultâneos', async () => {
    const { app } = build();
    const emails = ['clarice@example.com', ' Clarice@Example.com ', 'CLARICE@EXAMPLE.COM'];
    const results = await Promise.all(emails.map((email) => post(app, '/auth/register', { ...person('Clarice'), email })));
    expect(results.map((r) => r.status).sort()).toEqual([201, 409, 409]);
    expect((await db.query(`SELECT email FROM users WHERE email <> 'compra@example.com'`)).rows).toEqual([{ email: 'clarice@example.com' }]);
  });

  it('quem já tinha uma senha mais simples continua entrando', async () => {
    await db.query('INSERT INTO users (name, email, password_hash) VALUES ($1, $2, $3)', ['Ana Antiga', 'ana@example.com', await hashPassword('senha antiga')]);
    expect((await post(build().app, '/auth/login', { email: 'ana@example.com', password: 'senha antiga' })).status).toBe(200);
  });

  it('não deixa ninguém se cadastrar como administrador', async () => {
    const { app } = build();
    const agent = request.agent(app);
    const res = await agent.post('/api/v1/auth/register').send({ ...person('Clarice'), role: 'admin' });
    expect(res.body.data.role).toBe('customer');
    expect((await agent.get('/api/v1/admin/orders')).status).toBe(403);
    expect((await request(app).get('/api/v1/admin/orders')).status).toBe(401);
  });

  it('sair encerra só a sessão daquele aparelho, e o cookie antigo deixa de valer', async () => {
    const { app } = build();
    const phone = await signUp(app, 'Clarice');
    const login = await post(app, '/auth/login', { email: 'clarice@example.com', password: 'Uma senha l0nga!' });
    const cookie = login.headers['set-cookie']![0]!.split(';')[0]!;
    const me = async () => (await request(app).get('/api/v1/auth/me').set('Cookie', cookie)).body.data;
    expect(await me()).toMatchObject({ name: 'Clarice Teste' });
    await request(app).post('/api/v1/auth/logout').set('Cookie', cookie).expect(204);
    expect(await me()).toBeNull();
    expect((await phone.get('/api/v1/auth/me')).body.data).not.toBeNull();
  });

  it('não aceita sessão vencida nem token inventado', async () => {
    const { app } = build();
    const agent = await signUp(app, 'Clarice');
    await db.query(`UPDATE sessions SET expires_at = now() - interval '1 second'`);
    expect((await agent.get('/api/v1/auth/me')).body.data).toBeNull();
    expect((await agent.get('/api/v1/orders')).status).toBe(401);
    const stolen = (await db.query('SELECT token_hash FROM sessions LIMIT 1')).rows[0].token_hash;
    for (const token of [stolen, `' OR 1=1 --`, '']) {
      const res = await request(app).get('/api/v1/orders').set('Cookie', `entrelinha_session=${token}`);
      expect(res.status, token).toBe(401);
    }
  });

  it('com HTTPS, o cookie só trafega cifrado', async () => {
    const res = await post(build({ COOKIE_SECURE: true }).app, '/auth/register', person('Clarice'));
    expect(res.headers['set-cookie']![0]).toMatch(/; Secure/);
  });

  it('limita tentativas de login', async () => {
    const { app } = createApp({ db, gateway, env, log: pino({ level: 'silent' }), loginsPerMinute: 1 });
    await post(app, '/auth/login', { email: 'a@example.com', password: 'x' });
    expect((await post(app, '/auth/login', { email: 'a@example.com', password: 'x' })).status).toBe(429);
  });
});

describe('autorização e histórico', () => {
  it('só o dono e o administrador acessam o pedido', async () => {
    const { app } = build();
    const owner = await signUp(app, 'Clarice');
    const other = await signUp(app, 'Machado');
    const order = await owner.post('/api/v1/orders').set('Idempotency-Key', randomUUID()).send(body());
    const path = `/api/v1/orders/${order.body.data.id}`;

    for (const who of [request(app), other]) {
      expect((await who.get(path)).status).toBe(404);
      expect((await who.get(`${path}/payments`)).status).toBe(404);
      expect((await who.post(`${path}/payments`)).status).toBe(404);
      expect((await who.post(`${path}/cancel`)).status).toBe(404);
      expect((await who.post(`${path}/simulate`).send({ action: 'approve' })).status).toBe(404);
    }
    expect((await other.get('/api/v1/admin/orders')).status).toBe(403);
    expect((await request(app).get('/api/v1/admin/orders')).status).toBe(401);

    await db.query(`UPDATE users SET role = 'admin' WHERE email = 'machado@example.com'`);
    expect((await other.get(path)).status).toBe(200);
    expect((await other.get('/api/v1/admin/orders')).body.pagination.total).toBe(1);
    expect((await owner.get(path)).status).toBe(200);
  });

  it('pagina e filtra só os pedidos da própria conta', async () => {
    const { app } = build();
    const owner = await signUp(app, 'Clarice');
    await createOrder(app); // de outra conta: não pode aparecer
    const ids: string[] = [];
    for (let i = 0; i < 3; i++) {
      ids.unshift((await owner.post('/api/v1/orders').set('Idempotency-Key', randomUUID()).send(body())).body.data.id);
    }
    await owner.post(`/api/v1/orders/${ids[0]}/cancel`);

    const first = await owner.get('/api/v1/orders?pageSize=2');
    expect(first.body.pagination).toEqual({ page: 1, pageSize: 2, total: 3 });
    const second = await owner.get('/api/v1/orders?pageSize=2&page=2');
    expect([...first.body.data, ...second.body.data].map((o: { id: string }) => o.id)).toEqual(ids);
    expect((await owner.get('/api/v1/orders?status=cancelled')).body.data).toMatchObject([
      { id: ids[0], status: 'cancelled', itemCount: 1, firstItem: 'Camiseta Nota de Rodapé' },
    ]);
    expect((await owner.get('/api/v1/orders?pageSize=500')).status).toBe(422);
    expect((await request(app).get('/api/v1/orders')).status).toBe(401);
  });

  it('mostra cada tentativa de pagamento com sua trilha', async () => {
    const { app } = build();
    const id = await createOrder(app);
    await post(app, `/orders/${id}/payments`);
    await post(app, `/orders/${id}/simulate`, { action: 'decline' });
    await post(app, `/orders/${id}/payments`);
    const { body: result } = await get(app, `/orders/${id}/payments`);
    expect(result.data.map((p: { status: string }) => p.status)).toEqual(['pending', 'declined']);
    expect(result.data[1].events.map((e: { to: string }) => e.to)).toEqual(['creating', 'pending', 'declined']);
  });
});

describe('envio', () => {
  it('só avança em ordem, por administrador e em pedido pago', async () => {
    const { app } = build();
    const owner = await signUp(app, 'Clarice');
    const staff = await signUp(app, 'Machado');
    await db.query(`UPDATE users SET role = 'admin' WHERE email = 'machado@example.com'`);
    const id = (await owner.post('/api/v1/orders').set('Idempotency-Key', randomUUID()).send(body())).body.data.id;
    const path = `/api/v1/admin/orders/${id}/fulfillment`;

    expect((await staff.post(path).send({ status: 'shipped' })).status).toBe(409); // ainda não foi pago
    await owner.post(`/api/v1/orders/${id}/payments`);
    const paid = await owner.post(`/api/v1/orders/${id}/simulate`).send({ action: 'approve' });
    expect(paid.body.data.fulfillment).toMatchObject({ status: 'preparing', trackingCode: null });

    expect((await request(app).post(path).send({ status: 'shipped' })).status).toBe(401);
    expect((await owner.post(path).send({ status: 'shipped' })).status).toBe(403);
    expect((await staff.post(path).send({ status: 'delivered' })).status).toBe(409);
    expect((await staff.post(path).send({ status: 'shipped', trackingCode: '<b>' })).status).toBe(422);

    // Dois cliques simultâneos: só um muda o pedido.
    const clicks = await Promise.all([1, 2].map(() => staff.post(path).send({ status: 'shipped', trackingCode: 'aa123456789br' })));
    expect(clicks.map((r) => r.status).sort()).toEqual([200, 409]);
    expect((await owner.get('/api/v1/orders?fulfillment=shipped')).body.data).toMatchObject([{ id, fulfillment: 'shipped' }]);
    expect((await staff.post(path).send({ status: 'delivered' })).status).toBe(200);
    const final = (await owner.get(`/api/v1/orders/${id}`)).body.data;
    expect(final).toMatchObject({ status: 'paid', fulfillment: { status: 'delivered', trackingCode: 'AA123456789BR' } });
    expect(final.fulfillment.deliveredAt).toBeTruthy();
  });

  it('mostra o endereço ao dono e ao administrador, não a quem só tem o link', async () => {
    const { app } = build();
    const owner = await signUp(app, 'Clarice');
    const mine = (await owner.post('/api/v1/orders').set('Idempotency-Key', randomUUID()).send(body())).body.data;
    expect(mine.recipient).toMatchObject({ name: 'Clarice Teste', address: { zip: '01310100', state: 'SP' } });
    // Pedido antigo, de quando dava para comprar sem conta.
    const guest = await createOrder(app);
    await db.query('UPDATE orders SET user_id = NULL WHERE id = $1', [guest]);
    for (const who of [request(app), owner]) {
      expect((await who.get(`/api/v1/orders/${guest}`)).body.data.recipient).toBeNull();
    }
  });
});

describe('webhooks', () => {
  const sign = (raw: string, secret = WEBHOOK_SECRET, time = Math.floor(Date.now() / 1000)) =>
    `t=${time},v1=${createHmac('sha256', secret).update(`${time}.${raw}`).digest('hex')}`;
  const send = (app: App, event: object, signature?: string) => {
    const raw = JSON.stringify(event);
    return request(app)
      .post('/api/v1/webhooks/payments')
      .set('Content-Type', 'application/json')
      .set('X-Webhook-Signature', signature ?? sign(raw))
      .send(raw);
  };
  async function pending(app: App) {
    const orderId = await createOrder(app);
    await post(app, `/orders/${orderId}/payments`);
    const { rows } = await db.query('SELECT id, provider_id FROM payments WHERE order_id = $1', [orderId]);
    const event = (status: string, extra = {}, id = randomUUID()) => ({
      id, type: 'payment.updated', data: { id: rows[0].provider_id, reference: rows[0].id, amount: 102.8, status, ...extra },
    });
    const status = async () => (await get(app, `/orders/${orderId}`)).body.data.status;
    return { event, status };
  }

  it('aprova uma vez e ignora repetição e aviso atrasado', async () => {
    const { app } = build();
    const { event, status } = await pending(app);
    const approved = event('approved');
    const all = await Promise.all([send(app, approved), send(app, approved), send(app, approved)]);
    expect(all.map((r) => r.body.data.outcome).sort()).toEqual(['applied', 'duplicate', 'duplicate']);
    expect(await status()).toBe('paid');
    expect((await send(app, event('declined'))).body.data.outcome).toBe('ignored');
    expect(await status()).toBe('paid');
  });

  it('recusa assinatura errada, ausente ou antiga', async () => {
    const { app } = build();
    const { event, status } = await pending(app);
    const approved = event('approved');
    const raw = JSON.stringify(approved);
    const old = Math.floor(Date.now() / 1000) - 600;
    for (const signature of ['nada', sign(raw, 'outro segredo'), sign(raw, WEBHOOK_SECRET, old), sign(raw + ' ')]) {
      expect((await send(app, approved, signature)).status).toBe(401);
    }
    expect(await status()).toBe('awaiting_payment');
  });

  it('recusa evento assinado que não corresponde ao pagamento', async () => {
    const { app } = build();
    const { event, status } = await pending(app);
    expect((await send(app, event('approved', { amount: 0.01 }))).status).toBe(422);
    expect((await send(app, event('approved', { id: 'outro' }))).status).toBe(422);
    expect((await send(app, event('approved', { reference: randomUUID() }))).status).toBe(404);
    expect((await send(app, event('refunded'))).status).toBe(422);
    expect(await status()).toBe('awaiting_payment');
  });

  it('fica desativado sem segredo', async () => {
    expect((await send(build({ WEBHOOK_SECRET: '' }).app, {})).status).toBe(404);
  });
});
