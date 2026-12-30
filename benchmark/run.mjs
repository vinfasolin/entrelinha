// Uso: node run.mjs [segundos por medição] [repetições]
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';

const seconds = Number(process.argv[2] ?? 10);
const repeats = Number(process.argv[3] ?? 3);
const PORTS = { node: 3401, rust: 3402 };
const SETUPS = [
  { name: '1 CPU', env: { API_CPUS: '2', WORKERS: '1', DB_POOL: '10' } },
  { name: '4 CPUs', env: { API_CPUS: '0-3', WORKERS: '4', DB_POOL: '20' } },
];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const compose = (args, env = {}) =>
  execFileSync('docker', ['compose', ...args], { env: { ...process.env, ...env }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const sql = (q) => compose(['exec', '-T', 'db', 'psql', '-U', 'bench', '-qAt', '-c', q]).trim();
const cgroup = (service, file) => compose(['exec', '-T', service, 'cat', `/sys/fs/cgroup/${file}`]).trim();
const cpu = (service) => Number(/usage_usec (\d+)/.exec(cgroup(service, 'cpu.stat'))[1]);
const mb = (service, file) => Math.round(Number(cgroup(service, file)) / 1048576);
const median = (list) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)];
// Mil contas já com sessão: com uma só, todos os pedidos disputariam a mesma linha do banco.
const token = (n) => String(n).padStart(64, '0');
const reset = () =>
  sql(`TRUNCATE webhook_events, payment_events, payments, order_items, orders, addresses, sessions, users;
    UPDATE product_variants SET stock = 1000000000;
    WITH people AS (INSERT INTO users (name, email, password_hash) SELECT 'Teste', n || '@example.com', '-' FROM generate_series(1, 1000) n RETURNING id, email)
    INSERT INTO sessions SELECT encode(sha256(convert_to(lpad(split_part(email, '@', 1), 64, '0'), 'UTF8')), 'hex'), id, now() + interval '1 day' FROM people`);

async function ready(port) {
  for (let i = 0; i < 100; i++) {
    if (await fetch(`http://localhost:${port}/health`, { headers: { Connection: 'close' } }).then((r) => r.ok, () => false)) return;
    await sleep(100);
  }
  throw new Error('API não respondeu');
}
const ms = (text) => {
  const [, n, unit] = /([\d.]+)(us|ms|s)/.exec(text);
  return Number(n) * { us: 0.001, ms: 1, s: 1000 }[unit];
};
function wrk(api, path, time, script) {
  const out = compose(['run', '--rm', '--no-deps', 'wrk', '-t1', '-c64', `-d${time}s`, '--latency', '-H', `Cookie: entrelinha_session=${token(1)}`,
    ...(script ? ['-s', `/wrk/${script}`] : []), `http://${api}:3333${path}`]);
  return {
    rps: Math.round(Number(/Requests\/sec:\s+([\d.]+)/.exec(out)[1])),
    p50: ms(/^\s+50%\s+(\S+)/m.exec(out)[1]),
    p99: ms(/^\s+99%\s+(\S+)/m.exec(out)[1]),
    errors: Number(/Non-2xx or 3xx responses: (\d+)/.exec(out)?.[1] ?? 0),
    socketErrors: /Socket errors: (.*)/.exec(out)?.[1] ?? '',
  };
}

