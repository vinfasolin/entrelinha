import { randomBytes } from 'node:crypto';
import type { GatewayAction, GatewayPayment, PaymentGateway } from './gateway.js';

const RESULT = { approve: 'approved', decline: 'declined', cancel: 'cancelled' } as const;

/** MOCK: imita as respostas do staging sem usar a rede. Apenas para dev e testes. */
export class MockGateway implements PaymentGateway {
  readonly name = 'mock';

  async createPix(): Promise<GatewayPayment> {
    const id = `payments_${randomBytes(8).toString('hex')}`;
    return { id, status: 'pending', pixCode: `SIMULATED_PIX_NOT_PAYABLE_${id}` };
  }

  async act(id: string, action: GatewayAction): Promise<GatewayPayment> {
    return { id, status: RESULT[action], pixCode: null };
  }
}
