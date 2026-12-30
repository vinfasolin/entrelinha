import { createHash } from 'node:crypto';
import { withTransaction, type Db } from '../../db/pool.js';
import { AppError, notFound } from '../../http/errors.js';
import { rememberCustomer } from '../addresses/address-book.js';
import type { Freight } from '../shipping/freight.js';
import type { User } from '../auth/auth-service.js';
import { canAccess, findOrder, type OrderView } from './order-repository.js';
import type { CreateOrderInput } from './order-schema.js';

export class OrderService {
  constructor(
    private readonly db: Db,
    private readonly ttlMinutes: number,
    private readonly freight: Freight,
  ) {}

  /** Responde 404, e não 403, para não confirmar que o pedido de outra pessoa existe. */
  async get(id: string, user: User | null): Promise<OrderView> {
    const order = await findOrder(this.db, id, user);
    if (!order) throw notFound('Pedido');
    return order;
  }

  async assertAccess(id: string, user: User | null): Promise<void> {
    const { rows } = await this.db.query<{ user_id: string | null }>('SELECT user_id FROM orders WHERE id = $1', [id]);
    if (!rows[0] || !canAccess(rows[0].user_id, user)) throw notFound('Pedido');
  }

  /**
   * Cria o pedido e reserva o estoque na mesma transação. Repetir a chamada com
   * a mesma chave devolve o pedido original, sem reservar de novo.
   */
  async create(input: CreateOrderInput, key: string, user: User): Promise<{ order: OrderView; created: boolean }> {
    const hash = createHash('sha256').update(JSON.stringify(input)).digest('hex');

    // Fora da transação, para não segurar locks enquanto a transportadora responde.
    const repeated = (await this.db.query('SELECT 1 FROM orders WHERE idempotency_key = $1', [key])).rowCount;
    const options = repeated ? [] : await this.freight.quote(input.shipping.zip, input.items);

    const result = await withTransaction(this.db, async (tx) => {
      // Serializa requisições simultâneas com a mesma chave.
      await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [key]);
      const existing = await tx.query('SELECT id, request_hash FROM orders WHERE idempotency_key = $1', [key]);
      if (existing.rows[0]) {
        if (existing.rows[0].request_hash !== hash) {
          throw new AppError(409, 'idempotency_conflict', 'Esta chave já foi usada com outros dados.');
        }
        return { id: existing.rows[0].id as string, created: false };
      }

      const quantities = new Map(input.items.map((i) => [i.variantId, i.quantity]));
      const { rows: variants } = await tx.query<{
        id: number; size: string; stock: number; name: string; price_cents: number;
      }>(
        `SELECT v.id, v.size, v.stock, p.name, p.price_cents
         FROM product_variants v JOIN products p ON p.id = v.product_id
         WHERE v.id = ANY($1::int[]) AND p.active ORDER BY v.id FOR UPDATE OF v`,
        [[...quantities.keys()]],
      );
      if (variants.length !== quantities.size) {
        throw new AppError(422, 'product_unavailable', 'Um dos itens não está mais disponível.');
      }

      const items = variants.map((v) => ({ ...v, quantity: quantities.get(v.id)! }));
      const missing = items.find((i) => i.stock < i.quantity);
      if (missing) {
        const left = missing.stock === 0 ? 'esgotou' : `tem só ${missing.stock} em estoque`;
        throw new AppError(409, 'out_of_stock', `${missing.name} (${missing.size}) ${left}.`);
      }

      const delivery = options.find((o) => o.service === input.delivery);
      if (!delivery || (input.expectedShippingCents ?? delivery.priceCents) !== delivery.priceCents) {
        throw new AppError(409, 'shipping_changed', 'O frete mudou. Confira o novo valor e tente de novo.');
      }
      const total = delivery.priceCents + items.reduce((sum, i) => sum + i.price_cents * i.quantity, 0);
      const { rows } = await tx.query(
        `INSERT INTO orders (customer_name, customer_email, customer_phone, shipping, total_cents,
                             idempotency_key, request_hash, expires_at, user_id,
                             shipping_cents, shipping_service, shipping_days)
         VALUES ($1, $2, $3, $4, $5, $6, $7, now() + $8 * interval '1 minute', $9, $10, $11, $12) RETURNING id`,
        [input.customer.name, input.customer.email, input.customer.phone, input.shipping, total, key, hash,
          this.ttlMinutes, user.id, delivery.priceCents, delivery.service, delivery.days],
      );
      const id = rows[0].id as string;
      for (const item of items) {
        await tx.query(
          `INSERT INTO order_items (order_id, variant_id, product_name, size, unit_price_cents, quantity)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [id, item.id, item.name, item.size, item.price_cents, item.quantity],
        );
        await tx.query('UPDATE product_variants SET stock = stock - $2 WHERE id = $1', [item.id, item.quantity]);
      }
      await rememberCustomer(tx, user.id, input.customer.phone, input.shipping);
      return { id, created: true };
    });

    return { order: await this.get(result.id, user), created: result.created };
  }
}
