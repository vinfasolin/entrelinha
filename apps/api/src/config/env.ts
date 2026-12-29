import { z } from 'zod';

const flag = z.enum(['true', 'false']).default('false').transform((v) => v === 'true');

const schema = z.object({
  DATABASE_URL: z.string().min(1),
  PORT: z.coerce.number().int().positive().default(3333),
  LOG_LEVEL: z.enum(['silent', 'debug', 'info', 'warn', 'error']).default('info'),
  ORDER_TTL_MINUTES: z.coerce.number().positive().default(15),
  GATEWAY_BASE_URL: z.url(),
  GATEWAY_TOKEN: z.string().min(1),
  GATEWAY_TIMEOUT_MS: z.coerce.number().int().positive().default(8000),
  ENABLE_PAYMENT_SIMULATION: flag,
  /** Vazio desativa a rota de webhooks. */
  WEBHOOK_SECRET: z.union([z.literal(''), z.string().min(16)]).default(''),
  /** Sem token, o frete usa a tabela estimada. */
  MELHOR_ENVIO_TOKEN: z.string().default(''),
  MELHOR_ENVIO_BASE_URL: z.url().default('https://sandbox.melhorenvio.com.br'),
  MELHOR_ENVIO_CONTACT: z.string().default(''),
  SHIPPING_ORIGIN_ZIP: z.string().regex(/^\d{8}$/).default('01310100'),
  COOKIE_SECURE: flag,
  WRITES_PER_MINUTE: z.coerce.number().int().positive().default(40),
  LOGINS_PER_MINUTE: z.coerce.number().int().positive().default(10),
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).default(0),
});

export type Env = z.infer<typeof schema>;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const result = schema.safeParse(source);
  if (!result.success) {
    const details = result.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`).join('\n');
    throw new Error(`Configuração inválida:\n${details}`);
  }
  return result.data;
}
