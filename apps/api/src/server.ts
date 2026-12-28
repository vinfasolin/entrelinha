import { pino } from 'pino';
import { createApp } from './app.js';
import { loadEnv } from './config/env.js';
import { migrate } from './db/migrate.js';
import { createPool } from './db/pool.js';
import { JuntosSeFazGateway } from './modules/payments/juntosefaz-gateway.js';
import { MockGateway } from './modules/payments/mock-gateway.js';

const env = loadEnv();
const log = pino({ level: env.LOG_LEVEL, redact: ['req.headers.authorization', 'req.headers.cookie'] });
const db = createPool(env.DATABASE_URL);
db.on('error', (err) => log.error({ err }, 'conexão ociosa com o banco falhou'));

const gateway =
  env.PAYMENT_GATEWAY === 'juntosefaz'
    ? new JuntosSeFazGateway({
        baseUrl: env.GATEWAY_BASE_URL,
        token: env.GATEWAY_TOKEN,
        timeoutMs: env.GATEWAY_TIMEOUT_MS,
      })
    : new MockGateway();

await migrate(db);
const { app, payments } = createApp({ db, gateway, log, env });

const server = app.listen(env.PORT, (error) => {
  if (error) throw error;
  log.info({ port: env.PORT, gateway: gateway.name }, 'API no ar');
});

const expiration = setInterval(() => {
  payments
    .expireOverdue()
    .then((count) => count && log.info({ count }, 'pedidos expirados'))
    .catch((err) => log.error({ err }, 'falha ao expirar pedidos'));
}, 15_000);

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    clearInterval(expiration);
    server.close(() => void db.end().then(() => process.exit(0)));
  });
}
