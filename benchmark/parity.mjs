// Envia a mesma sequência às duas APIs e compara status e corpo.
// Ids, datas e códigos Pix são trocados por marcadores: mudam a cada execução.
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { createHmac } from 'node:crypto';

const SECRET = 'segredo_do_benchmark';
const psql = (query) => execSync(`docker compose exec -T db psql -U bench -qAt -c "${query}"`, { encoding: 'utf8' }).trim();

const order = (items, customer = {}, shipping = {}, extra = {}) => ({
  customer: { name: ' Clarice Teste ', email: 'Clarice@Example.com', phone: '(11) 91234-5678', ...customer },
  shipping: { zip: '01310-100', street: 'Av. Paulista', number: '1000', district: 'Bela Vista', city: 'São Paulo', state: 'sp', ...shipping },
  items,
  ...extra,
});
const normalize = (text) =>
  text
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, '<uuid>')
    .replace(/payments_[0-9a-f]{16}/g, '<remoto>')
    .replace(/\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d+(Z|\+00:00)/g, '<data>');

async function record(base) {
  const log = [];
  let lastCookie;
  // Quem compra na maior parte da sequência. Visitante é `cookie: ''`.
  let buyer = '';
  const call = async (name, path, { method = 'GET', body, key, raw, cookie = buyer, signature } = {}) => {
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
  for (const query of ['q=bone', 'q=ALGODÃO', 'q=%25', 'q=_', 'q=%5C', 'q=nada+disso', 'q=', 'sort=price_asc', 'sort=price_desc', 'sort=name',
    'category=vestuario&q=camis&sort=name', 'sort=x', `q=${'a'.repeat(81)}`, `category=x&sort=x&q=${'a'.repeat(81)}`])
    await call(`busca ${query.slice(0, 40)}`, `/api/v1/products?${query}`);
  await call('produto', '/api/v1/products/camisa-margem');
  await call('produto inexistente', '/api/v1/products/nada');
  const [a, b] = products[0].variants;
  const soldOut = products.flatMap((p) => p.variants).find((v) => v.stock === 0);

  for (const [zip, items] of [['01310-100', `${a.id}:1`], ['69005010', `${a.id}:2,${b.id}:10`], ['20040002', `${a.id}:1,${a.id}:3`], ['01310100', `${a.id}:0`],
    ['01310100', '9999:1'], ['123', `${a.id}:1`], ['00000000', `${a.id}:1`], ['01310100', 'x'], ['01310100', `${a.id}:100`], ['01310100', `${a.id}:1,`],
    ['01310100', Array(21).fill(`${a.id}:1`).join()], ['01310100', `${a.id}: 1`]])
    await call(`frete ${zip} ${items.slice(0, 20)}`, `/api/v1/shipping/quote?zip=${zip}&items=${encodeURIComponent(items)}`);
  await call('frete sem dados', '/api/v1/shipping/quote');
  await call('CEP curto', '/api/v1/shipping/address/123');
  await call('CEP de faixa inexistente', '/api/v1/shipping/address/00000000');

  const person = (name) => ({ name: `${name} Teste`, email: `${name}@Example.com`, password: 'Uma senha l0nga!' });
  await post('pedido sem conta', '/orders', { key: uuid(), body: order([{ variantId: a.id, quantity: 1 }]) });
  await post('cadastro de quem compra', '/auth/register', { body: person('cecilia') });
  buyer = lastCookie;
  await call('conta nova, sem telefone', '/api/v1/auth/me');
  await call('conta nova, sem endereços', '/api/v1/addresses');

  await post('sem chave', '/orders', { body: order([{ variantId: a.id, quantity: 1 }]) });
  await post('json inválido', '/orders', { raw: '{', key: uuid() });
  await post('sacola vazia', '/orders', { body: order([]), key: uuid() });
  await post('campos inválidos', '/orders', {
    key: uuid(), body: order([{ variantId: a.id, quantity: 1 }], { name: 'A', email: 'x@y', phone: '1' }, { zip: '1', city: ' ', state: 'XX' }),
  });
  const one = [{ variantId: a.id, quantity: 1 }];
  for (const [name, shipping, extra] of [
    ['UF de outro CEP', { state: 'RJ' }], ['UF de outro CEP e sem rua', { state: 'RJ', street: '' }], ['sem bairro', { district: undefined }],
    ['CEP inexistente', { zip: '00000000' }], ['entrega inválida', {}, { delivery: 'x' }], ['frete diferente do visto', {}, { expectedShippingCents: 1 }],
  ]) await post(name, '/orders', { key: uuid(), body: order(one, {}, shipping, extra) });
  await post('entrega expressa com frete visto', '/orders', { key: uuid(), body: order(one, {}, { zip: '20040002', state: 'RJ' }, { delivery: 'express', expectedShippingCents: 2990 }) });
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
  const card = await post('pedido no cartão', '/orders', { key: uuid(), body: order([{ variantId: a.id, quantity: 1 }]) });
  await post('meio inválido', `/orders/${card.id}/payments`, { body: { method: 'cheque' } });
  for (const method of ['credit_card', 'debit_card', 'boleto']) {
    await post(`pagar com ${method}`, `/orders/${card.id}/payments`, { body: { method } });
    await post(`recusar ${method}`, `/orders/${card.id}/simulate`, { body: { action: 'decline' } });
  }
  await call('tentativas por meio', `/api/v1/orders/${card.id}/payments`, { cookie: buyer });
  await post('desistir do cartão', `/orders/${card.id}/cancel`);
  await call('estoque devolvido', '/api/v1/products/camiseta-nota-de-rodape');
  await call('id inválido', '/api/v1/orders/abc');
  await call('pedido inexistente', `/api/v1/orders/${uuid()}`);

  const race = order([{ variantId: b.id, quantity: 1 }]);
  const same = uuid();
  const ids = await Promise.all(
    Array.from({ length: 5 }, () =>
      fetch(`${base}/api/v1/orders`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': same, Cookie: buyer }, body: JSON.stringify(race),
      }).then(async (r) => (await r.json()).data.id)),
  );
  log.push({ name: 'corrida com a mesma chave', status: 0, body: new Set(ids).size, headers: {} });

  // Endereços: o da primeira compra já está salvo
  await call('telefone da compra', '/api/v1/auth/me');
  const [first] = await call('endereço da compra', '/api/v1/addresses');
  const place = (label, extra = {}) => ({ ...order([]).shipping, label, ...extra });
  const second = await post('novo endereço', '/addresses', { body: place(' Casa da praia ', { zip: '20040-002', state: 'rj', complement: ' Apto 1 ' }) });
  await post('endereço vazio', '/addresses', { body: {} });
  await post('endereço com JSON inválido', '/addresses', { raw: '{' });
  for (const [name, extra] of [['sem nome', { label: ' ' }], ['campos longos', { label: 'a'.repeat(31), street: 'a'.repeat(161), complement: 'a'.repeat(81) }], ['UF trocada', { state: 'RJ' }],
    ['UF trocada e sem nome', { state: 'RJ', label: undefined }], ['UF inexistente', { state: 'XX' }], ['CEP inexistente', { zip: '00000000' }]])
    await post(`endereço ${name}`, '/addresses', { body: { ...place('Casa'), ...extra } });
  await post('troca o padrão', `/addresses/${second.id}/default`);
  await call('padrão vem primeiro', '/api/v1/addresses');
  await call('altera endereço', `/api/v1/addresses/${second.id}`, { method: 'PUT', body: place('Trabalho') });
  await call('altera com erro', `/api/v1/addresses/${second.id}`, { method: 'PUT', body: place('Trabalho', { number: '' }) });
  await call('id de endereço inválido', '/api/v1/addresses/abc', { method: 'PUT', body: place('Casa') });
  await post('padrão inexistente', `/addresses/${uuid()}/default`);
  await call('exclui o padrão', `/api/v1/addresses/${second.id}`, { method: 'DELETE' });
  await call('exclui de novo', `/api/v1/addresses/${second.id}`, { method: 'DELETE' });
  await call('o que sobrou é o padrão', '/api/v1/addresses');
  for (let i = 0; i < 10; i++) await post(`endereço ${i + 2} de 10`, '/addresses', { body: place('Outro') });
  await call('endereços de visitante', '/api/v1/addresses', { cookie: '' });

  // Contas, permissões e histórico
  await post('cadastro inválido', '/auth/register', { body: { name: 'A', email: 'x', password: 'curta' } });
  await post('cadastro vazio', '/auth/register', { body: {} });
  for (const password of ['123456789', 'Uma senha longa!', 'uma senha l0nga!', '', 5, `Aa1!${'a'.repeat(130)}`, 'a'.repeat(130)])
    await post(`senha ${String(password).slice(0, 20)}`, '/auth/register', { body: { ...person('fraca'), password } });
  await post('login com senha vazia', '/auth/login', { body: { email: 'clarice@example.com', password: '' } });
  await post('cadastro', '/auth/register', { body: person('clarice') });
  const owner = lastCookie;
  await post('e-mail repetido', '/auth/register', { body: person('clarice') });
  await post('login errado', '/auth/login', { body: { email: 'clarice@example.com', password: 'errada' } });
  await post('login desconhecido', '/auth/login', { body: { email: 'ninguem@example.com', password: 'errada' } });
  await post('login sem senha', '/auth/login', { body: { email: 'clarice@example.com' } });
  await post('segundo cadastro', '/auth/register', { body: person('machado') });
  const stranger = lastCookie;
  await call('altera endereço alheio', `/api/v1/addresses/${first.id}`, { method: 'PUT', cookie: stranger, body: place('Meu') });
  await post('padrão alheio', `/addresses/${first.id}/default`, { cookie: stranger });
  await call('exclui endereço alheio', `/api/v1/addresses/${first.id}`, { method: 'DELETE', cookie: stranger });
  await call('conta atual', '/api/v1/auth/me', { cookie: owner });
  await call('conta de visitante', '/api/v1/auth/me', { cookie: '' });
  await call('sessão falsa', '/api/v1/auth/me', { cookie: 'entrelinha_session=abc' });

  const mine = [];
  for (let i = 0; i < 3; i++) mine.push((await post('pedido com conta', '/orders', { key: uuid(), cookie: owner, body: order([{ variantId: b.id, quantity: 1 }]) })).id);
  await post('Pix com conta', `/orders/${mine[0]}/payments`, { cookie: owner });
  await post('recusa com conta', `/orders/${mine[0]}/simulate`, { cookie: owner, body: { action: 'decline' } });
  await post('segunda tentativa', `/orders/${mine[0]}/payments`, { cookie: owner });
  await call('transações', `/api/v1/orders/${mine[0]}/payments`, { cookie: owner });
  await post('cancelar com conta', `/orders/${mine[1]}/cancel`, { cookie: owner });
  for (const [who, cookie] of [['visitante', ''], ['outra conta', stranger]]) {
    await call(`${who} vê`, `/api/v1/orders/${mine[0]}`, { cookie });
    await call(`${who} vê transações`, `/api/v1/orders/${mine[0]}/payments`, { cookie });
    await post(`${who} paga`, `/orders/${mine[0]}/payments`, { cookie });
    await post(`${who} cancela`, `/orders/${mine[0]}/cancel`, { cookie });
    await post(`${who} aprova`, `/orders/${mine[0]}/simulate`, { cookie, body: { action: 'approve' } });
    await call(`${who} no histórico`, '/api/v1/orders', { cookie });
    await call(`${who} na administração`, '/api/v1/admin/orders', { cookie });
  }
  for (const query of ['', '?pageSize=2', '?pageSize=2&page=2', '?status=cancelled', '?page=99', '?status=x', '?fulfillment=preparing', '?fulfillment=x', '?page=0', '?pageSize=51'])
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
    id, type: 'payment.updated', data: { id: remoteId, reference: paymentId, amount: 102.8, status: 'approved', ...data },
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

  // Envio
  const ship = (name, body, { cookie = stranger, order = mine[0] } = {}) => post(name, `/admin/orders/${order}/fulfillment`, { cookie, body });
  await ship('envio por visitante', { status: 'shipped' }, { cookie: '' });
  await ship('envio por cliente', { status: 'shipped' }, { cookie: owner });
  await ship('entrega antes do envio', { status: 'delivered' });
  await ship('envio de pedido não pago', { status: 'shipped' }, { order: mine[2] });
  await ship('envio de pedido inexistente', { status: 'shipped' }, { order: uuid() });
  await ship('envio com id inválido', { status: 'shipped' }, { order: 'abc' });
  await ship('estado desconhecido', { status: 'preparing' });
  await ship('sem estado', {});
  await ship('rastreio inválido', { status: 'shipped', trackingCode: 'a b' });
  await ship('envio', { status: 'shipped', trackingCode: ' br123456789br ' });
  await ship('envio repetido', { status: 'shipped' });
  await call('dono vê o envio', `/api/v1/orders/${mine[0]}`, { cookie: owner });
  await call('lista enviados', '/api/v1/admin/orders?fulfillment=shipped', { cookie: stranger });
  await ship('entrega', { status: 'delivered' });

  const page = await fetch(`${base}/api/v1/docs/`);
  log.push({ name: 'página da documentação', status: page.status, body: /swagger-ui/.test(await page.text()), headers: {} });
  const change = (name, path, body, cookie = owner) => call(name, `/api/v1/auth/${path}`, { method: 'PUT', cookie, body });
  const secret = person('clarice').password;
  for (const path of ['me', 'email', 'password']) {
    await change(`${path} de visitante`, path, {}, '');
    await change(`${path} vazio`, path, {});
  }
  await change('altera nome e telefone', 'me', { name: ' Clarice Nova ', phone: '(11) 98888-7777' });
  await change('apaga o telefone', 'me', { name: 'Clarice Nova', phone: null });
  await change('nome e telefone inválidos', 'me', { name: 'A', phone: 5 });
  await change('e-mail com senha errada', 'email', { email: 'nova@example.com', currentPassword: 'errada' });
  await change('e-mail de outra conta', 'email', { email: 'machado@example.com', currentPassword: secret });
  await change('troca o e-mail', 'email', { email: 'Nova@Example.com', currentPassword: secret });
  await post('outra sessão', '/auth/login', { body: { email: 'nova@example.com', password: secret } });
  const otherSession = lastCookie;
  await change('senha fraca', 'password', { currentPassword: secret, newPassword: 'fraca' });
  await change('senha com atual errada', 'password', { currentPassword: 'errada', newPassword: 'Outra senha 2026#' });
  await change('troca a senha', 'password', { currentPassword: secret, newPassword: 'Outra senha 2026#' });
  await call('sessão que trocou continua', '/api/v1/auth/me', { cookie: owner });
  await call('outra sessão caiu', '/api/v1/auth/me', { cookie: otherSession });
  await post('entra com a senha nova', '/auth/login', { body: { email: 'nova@example.com', password: 'Outra senha 2026#' } });
  await post('sair', '/auth/logout', { cookie: owner });
  await call('sessão encerrada', '/api/v1/auth/me', { cookie: owner });
  await call('contrato OpenAPI', '/api/v1/openapi.json');
  return log;
}

const [nodeUrl, rustUrl] = process.argv.slice(2);
const clean = () =>
  psql("TRUNCATE webhook_events, payment_events, payments, order_items, orders, addresses, sessions, users; UPDATE product_variants SET stock = 20 WHERE size <> 'GG'");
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
