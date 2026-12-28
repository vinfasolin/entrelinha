export type PaymentStatus =
  | 'creating'
  | 'pending'
  | 'approved'
  | 'declined'
  | 'failed'
  | 'cancelled'
  | 'expired';

/**
 * Transições permitidas. Estados sem saída são finais: um pagamento recusado,
 * cancelado ou expirado nunca volta a ser aprovado; uma nova tentativa cria
 * outro pagamento.
 */
const TRANSITIONS: Record<PaymentStatus, readonly PaymentStatus[]> = {
  creating: ['pending', 'declined', 'failed', 'cancelled', 'expired'],
  pending: ['approved', 'declined', 'failed', 'cancelled', 'expired'],
  approved: [],
  declined: [],
  failed: [],
  cancelled: [],
  expired: [],
};

export const canTransition = (from: PaymentStatus, to: PaymentStatus) => TRANSITIONS[from].includes(to);
