import { Router } from 'express';
import { z } from 'zod';
import { AppError } from '../../http/errors.js';
import type { PaymentService } from '../payments/payment-service.js';
import { createOrderSchema, idempotencyKey, uuidParam } from './order-schema.js';
import type { OrderService } from './order-service.js';

export function orderRoutes(orders: OrderService, payments: PaymentService, simulationEnabled: boolean): Router {
  const router = Router();

  router.post('/orders', async (req, res) => {
    const key = idempotencyKey.parse(req.get('Idempotency-Key'));
    const { order, created } = await orders.create(createOrderSchema.parse(req.body), key);
    res.status(created ? 201 : 200).location(`/api/v1/orders/${order.id}`).json({ data: order });
  });

  router.get('/orders/:id', async (req, res) => {
    const { id } = uuidParam.parse(req.params);
    res.json({ data: await orders.get(id) });
  });

  router.post('/orders/:id/payments', async (req, res) => {
    const { id } = uuidParam.parse(req.params);
    const { created } = await payments.start(id);
    res.status(created ? 201 : 200).json({ data: await orders.get(id) });
  });

  router.post('/orders/:id/cancel', async (req, res) => {
    const { id } = uuidParam.parse(req.params);
    await payments.cancel(id);
    res.json({ data: await orders.get(id) });
  });

  router.post('/orders/:id/simulate', async (req, res) => {
    if (!simulationEnabled) throw new AppError(404, 'route_not_found', 'Rota não encontrada.');
    const { id } = uuidParam.parse(req.params);
    const { action } = z.object({ action: z.enum(['approve', 'decline']) }).parse(req.body);
    await payments.simulate(id, action);
    res.json({ data: await orders.get(id) });
  });

  return router;
}
