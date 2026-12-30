import { randomUUID } from 'node:crypto';
import express, { type Express } from 'express';
import { rateLimit } from 'express-rate-limit';
import helmet from 'helmet';
import type { Logger } from 'pino';
import { pinoHttp } from 'pino-http';
import swaggerUi from 'swagger-ui-express';
import type { Env } from './config/env.js';
import type { Db } from './db/pool.js';
import { errorHandler, routeNotFound } from './http/errors.js';
import { openapi } from './http/openapi.js';
import { AddressBook } from './modules/addresses/address-book.js';
import { addressRoutes } from './modules/addresses/address-routes.js';
import { authRoutes } from './modules/auth/auth-routes.js';
import { AuthService } from './modules/auth/auth-service.js';
import { catalogRoutes } from './modules/catalog/catalog.js';
import { orderRoutes } from './modules/orders/order-routes.js';
import { OrderService } from './modules/orders/order-service.js';
import type { PaymentGateway } from './modules/payments/gateway.js';
import { PaymentService } from './modules/payments/payment-service.js';
import { AddressLookup } from './modules/shipping/address-lookup.js';
import { Freight } from './modules/shipping/freight.js';
import type { MelhorEnvio } from './modules/shipping/melhor-envio.js';
import { shippingRoutes } from './modules/shipping/shipping-routes.js';
import { webhookRoutes } from './modules/webhooks/webhook-routes.js';

interface Dependencies {
  db: Db;
  gateway: PaymentGateway;
  log: Logger;
  env: Pick<
    Env,
    'ORDER_TTL_MINUTES' | 'ENABLE_PAYMENT_SIMULATION' | 'TRUST_PROXY_HOPS' | 'WEBHOOK_SECRET' | 'COOKIE_SECURE'
  >;
  /** Substituído nos testes, que não acessam a internet. */
  addresses?: AddressLookup;
  /** Sem transportadora, o frete é estimado. */
  carrier?: MelhorEnvio;
  writesPerMinute?: number;
  loginsPerMinute?: number;
}

export function createApp({
  db, gateway, log, env, addresses = new AddressLookup(log), carrier, writesPerMinute = 40, loginsPerMinute = 10,
}: Dependencies): {
  app: Express;
  payments: PaymentService;
} {
  const auth = new AuthService(db);
  const freight = new Freight(db, log, carrier);
  const orders = new OrderService(db, env.ORDER_TTL_MINUTES, freight);
  const payments = new PaymentService(db, gateway, log);

  const app = express();
  app.set('trust proxy', env.TRUST_PROXY_HOPS);
  app.use(
    pinoHttp({
      logger: log,
      // O mesmo id vai para o log e para o cliente, o que permite rastrear um erro relatado.
      genReqId: (_req, res) => {
        const id = randomUUID();
        res.setHeader('X-Request-Id', id);
        return id;
      },
    }),
  );
  // Sem HTTPS, a diretiva faria o navegador buscar os arquivos da documentação em um endereço que não existe.
  app.use(helmet({ contentSecurityPolicy: { directives: { upgradeInsecureRequests: env.COOKIE_SECURE ? [] : null } } }));
  // Antes do JSON, porque a assinatura é calculada sobre o corpo bruto.
  app.use('/api/v1', webhookRoutes(payments, env.WEBHOOK_SECRET));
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
  api.use('/docs', swaggerUi.serve, swaggerUi.setup(openapi, { customSiteTitle: 'Entrelinha API' }));
  api.get('/config', (_req, res) => {
    res.json({ data: { gateway: gateway.name, simulationEnabled: env.ENABLE_PAYMENT_SIMULATION } });
  });
  api.use(catalogRoutes(db));
  api.use(shippingRoutes(freight, addresses, writesPerMinute));
  api.use(authRoutes(auth, { cookieSecure: env.COOKIE_SECURE, attemptsPerMinute: loginsPerMinute }));
  api.use(addressRoutes(auth, new AddressBook(db)));
  api.use(orderRoutes({ db, auth, orders, payments, simulationEnabled: env.ENABLE_PAYMENT_SIMULATION }));
  app.use('/api/v1', api);

  app.use(routeNotFound);
  app.use(errorHandler);
  return { app, payments };
}
