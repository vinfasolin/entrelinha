import type { Queryable } from '../../db/pool.js';
import type { Address } from '../addresses/address-schema.js';
import type { User } from '../auth/auth-service.js';
import type { ShippingService } from '../shipping/freight.js';
import type { Fulfillment } from './fulfillment.js';
import type { PaymentMethod } from '../payments/gateway.js';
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
    `UPDATE orders SET status = $2, updated_at = now(),
            fulfillment = CASE WHEN $2 = 'paid' THEN 'preparing' END
     WHERE id = $1 AND status = 'awaiting_payment'`,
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

/** Pedidos antigos não têm bairro. */
type ShippingAddress = Omit<Address, 'district'> & { district?: string };

export interface OrderView {
  id: string;
  status: OrderStatus;
  /** Já inclui o frete. */
  totalCents: number;
  delivery: { service: ShippingService | null; priceCents: number; days: number | null };
  expiresAt: Date;
  createdAt: Date;
  customerEmail: string;
  items: { productName: string; size: string; unitPriceCents: number; quantity: number }[];
  fulfillment: { status: Fulfillment; trackingCode: string | null; shippedAt: string | null; deliveredAt: string | null } | null;
  /** Só para o dono com conta e para o administrador; nulo para quem tem apenas o link. */
  recipient: { name: string; address: ShippingAddress } | null;
  payment: { id: string; status: PaymentStatus; provider: string; method: PaymentMethod; amountCents: number; pixCode: string | null } | null;
}

/** O link do pedido pode ser compartilhado: dados pessoais saem mascarados. */
const maskEmail = (email: string) => email.replace(/^(.)[^@]*/, '$1•••');

/**
 * Só o dono e o administrador veem o pedido. Os antigos, feitos sem conta, continuam
 * abertos a quem tem o link, que contém um UUID aleatório.
 */
export const canAccess = (ownerId: string | null, user: User | null) =>
  ownerId === null || user?.id === ownerId || user?.role === 'admin';

export async function findOrder(db: Queryable, id: string, user: User | null): Promise<OrderView | undefined> {
  const { rows } = await db.query(
    `SELECT o.id, o.status, o.total_cents AS "totalCents", o.expires_at AS "expiresAt",
            o.created_at AS "createdAt", o.customer_email AS "customerEmail", o.user_id AS "ownerId",
            json_build_object('service', o.shipping_service, 'priceCents', o.shipping_cents, 'days', o.shipping_days) AS delivery,
            CASE WHEN o.fulfillment IS NOT NULL THEN json_build_object('status', o.fulfillment,
              'trackingCode', o.tracking_code, 'shippedAt', o.shipped_at, 'deliveredAt', o.delivered_at) END AS fulfillment,
            json_build_object('name', o.customer_name, 'address', o.shipping) AS recipient,
            (SELECT json_agg(json_build_object('productName', i.product_name, 'size', i.size,
                      'unitPriceCents', i.unit_price_cents, 'quantity', i.quantity) ORDER BY i.variant_id)
               FROM order_items i WHERE i.order_id = o.id) AS items,
            (SELECT json_build_object('id', p.id, 'status', p.status, 'provider', p.provider, 'method', p.method,
                      'amountCents', p.amount_cents, 'pixCode', p.pix_code)
               FROM payments p WHERE p.order_id = o.id ORDER BY p.created_at DESC LIMIT 1) AS payment
     FROM orders o WHERE o.id = $1`,
    [id],
  );
  if (!rows[0]) return undefined;
  const { ownerId, ...order } = rows[0] as OrderView & { ownerId: string | null };
  if (!canAccess(ownerId, user)) return undefined;
  const seesRecipient = user !== null && (user.id === ownerId || user.role === 'admin');
  return { ...order, customerEmail: maskEmail(order.customerEmail), recipient: seesRecipient ? order.recipient : null };
}
