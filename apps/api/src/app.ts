import express, { type Express } from 'express';
import { rateLimit } from 'express-rate-limit';
import helmet from 'helmet';
import type { Logger } from 'pino';
import { pinoHttp } from 'pino-http';
import type { Env } from './config/env.js';
import type { Db } from './db/pool.js';
import { errorHandler, routeNotFound } from './http/errors.js';
import { openapi } from './http/openapi.js';
import { catalogRoutes } from './modules/catalog/catalog.js';
import { orderRoutes } from './modules/orders/order-routes.js';
import { OrderService } from './modules/orders/order-service.js';
import type { PaymentGateway } from './modules/payments/gateway.js';
import { PaymentService } from './modules/payments/payment-service.js';

interface Dependencies {
  db: Db;
  gateway: PaymentGateway;
  log: Logger;
  env: Pick<Env, 'ORDER_TTL_MINUTES' | 'ENABLE_PAYMENT_SIMULATION' | 'TRUST_PROXY_HOPS'>;
  writesPerMinute?: number;
}

export function createApp({ db, gateway, log, env, writesPerMinute = 40 }: Dependencies): {
  app: Express;
  payments: PaymentService;
} {
  const orders = new OrderService(db, env.ORDER_TTL_MINUTES);
  const payments = new PaymentService(db, gateway, log);

  const app = express();
  app.set('trust proxy', env.TRUST_PROXY_HOPS);
  app.use(pinoHttp({ logger: log }));
  app.use(helmet());
  app.use(express.json({ limit: '32kb' }));

  app.get('/health', async (_req, res) => {
    await db.query('SELECT 1');
    res.json({ status: 'ok' });
  });

  const api = express.Router();
  api.use(
    rateLimit({
      windowMs: 60_000,
      limit: writesPerMinute,
      skip: (req) => req.method === 'GET',
      standardHeaders: 'draft-8',
      legacyHeaders: false,
      message: { error: { code: 'rate_limited', message: 'Muitas tentativas. Aguarde um minuto.' } },
    }),
  );
  api.get('/openapi.json', (_req, res) => void res.json(openapi));
  api.get('/config', (_req, res) => {
    res.json({ data: { gateway: gateway.name, simulationEnabled: env.ENABLE_PAYMENT_SIMULATION } });
  });
  api.use(catalogRoutes(db));
  api.use(orderRoutes(orders, payments, env.ENABLE_PAYMENT_SIMULATION));
  app.use('/api/v1', api);

  app.use(routeNotFound);
  app.use(errorHandler);
  return { app, payments };
}
