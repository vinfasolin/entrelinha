export type GatewayStatus = 'pending' | 'approved' | 'declined' | 'failed' | 'cancelled';
export type GatewayAction = 'approve' | 'decline' | 'cancel';

/** Só o Pix tem retorno próprio no gateway; os demais são aceitos apenas como nome. */
export const PAYMENT_METHODS = ['pix', 'credit_card', 'debit_card', 'boleto'] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export interface GatewayPayment {
  id: string;
  status: GatewayStatus;
  pixCode: string | null;
}

/** Contrato da camada de integração. O domínio não conhece o provedor concreto. */
export interface PaymentGateway {
  readonly name: string;
  create(input: { method: PaymentMethod; amountCents: number; reference: string; description: string }): Promise<GatewayPayment>;
  act(id: string, action: GatewayAction): Promise<GatewayPayment>;
}

/** O gateway falhou ou respondeu algo que não podemos confiar. */
export class GatewayError extends Error {
  constructor(
    readonly reason: 'timeout' | 'network' | 'http' | 'invalid_response',
    message: string,
  ) {
    super(message);
  }
}