const order = {
  customer: { name: 'Clarice Teste', email: 'clarice@example.com', phone: '11912345678' },
  shipping: { zip: '01310100', street: 'Av. Paulista', number: '1000', district: 'Bela Vista', city: 'São Paulo', state: 'SP' },
  items: [{ variantId: 1, quantity: 1 }],
};
const post = async (port, path, body = {}, headers = {}) => {
  const res = await fetch(`http://localhost:${port}/api/v1${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID(), Cookie: `entrelinha_session=${token(1)}`, ...headers },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()).data;
};

const SCENARIOS = [
  { name: 'Sem banco (GET /config)', path: () => '/api/v1/config' },
  { name: 'Catálogo (GET /products)', path: () => '/api/v1/products' },
  { name: 'Consulta de pedido (GET /orders/:id)', path: async (port) => `/api/v1/orders/${(await post(port, '/orders', order, { Connection: 'close' })).id}` },
  { name: 'Criação de pedido (POST /orders)', path: () => '/api/v1/orders', script: 'orders.lua' },
];

compose(['up', '-d', '--build', '--wait', 'db', 'sandbox']);
compose(['--profile', 'tools', 'build', 'node', 'rust', 'wrk']);

const results = [];
const memory = [];
for (const setup of SETUPS) {
  const samples = {};
  for (let round = 0; round < repeats; round++) {
    for (const api of round % 2 ? ['rust', 'node'] : ['node', 'rust']) {
      compose(['stop', 'node', 'rust']);
      compose(['up', '-d', '--force-recreate', '--no-deps', api], setup.env);
      await ready(PORTS[api]);
      await sleep(1000);
      const idle = mb(api, 'memory.current');
      for (const { name, path, script } of SCENARIOS) {
        reset();
        const target = await path(PORTS[api]);
        wrk(api, target, 3, script); // aquecimento
        const before = [cpu(api), cpu('db')];
        const sample = wrk(api, target, seconds, script);
        sample.apiCpu = (cpu(api) - before[0]) / (seconds * 1e6);
        sample.dbCpu = (cpu('db') - before[1]) / (seconds * 1e6);
        ((samples[name] ??= {})[api] ??= []).push(sample);
        console.log(setup.name, round + 1, api, name, JSON.stringify(sample));
      }
      memory.push({ setup: setup.name, api, idle, peak: mb(api, 'memory.peak') });
    }
  }
  for (const [scenario, apis] of Object.entries(samples)) {
    const row = { setup: setup.name, scenario };
    for (const [api, list] of Object.entries(apis)) {
      row[api] = Object.fromEntries(
        ['rps', 'p50', 'p99', 'apiCpu', 'dbCpu'].map((k) => [k, Number(median(list.map((s) => s[k])).toFixed(2))]),
      );
      row[api].errors = list.reduce((n, s) => n + s.errors, 0);
      row[api].range = [Math.min(...list.map((s) => s.rps)), Math.max(...list.map((s) => s.rps))];
    }
    results.push(row);
  }
}

// O que uma pessoa sente: pedido + Pix, um por vez, com um gateway que leva 200 ms.
const purchase = {};
compose(['up', '-d', '--force-recreate', '--no-deps', 'node', 'rust'], SETUPS[0].env);
reset();
compose(['exec', '-T', 'sandbox', 'node', '-e',
  `fetch('http://127.0.0.1:4010/_sandbox/scenario',{method:'PUT',headers:{'Content-Type':'application/json'},body:'{"scenario":"slow"}'})`]);
for (const api of ['node', 'rust']) {
  await ready(PORTS[api]);
  const times = [];
  for (let i = 0; i < 70; i++) {
    const start = performance.now();
    const { id } = await post(PORTS[api], '/orders', order);
    await post(PORTS[api], `/orders/${id}/payments`);
    if (i >= 20) times.push(performance.now() - start);
  }
  purchase[api] = Number(median(times).toFixed(1));
}

const memorySummary = Object.fromEntries(
  SETUPS.flatMap((s) => ['node', 'rust'].map((api) => {
    const list = memory.filter((m) => m.setup === s.name && m.api === api);
    return [`${s.name} ${api}`, { idle: median(list.map((m) => m.idle)), peak: median(list.map((m) => m.peak)) }];
  })),
);
const report = { date: new Date().toISOString(), seconds, repeats, connections: 64, results, memory: memorySummary, purchaseMs: purchase };
writeFileSync('results.json', JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify(report, null, 1));
