import type { Logger } from 'pino';
import { withTransaction, type Db, type Tx } from '../../db/pool.js';
import { AppError, notFound } from '../../http/errors.js';
import type { WebhookEvent } from '../webhooks/webhook-routes.js';
import { closeOrder, lockOrder, type OrderRow } from '../orders/order-repository.js';
import { GatewayError, type GatewayAction, type GatewayPayment, type PaymentGateway, type PaymentMethod } from './gateway.js';
import { canTransition, type PaymentStatus } from './payment-state.js';

interface PaymentRow {
  id: string;
  order_id: string;
  provider: string;
  provider_id: string | null;
  status: PaymentStatus;
  amount_cents: number;
  created_at: Date;
}

/** Um pagamento preso em "creating" além disso indica que a API caiu no meio da chamada. */
const STALE_CREATING_MS = 60_000;

export class PaymentService {
  constructor(
    private readonly db: Db,
    private readonly gateway: PaymentGateway,
    private readonly log: Logger,
  ) {}

  /**
   * Inicia a cobrança. A chamada ao gateway fica fora da transação para não
   * segurar locks durante a espera pela rede; a linha "creating", gravada
   * antes, é o que impede uma segunda cobrança simultânea.
   */
  async start(orderId: string, method: PaymentMethod): Promise<{ created: boolean }> {
    const payment = await withTransaction(this.db, async (tx) => {
      const order = await this.lockOpenOrder(tx, orderId);
      const active = await this.activePayment(tx, orderId);
      if (active) {
        const stale = active.status === 'creating' && Date.now() - active.created_at.getTime() > STALE_CREATING_MS;
        if (!stale) return null;
        await this.transition(tx, active, 'failed', 'recovery');
      }
      const { rows } = await tx.query<PaymentRow>(
        `INSERT INTO payments (order_id, provider, method, amount_cents, created_at)
         VALUES ($1, $2, $3, $4, clock_timestamp()) RETURNING *`,
        [orderId, this.gateway.name, method, order.total_cents],
      );
      await this.recordEvent(tx, rows[0]!.id, null, 'creating', 'checkout');
      return rows[0]!;
    });
    if (!payment) return { created: false };

    let remote: GatewayPayment;
    try {
      remote = await this.gateway.create({
        method,
        amountCents: payment.amount_cents,
        reference: payment.id,
        description: `Pedido ${orderId}`,
      });
    } catch (error) {
      await this.settle(payment.id, 'failed', 'gateway');
      throw this.toAppError(error);
    }

    // Uma cobrança recém-criada não pode nascer aprovada: ninguém pagou ainda.
    const status = remote.status === 'approved' ? 'failed' : remote.status;
    await withTransaction(this.db, async (tx) => {
      const current = (await this.lockPayment(tx, payment.id))!;
      if (!canTransition(current.status, status)) {
        throw new AppError(409, 'payment_closed', 'O pedido foi encerrado antes de o pagamento ser gerado.');
      }
      await tx.query('UPDATE payments SET provider_id = $2, pix_code = $3 WHERE id = $1', [
        payment.id, remote.id, remote.pixCode,
      ]);
      await this.transition(tx, current, status, 'gateway');
    });
    return { created: true };
  }

  /** Cancela o pedido a pedido do cliente e devolve o estoque. */
  async cancel(orderId: string): Promise<void> {
    const active = await withTransaction(this.db, async (tx) => {
      await this.lockOpenOrder(tx, orderId);
      return this.activePayment(tx, orderId);
    });
    if (active?.status === 'creating') {
      throw new AppError(409, 'payment_in_progress', 'O pagamento está sendo gerado. Aguarde um instante.');
    }
    if (active) {
      await this.act(active, 'cancel', 'customer');
      return;
    }
    await withTransaction(this.db, async (tx) => {
      await this.lockOpenOrder(tx, orderId);
      if (await this.activePayment(tx, orderId)) {
        throw new AppError(409, 'payment_in_progress', 'Um novo pagamento acabou de ser gerado. Tente de novo.');
      }
      await closeOrder(tx, orderId, 'cancelled');
    });
  }

  /** Faz o papel do banco no staging, que não envia webhooks. */
  async simulate(orderId: string, action: 'approve' | 'decline'): Promise<void> {
    const active = await withTransaction(this.db, async (tx) => {
      await this.lockOpenOrder(tx, orderId);
      return this.activePayment(tx, orderId);
    });
    if (active?.status !== 'pending') {
      throw new AppError(409, 'no_pending_payment', 'Não há pagamento pendente neste pedido.');
    }
    await this.act(active, action, 'simulation');
  }

  /**
   * Aplica um aviso do gateway, já autenticado. Eventos repetidos ou atrasados
   * não têm efeito: a chave primária e a máquina de estados garantem isso.
   */
  async applyWebhook({ id, data }: WebhookEvent): Promise<'applied' | 'ignored' | 'duplicate'> {
    return withTransaction(this.db, async (tx) => {
      const payment = await this.lockPayment(tx, data.reference);
      if (!payment) throw notFound('Pagamento');
      const seen = await tx.query('SELECT 1 FROM webhook_events WHERE id = $1', [id]);
      if (seen.rowCount) return 'duplicate';
      if (payment.status === 'creating') {
        // O aviso chegou antes da resposta da criação: o gateway deve reenviar.
        throw new AppError(409, 'payment_in_progress', 'O pagamento ainda está sendo criado.');
      }
      if (
        payment.provider !== this.gateway.name ||
        payment.provider_id !== data.id ||
        payment.amount_cents !== Math.round(data.amount * 100)
      ) {
        throw new AppError(422, 'payment_mismatch', 'O evento não corresponde ao pagamento.');
      }
      const outcome = (await this.settleIn(tx, payment, data.status, 'webhook')) ? 'applied' : 'ignored';
      await tx.query('INSERT INTO webhook_events (id, payment_id, status, outcome) VALUES ($1, $2, $3, $4)', [
        id, payment.id, data.status, outcome,
      ]);
      if (outcome === 'ignored') this.log.warn({ paymentId: payment.id, from: payment.status, to: data.status }, 'webhook ignorado');
      return outcome;
    });
  }

