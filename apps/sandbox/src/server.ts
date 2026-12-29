import { createSandbox } from './app.ts';

const token = process.env.SANDBOX_TOKEN;
if (!token) throw new Error('Defina SANDBOX_TOKEN.');
const { WEBHOOK_URL: url, WEBHOOK_SECRET: secret } = process.env;
const port = Number(process.env.SANDBOX_PORT ?? 4010);

const server = createSandbox({ token, webhook: url && secret ? { url, secret } : undefined }).listen(port, (error) => {
  if (error) throw error;
  console.log(`Sandbox local (simulação não oficial) em http://localhost:${port}/gateway/api/v1`);
});
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    server.close(() => process.exit(0));
    server.closeAllConnections();
  });
}
