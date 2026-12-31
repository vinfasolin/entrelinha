import { z } from 'zod';
import { GatewayError, type GatewayAction, type GatewayPayment, type PaymentGateway, type PaymentMethod } from './gateway.js';

const OFFICIAL_HOST = 'www.juntosefaz.com.br';

const responseSchema = z.object({
  id: z.string().min(1),
  status: z.enum(['pending', 'approved', 'declined', 'failed', 'cancelled']),
  environment: z.literal('staging'),
  amount: z.number().optional(),
  reference: z.string().optional(),
  pix_code: z.string().optional(),
});

/**
 * Cliente do staging Juntos Se Faz. O mesmo código atende o sandbox local
 * (apps/sandbox), que segue o contrato documentado: só mudam URL e token.
 *
 * O staging não persiste nada: GET /payments/:id responde "pending" para
 * qualquer id. Por isso não há consulta de status aqui; a fonte da verdade é o
 * nosso banco, atualizado pelas respostas de criação e de ação.
 */
export class JuntosSeFazGateway implements PaymentGateway {
  /** Gravado em cada pagamento: não mistura cobranças oficiais com as do simulador local. */
  readonly name: 'juntosefaz' | 'sandbox-local';

  constructor(
    private readonly options: { baseUrl: string; token: string; timeoutMs: number; fetch?: typeof fetch },
  ) {
    this.name = new URL(options.baseUrl).hostname === OFFICIAL_HOST ? 'juntosefaz' : 'sandbox-local';
  }

  async create(input: { method: PaymentMethod; amountCents: number; reference: string; description: string }): Promise<GatewayPayment> {
    const amount = input.amountCents / 100;
    const body = await this.post('/payments', {
      amount,
      currency: 'BRL',
      method: input.method,
      reference: input.reference,
      description: input.description,
    });
    if (body.amount !== amount || body.reference !== input.reference) {
      throw new GatewayError('invalid_response', 'valor ou referência divergente na resposta');
    }
    return { id: body.id, status: body.status, pixCode: body.pix_code ?? null };
  }

  async act(id: string, action: GatewayAction): Promise<GatewayPayment> {
    const body = await this.post(`/payments/${encodeURIComponent(id)}/${action}`, {});
    if (body.id !== id) throw new GatewayError('invalid_response', 'id divergente na resposta');
    return { id: body.id, status: body.status, pixCode: body.pix_code ?? null };
  }

  private async post(path: string, payload: unknown) {
    const request = this.options.fetch ?? fetch;
    let response: Response;
    let json: unknown;
    try {
      response = await request(this.options.baseUrl + path, {
        method: 'POST',
        headers: { Authorization: `Bearer ${this.options.token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(this.options.timeoutMs),
        redirect: 'error',
      });
      json = await response.json().catch(() => null);
    } catch (error) {
      const timedOut = error instanceof Error && error.name === 'TimeoutError';
      throw new GatewayError(timedOut ? 'timeout' : 'network', timedOut ? 'tempo esgotado' : 'falha de rede');
    }
    if (!response.ok) throw new GatewayError('http', `HTTP ${response.status}`);
    const parsed = responseSchema.safeParse(json);
    if (!parsed.success) throw new GatewayError('invalid_response', 'formato inesperado');
    return parsed.data;
  }
}
