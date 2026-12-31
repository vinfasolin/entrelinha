import { randomBytes } from 'node:crypto';
import type { GatewayAction, GatewayPayment, PaymentGateway, PaymentMethod } from '../src/modules/payments/gateway.js';

const RESULT = { approve: 'approved', decline: 'declined', cancel: 'cancelled' } as const;

/** Dublê em memória para testar as regras do pedido sem HTTP. */
export class FakeGateway implements PaymentGateway {
  readonly name = 'fake';

  async create({ method }: { method: PaymentMethod }): Promise<GatewayPayment> {
    const id = `payments_${randomBytes(8).toString('hex')}`;
    return { id, status: 'pending', pixCode: method === 'pix' ? `SIMULATED_PIX_NOT_PAYABLE_${id}` : null };
  }

  async act(id: string, action: GatewayAction): Promise<GatewayPayment> {
    return { id, status: RESULT[action], pixCode: null };
  }
}
