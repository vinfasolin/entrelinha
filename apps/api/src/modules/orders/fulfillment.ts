import { z } from 'zod';
import { withTransaction, type Db } from '../../db/pool.js';
import { AppError, notFound } from '../../http/errors.js';

export type Fulfillment = 'preparing' | 'shipped' | 'delivered';

export const fulfillmentSchema = z.discriminatedUnion('status', [
  z.object({
    status: z.literal('shipped'),
    trackingCode: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z0-9-]{5,40}$/, 'Use de 5 a 40 letras e números.')
      .or(z.literal('').transform(() => undefined))
      .optional(),
  }),
  z.object({ status: z.literal('delivered') }),
]);

/** Cada estado só pode vir do anterior: não há entrega sem envio, nem volta. */
const PREVIOUS = { shipped: 'preparing', delivered: 'shipped' } as const;

export async function advanceFulfillment(db: Db, orderId: string, input: z.infer<typeof fulfillmentSchema>) {
  await withTransaction(db, async (tx) => {
    const { rows } = await tx.query<{ fulfillment: Fulfillment | null }>(
      'SELECT fulfillment FROM orders WHERE id = $1 FOR UPDATE',
      [orderId],
    );
    if (!rows[0]) throw notFound('Pedido');
    if (rows[0].fulfillment !== PREVIOUS[input.status]) {
      throw new AppError(409, 'invalid_transition', 'O envio deste pedido não permite essa mudança.');
    }
    if (input.status === 'shipped') {
      await tx.query(
        `UPDATE orders SET fulfillment = 'shipped', tracking_code = $2, shipped_at = now(), updated_at = now() WHERE id = $1`,
        [orderId, input.trackingCode ?? null],
      );
    } else {
      await tx.query(
        `UPDATE orders SET fulfillment = 'delivered', delivered_at = now(), updated_at = now() WHERE id = $1`,
        [orderId],
      );
    }
  });
}
