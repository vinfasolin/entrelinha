import { pino } from 'pino';
import { createApp } from './app.js';
import { loadEnv } from './config/env.js';
import { migrate } from './db/migrate.js';
import { createPool } from './db/pool.js';
import { MelhorEnvio } from './modules/shipping/melhor-envio.js';
import { JuntosSeFazGateway } from './modules/payments/juntosefaz-gateway.js';

const env = loadEnv();
const log = pino({ level: env.LOG_LEVEL, redact: ['req.headers.authorization', 'req.headers.cookie', 'res.headers["set-cookie"]'] });
const db = createPool(env.DATABASE_URL);
db.on('error', (err) => log.error({ err }, 'conexão ociosa com o banco falhou'));

const gateway = new JuntosSeFazGateway({
  baseUrl: env.GATEWAY_BASE_URL,
  token: env.GATEWAY_TOKEN,
  timeoutMs: env.GATEWAY_TIMEOUT_MS,
});

const carrier = env.MELHOR_ENVIO_TOKEN
  ? new MelhorEnvio({
      baseUrl: env.MELHOR_ENVIO_BASE_URL,
      token: env.MELHOR_ENVIO_TOKEN,
      contact: env.MELHOR_ENVIO_CONTACT,
      originZip: env.SHIPPING_ORIGIN_ZIP,
    })
  : undefined;

await migrate(db);
const { app, payments } = createApp({
  db,
  gateway,
  carrier,
  log,
  env,
  writesPerMinute: env.WRITES_PER_MINUTE,
  loginsPerMinute: env.LOGINS_PER_MINUTE,
});

const server = app.listen(env.PORT, (error) => {
  if (error) throw error;
  log.info({ port: env.PORT, gateway: gateway.name, freight: carrier ? 'melhor-envio' : 'estimate' }, 'API no ar');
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
