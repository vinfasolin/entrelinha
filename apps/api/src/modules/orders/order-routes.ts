import { Router } from 'express';
import { z } from 'zod';
import type { Db } from '../../db/pool.js';
import { AppError } from '../../http/errors.js';
import { uuidParam } from '../../http/fields.js';
import type { AuthService } from '../auth/auth-service.js';
import { PAYMENT_METHODS } from '../payments/gateway.js';
import type { PaymentService } from '../payments/payment-service.js';
import { advanceFulfillment, fulfillmentSchema } from './fulfillment.js';
import { historyQuery, listOrders, listTransactions } from './order-history.js';
import { createOrderSchema, idempotencyKey } from './order-schema.js';
import type { OrderService } from './order-service.js';

/** Sem corpo, vale Pix. Nenhum dado de cartão é aceito nem guardado. */
const paymentSchema = z.object({ method: z.enum(PAYMENT_METHODS, 'Escolha Pix, cartão ou boleto.').default('pix') });

interface Dependencies {
  db: Db;
  auth: AuthService;
  orders: OrderService;
  payments: PaymentService;
  simulationEnabled: boolean;
}

export function orderRoutes({ db, auth, orders, payments, simulationEnabled }: Dependencies): Router {
  const router = Router();

  router.get('/orders', async (req, res) => {
    const user = await auth.requireUser(req);
    res.json(await listOrders(db, historyQuery.parse(req.query), user.id));
  });

  router.get('/admin/orders', async (req, res) => {
    await auth.requireAdmin(req);
    res.json(await listOrders(db, historyQuery.parse(req.query), null));
  });

  router.post('/admin/orders/:id/fulfillment', async (req, res) => {
    const user = await auth.requireAdmin(req);
    const { id } = uuidParam.parse(req.params);
    await advanceFulfillment(db, id, fulfillmentSchema.parse(req.body));
    res.json({ data: await orders.get(id, user) });
  });

  router.post('/orders', async (req, res) => {
    const key = idempotencyKey.parse(req.get('Idempotency-Key'));
    const input = createOrderSchema.parse(req.body);
    // Toda compra pertence a uma conta. A loja cria a conta no próprio checkout.
    const user = await auth.requireUser(req);
    const { order, created } = await orders.create(input, key, user);
    res.status(created ? 201 : 200).location(`/api/v1/orders/${order.id}`).json({ data: order });
  });

  router.get('/orders/:id', async (req, res) => {
    const { id } = uuidParam.parse(req.params);
    res.json({ data: await orders.get(id, await auth.user(req)) });
  });

  router.get('/orders/:id/payments', async (req, res) => {
    const { id } = uuidParam.parse(req.params);
    await orders.get(id, await auth.user(req));
    res.json({ data: await listTransactions(db, id) });
  });

  router.post('/orders/:id/payments', async (req, res) => {
    const { id } = uuidParam.parse(req.params);
    const { method } = paymentSchema.parse(req.body ?? {});
    const user = await auth.user(req);
    await orders.assertAccess(id, user);
    const { created } = await payments.start(id, method);
    res.status(created ? 201 : 200).json({ data: await orders.get(id, user) });
  });

  router.post('/orders/:id/cancel', async (req, res) => {
    const { id } = uuidParam.parse(req.params);
    const user = await auth.user(req);
    await orders.assertAccess(id, user);
    await payments.cancel(id);
    res.json({ data: await orders.get(id, user) });
  });

  router.post('/orders/:id/simulate', async (req, res) => {
    if (!simulationEnabled) throw new AppError(404, 'route_not_found', 'Rota não encontrada.');
    const { id } = uuidParam.parse(req.params);
    const { action } = z.object({ action: z.enum(['approve', 'decline']) }).parse(req.body);
    const user = await auth.user(req);
    await orders.assertAccess(id, user);
    await payments.simulate(id, action);
    res.json({ data: await orders.get(id, user) });
  });

  return router;
}
