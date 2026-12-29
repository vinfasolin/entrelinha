import { createHmac, timingSafeEqual } from 'node:crypto';
import express, { Router } from 'express';
import { z } from 'zod';
import { AppError } from '../../http/errors.js';
import type { PaymentService } from '../payments/payment-service.js';

export const SIGNATURE_HEADER = 'X-Webhook-Signature';
const TOLERANCE_SECONDS = 300;

const eventSchema = z.object({
  id: z.string().min(1).max(100),
  type: z.literal('payment.updated'),
  data: z.object({
    id: z.string().min(1),
    reference: z.uuid(),
    amount: z.number().positive(),
    status: z.enum(['approved', 'declined', 'failed', 'cancelled']),
  }),
});
export type WebhookEvent = z.infer<typeof eventSchema>;

/**
 * Cabeçalho "t=<segundos>,v1=<hex>", com HMAC-SHA256 de "<t>.<corpo bruto>".
 * O horário entra na assinatura para impedir a reutilização de avisos antigos.
 */
export function verifySignature(body: Buffer, header: string | undefined, secret: string, now = Date.now() / 1000) {
  const [, time, signature] = /^t=(\d{1,12}),v1=([0-9a-f]{64})$/.exec(header ?? '') ?? [];
  if (!time || !signature || Math.abs(now - Number(time)) > TOLERANCE_SECONDS) return false;
  const expected = createHmac('sha256', secret).update(`${time}.`).update(body).digest();
  return timingSafeEqual(expected, Buffer.from(signature, 'hex'));
}

export function webhookRoutes(payments: PaymentService, secret: string): Router {
  const router = Router();
  // O corpo precisa chegar intacto: reserializar o JSON invalidaria a assinatura.
  router.post('/webhooks/payments', express.raw({ type: () => true, limit: '32kb' }), async (req, res) => {
    if (!secret) throw new AppError(404, 'route_not_found', 'Rota não encontrada.');
    const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    if (!verifySignature(body, req.get(SIGNATURE_HEADER), secret)) {
      throw new AppError(401, 'invalid_signature', 'Assinatura inválida.');
    }
    let json: unknown;
    try {
      json = JSON.parse(body.toString('utf8'));
    } catch {
      throw new AppError(400, 'invalid_body', 'Corpo da requisição inválido.');
    }
    const event = eventSchema.safeParse(json);
    if (!event.success) throw new AppError(422, 'invalid_event', 'Evento em formato desconhecido.');
    res.json({ data: { outcome: await payments.applyWebhook(event.data) } });
  });
  return router;
}
