import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { pino } from 'pino';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { migrate } from '../src/db/migrate.js';
import { createPool, type Db } from '../src/db/pool.js';
import { GatewayError, type PaymentGateway } from '../src/modules/payments/gateway.js';
import { MockGateway } from '../src/modules/payments/mock-gateway.js';

const ADMIN_URL =
  process.env.TEST_DATABASE_ADMIN_URL ?? 'postgres://entrelinha:entrelinha_dev@localhost:5433/entrelinha';
// Banco exclusivo, criado e apagado aqui: os testes nunca tocam os dados de desenvolvimento.
const TEST_DB = `entrelinha_test_${process.pid}`;

let db: Db;
let gateway: PaymentGateway;
let variantId: number;

const env = { ORDER_TTL_MINUTES: 15, ENABLE_PAYMENT_SIMULATION: true, TRUST_PROXY_HOPS: 0 };
const build = (overrides = {}) =>
  createApp({ db, gateway, env: { ...env, ...overrides }, log: pino({ level: 'silent' }), writesPerMinute: 1000 });

const body = (quantity = 1) => ({
  customer: { name: 'Clarice Teste', email: 'clarice@example.com', phone: '(11) 91234-5678' },
  shipping: { zip: '01310-100', street: 'Av. Paulista', number: '1000', city: 'São Paulo', state: 'sp' },
  items: [{ variantId, quantity }],
});
const post = (app: ReturnType<typeof build>['app'], path: string, payload: object = {}) =>
  request(app).post(`/api/v1${path}`).send(payload);
const createOrder = async (app: ReturnType<typeof build>['app'], quantity = 1) => {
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
  gateway = new MockGateway();
  await db.query('TRUNCATE payment_events, payments, order_items, orders');
  await db.query('UPDATE product_variants SET stock = 5 WHERE id = $1', [variantId]);
});

describe('catálogo', () => {
  it('filtra por categoria e recusa categoria desconhecida', async () => {
    const { app } = build();
    const res = await request(app).get('/api/v1/products?category=acessorios');
    expect(res.body.data).toHaveLength(3);
    expect((await request(app).get('/api/v1/products?category=x')).status).toBe(422);
    expect((await request(app).get('/api/v1/products/nao-existe')).status).toBe(404);
  });
});

describe('criação do pedido', () => {
  it('calcula o total no servidor, ignora preço do cliente e reserva o estoque', async () => {
    const { app } = build();
    const res = await post(app, '/orders', { ...body(2), totalCents: 1 }).set('Idempotency-Key', randomUUID());
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ status: 'awaiting_payment', totalCents: 17980, customerEmail: 'c•••@example.com' });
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

describe('pagamento', () => {
  it('vai do Pix pendente ao pedido pago e registra a trilha', async () => {
    const { app } = build();
    const id = await createOrder(app);
    const started = await post(app, `/orders/${id}/payments`);
    expect(started.status).toBe(201);
    expect(started.body.data.payment).toMatchObject({ status: 'pending', amountCents: 8990 });

    const paid = await post(app, `/orders/${id}/simulate`, { action: 'approve' });
    expect(paid.body.data).toMatchObject({ status: 'paid', payment: { status: 'approved' } });
    const events = await db.query('SELECT to_status FROM payment_events ORDER BY id');
    expect(events.rows.map((e) => e.to_status)).toEqual(['creating', 'pending', 'approved']);

    expect((await post(app, `/orders/${id}/cancel`)).status).toBe(409);
    expect(await stock()).toBe(4);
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
    const res = await request(app).get(`/api/v1/orders/${id}`);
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
    expect((await request(app).get(`/api/v1/orders/${id}`)).body.data.status).toBe('awaiting_payment');
  });

  it('falha do gateway vira 502, não aprova nada e permite repetir', async () => {
    const { app } = build();
    const id = await createOrder(app);
    const original = gateway.createPix.bind(gateway);
    gateway.createPix = async () => {
      throw new GatewayError('http', 'HTTP 500');
    };
    expect((await post(app, `/orders/${id}/payments`)).status).toBe(502);
    expect((await request(app).get(`/api/v1/orders/${id}`)).body.data.payment.status).toBe('failed');
    gateway.createPix = original;
    expect((await post(app, `/orders/${id}/payments`)).status).toBe(201);
  });

  it('esconde a simulação quando desativada', async () => {
    const { app } = build({ ENABLE_PAYMENT_SIMULATION: false });
    const id = await createOrder(app);
    await post(app, `/orders/${id}/payments`);
    expect((await post(app, `/orders/${id}/simulate`, { action: 'approve' })).status).toBe(404);
  });
});
