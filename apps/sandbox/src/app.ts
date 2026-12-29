import { createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import express, { type ErrorRequestHandler, type Express } from 'express';

/**
 * SIMULAÇÃO LOCAL, não oficial, do staging Juntos Se Faz.
 *
 * Reproduz a parte de /payments descrita na documentação pública
 * (https://www.juntosefaz.com.br/gateway/docs), inclusive a ausência de estado:
 * nada é gravado e nenhuma transição é validada. Não movimenta dinheiro.
 */

const BASE_PATH = '/gateway/api/v1';
const FIELDS = [
  'amount', 'currency', 'description', 'name', 'email', 'reference', 'customer_id', 'payment_id',
  'order_id', 'method', 'quantity', 'interval', 'url', 'reason', 'metadata',
];
const CREATION_STATUS = ['pending', 'approved', 'declined', 'failed'];
const ACTIONS: Record<string, string> = {
  approve: 'approved', decline: 'declined', cancel: 'cancelled', capture: 'captured', refund: 'refunded',
  expire: 'expired', retry: 'pending', confirm: 'confirmed',
};

/** Falhas que o staging oficial não permite provocar. Controle exclusivo deste simulador. */
const SCENARIOS = ['normal', 'slow', 'unavailable', 'rate_limited', 'invalid_response'] as const;
type Scenario = (typeof SCENARIOS)[number];

const pick = (source: Record<string, unknown> = {}) =>
  Object.fromEntries(FIELDS.filter((f) => source[f] !== undefined).map((f) => [f, source[f]]));

const resource = (id: string, status: string, fields: object = {}) => ({
  ...fields,
  id,
  type: 'payments',
  status,
  environment: 'staging',
  simulated: true,
  created_at: new Date().toISOString(),
});

function sameToken(header: string | undefined, token: string) {
  const received = Buffer.from(header ?? '');
  const expected = Buffer.from(`Bearer ${token}`);
  return received.length === expected.length && timingSafeEqual(received, expected);
}

interface Options {
  token: string;
  slowMs?: number;
  /** Destino e segredo dos avisos. A documentação oficial não descreve webhooks. */
  webhook?: { url: string; secret: string; retryMs?: number };
}

/** Entrega com até 3 tentativas, como fazem os gateways reais. */
async function deliver({ url, secret, retryMs = 1000 }: NonNullable<Options['webhook']>, event: object) {
  const body = JSON.stringify(event);
  let status = 0;
  let response: unknown = null;
  for (let attempt = 1; attempt <= 3; attempt++) {
    const time = Math.floor(Date.now() / 1000);
    const signature = createHmac('sha256', secret).update(`${time}.${body}`).digest('hex');
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Webhook-Signature': `t=${time},v1=${signature}` },
        body,
        signal: AbortSignal.timeout(5000),
      });
      status = res.status;
      response = await res.json().catch(() => null);
      if (res.ok) return { attempts: attempt, status, response };
    } catch {
      status = 0;
    }
    if (attempt < 3) await new Promise((resolve) => setTimeout(resolve, retryMs));
  }
  return { attempts: 3, status, response };
}

export function createSandbox({ token, slowMs = 15_000, webhook }: Options): Express {
  let scenario: Scenario = 'normal';
  const app = express();
  app.use(express.json({ limit: '32kb' }));

  app.get('/_sandbox/scenario', (_req, res) => void res.json({ scenario, available: SCENARIOS }));
  app.put('/_sandbox/scenario', (req, res) => {
    const next = SCENARIOS.find((s) => s === req.body?.scenario);
    if (!next) return void res.status(422).json({ error: 'invalid_scenario', available: SCENARIOS });
    scenario = next;
    res.json({ scenario });
  });

  // Faz o papel do banco: avisa a loja de que o Pix foi pago, recusado etc.
  app.post('/_sandbox/webhooks', async (req, res) => {
    if (!webhook) return void res.status(409).json({ error: 'webhook_not_configured' });
    const { eventId = `evt_${randomUUID()}`, id, reference, amount, status } = req.body ?? {};
    const event = { id: eventId, type: 'payment.updated', data: { id, reference, amount, status } };
    res.json({ event, delivery: await deliver(webhook, event) });
  });

  const api = express.Router();
  api.get('/health', (_req, res) => void res.json({ status: 'ok', environment: 'staging', simulated: true }));

  api.use((req, res, next) => {
    if (!sameToken(req.get('Authorization'), token)) return void res.status(401).json({ error: 'invalid_token' });
    if (scenario === 'slow') return void setTimeout(next, slowMs);
    if (scenario === 'unavailable') return void res.status(500).json({ error: 'internal_error' });
    if (scenario === 'rate_limited') return void res.status(429).json({ error: 'rate_limited' });
    if (scenario === 'invalid_response') return void res.status(200).type('html').send('<h1>Manutenção</h1>');
    next();
  });

  api.post('/payments', (req, res) => {
    const fields = pick(req.body);
    const { amount, method } = fields;
    if (amount !== undefined && !(typeof amount === 'number' && Number.isFinite(amount) && amount > 0)) {
      return void res.status(422).json({ error: 'invalid_amount' });
    }
    const id = `payments_${randomBytes(8).toString('hex')}`;
    const status = CREATION_STATUS.includes(req.body?.status) ? req.body.status : 'pending';
    const pix = method === 'pix' ? { pix_code: `SIMULATED_PIX_NOT_PAYABLE_${id}` } : {};
    res.status(201).json({ ...resource(id, status, fields), ...pix });
  });

  api.get('/payments/:id', (req, res) => void res.json(resource(req.params.id, 'pending', pick(req.query))));

  api.post('/payments/:id/:action', (req, res, next) => {
    const status = Object.hasOwn(ACTIONS, req.params.action) ? ACTIONS[req.params.action] : undefined;
    if (!status) return next();
    res.json(resource(req.params.id, status, pick(req.body)));
  });

  app.use(BASE_PATH, api);
  app.use((_req, res) => void res.status(404).json({ error: 'not_found' }));
  const onError: ErrorRequestHandler = (error, _req, res, _next) => {
    const status = error.status === 400 || error.status === 413 ? error.status : 500;
    res.status(status).json({ error: { 400: 'invalid_json', 413: 'payload_too_large' }[status as 400] ?? 'internal_error' });
  };
  app.use(onError);
  return app;
}