  /** Encerra pedidos vencidos e devolve o estoque. Seguro com várias instâncias. */
  async expireOverdue(): Promise<number> {
    return withTransaction(this.db, async (tx) => {
      const { rows } = await tx.query<{ id: string }>(
        `SELECT id FROM orders WHERE status = 'awaiting_payment' AND expires_at <= now()
         ORDER BY expires_at LIMIT 50 FOR UPDATE SKIP LOCKED`,
      );
      for (const { id } of rows) {
        const active = await this.activePayment(tx, id);
        if (active) await this.transition(tx, active, 'expired', 'expiration');
        await closeOrder(tx, id, 'expired');
      }
      return rows.length;
    });
  }

  private async act(payment: PaymentRow, action: GatewayAction, source: string) {
    if (payment.provider !== this.gateway.name) {
      throw new AppError(409, 'gateway_mismatch', 'Este pagamento foi gerado em outro gateway.');
    }
    const expected = ({ approve: 'approved', decline: 'declined', cancel: 'cancelled' } as const)[action];
    let remote: GatewayPayment;
    try {
      remote = await this.gateway.act(payment.provider_id!, action);
      if (remote.status !== expected) throw new GatewayError('invalid_response', `status ${remote.status}`);
    } catch (error) {
      // O estado local fica intacto: na dúvida, nada é aprovado.
      throw this.toAppError(error);
    }
    const applied = await this.settle(payment.id, expected, source);
    if (!applied) throw new AppError(409, 'payment_closed', 'Este pagamento já foi encerrado.');
  }

  /** Aplica o estado final ao pagamento e ao pedido na mesma transação. */
  private settle(paymentId: string, to: PaymentStatus, source: string): Promise<boolean> {
    return withTransaction(this.db, async (tx) => this.settleIn(tx, (await this.lockPayment(tx, paymentId))!, to, source));
  }

  private async settleIn(tx: Tx, payment: PaymentRow, to: PaymentStatus, source: string): Promise<boolean> {
    if (!canTransition(payment.status, to)) return false;
    if (to === 'approved') {
      const order = await lockOrder(tx, payment.order_id);
      const payable =
        order?.status === 'awaiting_payment' &&
        order.expires_at > new Date() &&
        order.total_cents === payment.amount_cents;
      if (!payable) return false;
      await closeOrder(tx, payment.order_id, 'paid');
    }
    if (to === 'cancelled') await closeOrder(tx, payment.order_id, 'cancelled');
    await this.transition(tx, payment, to, source);
    return true;
  }

  private async lockOpenOrder(tx: Tx, id: string): Promise<OrderRow> {
    const order = await lockOrder(tx, id);
    if (!order) throw notFound('Pedido');
    if (order.status !== 'awaiting_payment' || order.expires_at <= new Date()) {
      throw new AppError(409, 'order_closed', 'Este pedido não aceita mais pagamento.');
    }
    return order;
  }

  private async activePayment(tx: Tx, orderId: string): Promise<PaymentRow | undefined> {
    const { rows } = await tx.query<PaymentRow>(
      `SELECT * FROM payments WHERE order_id = $1 AND status IN ('creating', 'pending', 'approved') FOR UPDATE`,
      [orderId],
    );
    return rows[0];
  }

  /** Trava sempre o pedido antes do pagamento, mantendo a ordem dos locks. */
  private async lockPayment(tx: Tx, id: string): Promise<PaymentRow | undefined> {
    await tx.query('SELECT 1 FROM orders WHERE id = (SELECT order_id FROM payments WHERE id = $1) FOR UPDATE', [id]);
    const { rows } = await tx.query<PaymentRow>('SELECT * FROM payments WHERE id = $1 FOR UPDATE', [id]);
    return rows[0];
  }

  private async transition(tx: Tx, payment: PaymentRow, to: PaymentStatus, source: string) {
    await tx.query('UPDATE payments SET status = $2, updated_at = now() WHERE id = $1', [payment.id, to]);
    await this.recordEvent(tx, payment.id, payment.status, to, source);
  }

  private async recordEvent(tx: Tx, id: string, from: PaymentStatus | null, to: PaymentStatus, source: string) {
    await tx.query('INSERT INTO payment_events (payment_id, from_status, to_status, source) VALUES ($1, $2, $3, $4)', [
      id, from, to, source,
    ]);
  }

  private toAppError(error: unknown): unknown {
    if (!(error instanceof GatewayError)) return error;
    this.log.warn({ gateway: this.gateway.name, reason: error.reason, detail: error.message }, 'falha no gateway');
    return error.reason === 'timeout'
      ? new AppError(504, 'gateway_timeout', 'O serviço de pagamento demorou a responder. Tente novamente.')
      : new AppError(502, 'gateway_error', 'O serviço de pagamento está indisponível. Tente novamente.');
  }
}
