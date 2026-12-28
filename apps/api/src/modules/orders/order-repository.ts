import type { Queryable } from '../../db/pool.js';
import type { PaymentStatus } from '../payments/payment-state.js';

export type OrderStatus = 'awaiting_payment' | 'paid' | 'cancelled' | 'expired';

export interface OrderRow {
  id: string;
  status: OrderStatus;
  total_cents: number;
  request_hash: string;
  expires_at: Date;
}

export async function lockOrder(tx: Queryable, id: string): Promise<OrderRow | undefined> {
  const { rows } = await tx.query('SELECT * FROM orders WHERE id = $1 FOR UPDATE', [id]);
  return rows[0];
}

/** Só sai de "awaiting_payment"; os demais estados são finais. */
export async function closeOrder(tx: Queryable, id: string, status: Exclude<OrderStatus, 'awaiting_payment'>) {
  const { rowCount } = await tx.query(
    `UPDATE orders SET status = $2, updated_at = now() WHERE id = $1 AND status = 'awaiting_payment'`,
    [id, status],
  );
  if (rowCount && status !== 'paid') {
    // Trava as variantes em ordem fixa, como na criação, para evitar deadlock.
    await tx.query(
      `SELECT v.id FROM product_variants v JOIN order_items i ON i.variant_id = v.id
       WHERE i.order_id = $1 ORDER BY v.id FOR UPDATE OF v`,
      [id],
    );
    await tx.query(
      `UPDATE product_variants v SET stock = v.stock + i.quantity
       FROM order_items i WHERE i.order_id = $1 AND i.variant_id = v.id`,
      [id],
    );
  }
}

export interface OrderView {
  id: string;
  status: OrderStatus;
  totalCents: number;
  expiresAt: Date;
  createdAt: Date;
  customerEmail: string;
  items: { productName: string; size: string; unitPriceCents: number; quantity: number }[];
  payment: { id: string; status: PaymentStatus; provider: string; amountCents: number; pixCode: string | null } | null;
}

/** O link do pedido pode ser compartilhado: dados pessoais saem mascarados. */
const maskEmail = (email: string) => email.replace(/^(.)[^@]*/, '$1•••');

export async function findOrder(db: Queryable, id: string): Promise<OrderView | undefined> {
  const { rows } = await db.query(
    `SELECT o.id, o.status, o.total_cents AS "totalCents", o.expires_at AS "expiresAt",
            o.created_at AS "createdAt", o.customer_email AS "customerEmail",
            (SELECT json_agg(json_build_object('productName', i.product_name, 'size', i.size,
                      'unitPriceCents', i.unit_price_cents, 'quantity', i.quantity) ORDER BY i.variant_id)
               FROM order_items i WHERE i.order_id = o.id) AS items,
            (SELECT json_build_object('id', p.id, 'status', p.status, 'provider', p.provider,
                      'amountCents', p.amount_cents, 'pixCode', p.pix_code)
               FROM payments p WHERE p.order_id = o.id ORDER BY p.created_at DESC LIMIT 1) AS payment
     FROM orders o WHERE o.id = $1`,
    [id],
  );
  const order = rows[0] as OrderView | undefined;
  return order && { ...order, customerEmail: maskEmail(order.customerEmail) };
}
