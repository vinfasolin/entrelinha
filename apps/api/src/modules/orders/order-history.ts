import { z } from 'zod';
import type { Db } from '../../db/pool.js';

export const historyQuery = z.object({
  status: z.enum(['awaiting_payment', 'paid', 'cancelled', 'expired']).optional(),
  fulfillment: z.enum(['preparing', 'shipped', 'delivered']).optional(),
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(10),
});
type HistoryQuery = z.infer<typeof historyQuery>;

/** Sem userId, lista os pedidos de todos: uso restrito ao administrador. */
export async function listOrders(db: Db, { status, fulfillment, page, pageSize }: HistoryQuery, userId: string | null) {
  const filter = 'WHERE ($1::text IS NULL OR o.status = $1) AND ($2::uuid IS NULL OR o.user_id = $2) AND ($3::text IS NULL OR o.fulfillment = $3)';
  const args = [status ?? null, userId, fulfillment ?? null];
  const [list, count] = await Promise.all([
    db.query(
      `SELECT o.id, o.status, o.fulfillment, o.total_cents AS "totalCents", o.created_at AS "createdAt",
              o.customer_name AS "customerName",
              (SELECT sum(i.quantity)::int FROM order_items i WHERE i.order_id = o.id) AS "itemCount",
              (SELECT i.product_name FROM order_items i WHERE i.order_id = o.id ORDER BY i.variant_id LIMIT 1) AS "firstItem"
       FROM orders o ${filter} ORDER BY o.created_at DESC, o.id LIMIT $4 OFFSET $5`,
      [...args, pageSize, (page - 1) * pageSize],
    ),
    db.query<{ total: number }>(`SELECT count(*)::int AS total FROM orders o ${filter}`, args),
  ]);
  return { data: list.rows, pagination: { page, pageSize, total: count.rows[0]!.total } };
}

const ISO = `'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'`;

/** Todas as tentativas de pagamento do pedido, com a trilha de estados de cada uma. */
export async function listTransactions(db: Db, orderId: string) {
  const { rows } = await db.query(
    `SELECT p.id, p.status, p.provider, p.method, p.amount_cents AS "amountCents", p.created_at AS "createdAt",
            (SELECT json_agg(json_build_object('from', e.from_status, 'to', e.to_status, 'source', e.source,
                      'createdAt', to_char(e.created_at AT TIME ZONE 'UTC', ${ISO})) ORDER BY e.id)
               FROM payment_events e WHERE e.payment_id = p.id) AS events
     FROM payments p WHERE p.order_id = $1 ORDER BY p.created_at DESC`,
    [orderId],
  );
  return rows;
}
