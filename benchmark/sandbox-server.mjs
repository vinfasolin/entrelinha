import { createSandbox } from './app.ts';
createSandbox({ token: process.env.SANDBOX_TOKEN, slowMs: Number(process.env.SLOW_MS) }).listen(4010);
