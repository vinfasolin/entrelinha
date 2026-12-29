import { describe, expect, it } from 'vitest';
import { loadEnv } from '../../src/config/env.js';

const minimal = { DATABASE_URL: 'postgres://x', GATEWAY_BASE_URL: 'https://gateway.example', GATEWAY_TOKEN: 'segredo-do-gateway' };

describe('configuração', () => {
  it('liga só o que é seguro por padrão', () => {
    expect(loadEnv(minimal)).toMatchObject({ ENABLE_PAYMENT_SIMULATION: false, WEBHOOK_SECRET: '', MELHOR_ENVIO_TOKEN: '', LOGINS_PER_MINUTE: 10 });
  });

  it('não sobe com configuração inválida e diz qual, sem mostrar o valor', () => {
    const load = () => loadEnv({ ...minimal, GATEWAY_BASE_URL: 'sem-protocolo', WEBHOOK_SECRET: 'curto', DATABASE_URL: undefined });
    expect(load).toThrow(/DATABASE_URL[\s\S]*GATEWAY_BASE_URL[\s\S]*WEBHOOK_SECRET/);
    expect(load).not.toThrow(/segredo-do-gateway|curto/);
  });
});
