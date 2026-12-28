import { z } from 'zod';

const flag = z.enum(['true', 'false']).default('false').transform((v) => v === 'true');

const schema = z
  .object({
    DATABASE_URL: z.string().min(1),
    PORT: z.coerce.number().int().positive().default(3333),
    LOG_LEVEL: z.enum(['silent', 'debug', 'info', 'warn', 'error']).default('info'),
    ORDER_TTL_MINUTES: z.coerce.number().positive().default(15),
    PAYMENT_GATEWAY: z.enum(['juntosefaz', 'mock']).default('mock'),
    GATEWAY_BASE_URL: z.url().default('https://www.juntosefaz.com.br/gateway/api/v1'),
    GATEWAY_TOKEN: z.string().default(''),
    GATEWAY_TIMEOUT_MS: z.coerce.number().int().positive().default(8000),
    ENABLE_PAYMENT_SIMULATION: flag,
    TRUST_PROXY_HOPS: z.coerce.number().int().min(0).default(0),
  })
  .refine((e) => e.PAYMENT_GATEWAY !== 'juntosefaz' || e.GATEWAY_TOKEN !== '', {
    path: ['GATEWAY_TOKEN'],
    message: 'obrigatório quando PAYMENT_GATEWAY=juntosefaz',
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
