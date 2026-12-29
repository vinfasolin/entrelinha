// Envia a mesma sequência às duas APIs e compara status e corpo.
// Ids, datas e códigos Pix são trocados por marcadores: mudam a cada execução.
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { createHmac } from 'node:crypto';

const SECRET = 'segredo_do_benchmark';
const psql = (query) => execSync(`docker compose exec -T db psql -U bench -qAt -c "${query}"`, { encoding: 'utf8' }).trim();

const order = (items, customer = {}, shipping = {}) => ({
  customer: { name: ' Clarice Teste ', email: 'Clarice@Example.com', phone: '(11) 91234-5678', ...customer },
  shipping: { zip: '01310-100', street: 'Av. Paulista', number: '1000', city: 'São Paulo', state: 'sp', ...shipping },
  items,
});
const normalize = (text) =>
  text
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, '<uuid>')
    .replace(/payments_[0-9a-f]{16}/g, '<remoto>')
    .replace(/\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z/g, '<data>');

async function record(base) {
  const log = [];
  let lastCookie;
  const call = async (name, path, { method = 'GET', body, key, raw, cookie, signature } = {}) => {
    const res = await fetch(base + path, {
      method,
      headers: { 'Content-Type': 'application/json', ...(key && { 'Idempotency-Key': key }), ...(cookie && { Cookie: cookie }), ...(signature && { 'X-Webhook-Signature': signature }) },
      body: raw ?? (body && JSON.stringify(body)),
    });
    const text = await res.text();
    const headers = Object.fromEntries(
      [...res.headers].filter(([h]) => h !== 'x-request-id' && /^(x-|content-security|cross-|referrer|strict|origin-agent)/.test(h)),
    );
    const session = res.headers.get('set-cookie');
    // Os atributos do cookie importam; a ordem, o token e a data de validade não.
    const cookieFlags = session?.split('; ').map((p) => p.replace(/=[0-9a-f]{64}/, '=<token>')).filter((p) => !/^(Expires|Max-Age=0)/.test(p)).sort();
    const parsed = text ? JSON.parse(text) : null;
    log.push({ name, status: res.status, body: text ? JSON.parse(normalize(text)) : null, headers, cookieFlags, requestId: !!res.headers.get('x-request-id') });
    if (session) lastCookie = session.split(';')[0];
    return parsed?.data;
  };
  const post = (name, path, options = {}) => call(name, `/api/v1${path}`, { method: 'POST', ...options });
  const uuid = () => crypto.randomUUID();

  await call('saúde', '/health');
  await call('rota inexistente', '/api/v1/nada');
  await call('configuração', '/api/v1/config');
  const products = await call('produtos', '/api/v1/products');
  await call('produtos filtrados', '/api/v1/products?category=acessorios');
  await call('categoria inválida', '/api/v1/products?category=x');
  await call('produto', '/api/v1/products/camisa-margem');
  await call('produto inexistente', '/api/v1/products/nada');
  const [a, b] = products[0].variants;
  const soldOut = products.flatMap((p) => p.variants).find((v) => v.stock === 0);

  await post('sem chave', '/orders', { body: order([{ variantId: a.id, quantity: 1 }]) });
  await post('json inválido', '/orders', { raw: '{', key: uuid() });
  await post('sacola vazia', '/orders', { body: order([]), key: uuid() });
  await post('campos inválidos', '/orders', {
    key: uuid(), body: order([{ variantId: a.id, quantity: 1 }], { name: 'A', email: 'x@y', phone: '1' }, { zip: '1', city: ' ', state: 'XX' }),
  });
  await post('itens repetidos', '/orders', { key: uuid(), body: order([{ variantId: a.id, quantity: 1 }, { variantId: a.id, quantity: 2 }]) });
  await post('variante inexistente', '/orders', { key: uuid(), body: order([{ variantId: 9999, quantity: 1 }]) });
  await post('esgotado', '/orders', { key: uuid(), body: order([{ variantId: soldOut.id, quantity: 1 }]) });

  const key = uuid();
  const body = order([{ variantId: b.id, quantity: 1 }, { variantId: a.id, quantity: 2 }]);
  const { id } = await post('pedido', '/orders', { key, body });
  await post('mesma chave', '/orders', { key, body });
  await post('chave com outros dados', '/orders', { key, body: order([{ variantId: a.id, quantity: 1 }]) });
  await call('estoque reservado', '/api/v1/products/camiseta-nota-de-rodape');
  await post('aprovar sem Pix', `/orders/${id}/simulate`, { body: { action: 'approve' } });
  await post('gerar Pix', `/orders/${id}/payments`);
  await post('Pix já ativo', `/orders/${id}/payments`);
  await post('ação inválida', `/orders/${id}/simulate`, { body: { action: 'x' } });
  await post('recusar', `/orders/${id}/simulate`, { body: { action: 'decline' } });
  await post('novo Pix', `/orders/${id}/payments`);
  await post('aprovar', `/orders/${id}/simulate`, { body: { action: 'approve' } });
  await post('cancelar pago', `/orders/${id}/cancel`);
  await call('pedido pago', `/api/v1/orders/${id}`);

  const other = await post('outro pedido', '/orders', { key: uuid(), body: order([{ variantId: a.id, quantity: 1 }]) });
  await post('Pix do outro', `/orders/${other.id}/payments`);
  await post('cancelar', `/orders/${other.id}/cancel`);
  await call('estoque devolvido', '/api/v1/products/camiseta-nota-de-rodape');
  await call('id inválido', '/api/v1/orders/abc');
  await call('pedido inexistente', `/api/v1/orders/${uuid()}`);

  const race = order([{ variantId: b.id, quantity: 1 }]);
  const same = uuid();
  const ids = await Promise.all(
    Array.from({ length: 5 }, () =>
      fetch(`${base}/api/v1/orders`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': same }, body: JSON.stringify(race),
      }).then(async (r) => (await r.json()).data.id)),
  );
  log.push({ name: 'corrida com a mesma chave', status: 0, body: new Set(ids).size, headers: {} });

  // Contas, permissões e histórico
  const person = (name) => ({ name: `${name} Teste`, email: `${name}@Example.com`, password: 'uma senha longa' });
  await post('cadastro inválido', '/auth/register', { body: { name: 'A', email: 'x', password: 'curta' } });
  await post('cadastro vazio', '/auth/register', { body: {} });
  await post('cadastro', '/auth/register', { body: person('clarice') });
  const owner = lastCookie;
  await post('e-mail repetido', '/auth/register', { body: person('clarice') });
  await post('login errado', '/auth/login', { body: { email: 'clarice@example.com', password: 'errada' } });
  await post('login desconhecido', '/auth/login', { body: { email: 'ninguem@example.com', password: 'errada' } });
  await post('login sem senha', '/auth/login', { body: { email: 'clarice@example.com' } });
  await post('segundo cadastro', '/auth/register', { body: person('machado') });
  const stranger = lastCookie;
  await call('conta atual', '/api/v1/auth/me', { cookie: owner });
  await call('conta de visitante', '/api/v1/auth/me');
  await call('sessão falsa', '/api/v1/auth/me', { cookie: 'entrelinha_session=abc' });

  const mine = [];
  for (let i = 0; i < 3; i++) mine.push((await post('pedido com conta', '/orders', { key: uuid(), cookie: owner, body: order([{ variantId: b.id, quantity: 1 }]) })).id);
  await post('Pix com conta', `/orders/${mine[0]}/payments`, { cookie: owner });
  await post('recusa com conta', `/orders/${mine[0]}/simulate`, { cookie: owner, body: { action: 'decline' } });
  await post('segunda tentativa', `/orders/${mine[0]}/payments`, { cookie: owner });
  await call('transações', `/api/v1/orders/${mine[0]}/payments`, { cookie: owner });
  await post('cancelar com conta', `/orders/${mine[1]}/cancel`, { cookie: owner });
  for (const [who, cookie] of [['visitante', undefined], ['outra conta', stranger]]) {
    await call(`${who} vê`, `/api/v1/orders/${mine[0]}`, { cookie });
    await call(`${who} vê transações`, `/api/v1/orders/${mine[0]}/payments`, { cookie });
    await post(`${who} paga`, `/orders/${mine[0]}/payments`, { cookie });
    await post(`${who} cancela`, `/orders/${mine[0]}/cancel`, { cookie });
    await post(`${who} aprova`, `/orders/${mine[0]}/simulate`, { cookie, body: { action: 'approve' } });
    await call(`${who} no histórico`, '/api/v1/orders', { cookie });
    await call(`${who} na administração`, '/api/v1/admin/orders', { cookie });
  }
  for (const query of ['', '?pageSize=2', '?pageSize=2&page=2', '?status=cancelled', '?page=99', '?status=x', '?page=0', '?pageSize=51'])
    await call(`histórico ${query}`, `/api/v1/orders${query}`, { cookie: owner });
  psql("UPDATE users SET role = 'admin' WHERE email = 'machado@example.com'");
  await call('administrador vê pedido alheio', `/api/v1/orders/${mine[0]}`, { cookie: stranger });
  await call('administrador lista', '/api/v1/admin/orders?pageSize=4', { cookie: stranger });

  // Webhooks
  const [paymentId, remoteId] = psql(`SELECT id, provider_id FROM payments WHERE order_id = '${mine[0]}' AND status = 'pending'`).split('|');
  const hook = (name, event, { secret = SECRET, age = 0, signature } = {}) => {
    const raw = typeof event === 'string' ? event : JSON.stringify(event);
    const time = Math.floor(Date.now() / 1000) - age;
    const signed = `t=${time},v1=${createHmac('sha256', secret).update(`${time}.${raw}`).digest('hex')}`;
    return post(name, '/webhooks/payments', { raw, signature: signature ?? signed });
  };
  const event = (id, data = {}) => ({
    id, type: 'payment.updated', data: { id: remoteId, reference: paymentId, amount: 89.9, status: 'approved', ...data },
  });
  await hook('webhook sem assinatura', event('e1'), { signature: 'x' });
  await hook('webhook com outro segredo', event('e1'), { secret: 'outro' });
  await hook('webhook antigo', event('e1'), { age: 600 });
  await hook('webhook com JSON inválido', '{');
  await hook('webhook com status desconhecido', event('e1', { status: 'refunded' }));
  await hook('webhook com valor errado', event('e1', { amount: 1 }));
  await hook('webhook de pagamento inexistente', event('e1', { reference: uuid() }));
  await hook('webhook aprova', event('e1'));
  await hook('webhook repetido', event('e1'));
  await hook('webhook atrasado', event('e2', { status: 'declined' }));
  await call('pedido pago por webhook', `/api/v1/orders/${mine[0]}`, { cookie: owner });
  await call('trilha com webhook', `/api/v1/orders/${mine[0]}/payments`, { cookie: owner });

  await post('sair', '/auth/logout', { cookie: owner });
  await call('sessão encerrada', '/api/v1/auth/me', { cookie: owner });
  await call('contrato OpenAPI', '/api/v1/openapi.json');
  return log;
}

const [nodeUrl, rustUrl] = process.argv.slice(2);
const clean = () =>
  psql("TRUNCATE webhook_events, payment_events, payments, order_items, orders, sessions, users; UPDATE product_variants SET stock = 20 WHERE size <> 'GG'");
clean();
const node = await record(nodeUrl);
clean();
const rust = await record(rustUrl);

let different = 0;
node.forEach((expected, i) => {
  try {
    assert.deepEqual(rust[i], expected);
  } catch (error) {
    different++;
    console.log(`DIFERENTE: ${expected.name}\n${error.message}\n`);
  }
});
console.log(`${node.length - different} de ${node.length} respostas iguais`);
process.exitCode = different ? 1 : 0;
