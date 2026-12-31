// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AccountProvider } from './account';
import { Addresses } from './Addresses';
import { CartProvider } from './cart';
import { Home } from './Catalog';
import { Checkout } from './Checkout';
import { Header } from './Header';
import { History } from './History';
import { OrderPage } from './OrderPage';
import { safePath, SignIn } from './SignIn';
import { forget } from './ui';

type Reply = { status?: number; body: unknown };
let replies: Record<string, Reply | (() => Reply)>;
let calls: { route: string; body: any; key: string | null }[];

const order = (status: string, payment: string | null) => ({
  id: 'p1', status, totalCents: 8990, createdAt: '2026-12-28T12:00:00.000Z', expiresAt: '2026-12-28T12:15:00.000Z',
  customerEmail: 'c•••@example.com', items: [{ productName: 'Camiseta', size: 'M', unitPriceCents: 8990, quantity: 1 }],
  delivery: { service: 'economy', priceCents: 1290, days: 4 }, fulfillment: null, recipient: null,
  payment: payment && { id: 't1', provider: 'sandbox-local', method: 'pix', amountCents: 8990, pixCode: 'PIX-DE-TESTE', status: payment },
});
const shipped = (status: string, trackingCode: string | null = null) => ({
  ...order('paid', 'approved'), fulfillment: { status, trackingCode, shippedAt: null, deliveredAt: null },
});
const product = {
  slug: 'camiseta', name: 'Camiseta', category: 'vestuario', description: '', composition: '', care: '',
  priceCents: 8990, photos: [{ url: '/fotos/a.webp', thumbUrl: '/fotos/a-720.webp', alt: 'Camiseta rosa' }], variants: [{ id: 1, size: 'M', stock: 3 }],
};

const clarice = { name: 'Clarice Teste', email: 'clarice@example.com', role: 'customer', phone: '11912345678' };
const home = {
  id: 'a1', label: 'Casa', isDefault: true, zip: '01310100', street: 'Avenida Paulista', number: '1000', complement: '',
  district: 'Bela Vista', city: 'São Paulo', state: 'SP',
};
const work = { ...home, id: 'a2', label: 'Trabalho', isDefault: false, zip: '20040002', street: 'Avenida Rio Branco', number: '5', city: 'Rio de Janeiro', state: 'RJ' };
const password = 'Uma senha l0nga!';

beforeEach(() => {
  forget();
  localStorage.clear();
  calls = [];
  replies = {
    'GET /auth/me': { body: { data: null } },
    'GET /addresses': { body: { data: [] } },
    'POST /auth/register': { status: 201, body: { data: { ...clarice, phone: null } } },
    'GET /config': { body: { data: { gateway: 'sandbox-local', simulationEnabled: true } } },
    'GET /shipping/address/01310100': {
      body: { data: { zip: '01310100', street: 'Avenida Paulista', district: 'Bela Vista', city: 'São Paulo', state: 'SP' } },
    },
    'GET /shipping/quote?zip=01310100&items=1%3A1': {
      body: { data: [
        { service: 'economy', name: 'Econômica', priceCents: 1290, days: 4, source: 'melhor-envio' },
        { service: 'express', name: 'Expressa', priceCents: 1990, days: 1, source: 'melhor-envio' },
      ] },
    },
    'GET /orders/p1/payments': { body: { data: [] } },
  };
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    const route = `${init.method ?? 'GET'} ${url.replace('/api/v1', '')}`;
    calls.push({ route, body: init.body && JSON.parse(init.body as string), key: new Headers(init.headers).get('Idempotency-Key') });
    const found = replies[route];
    const reply = typeof found === 'function' ? found() : found;
    if (!reply) return Response.json({ error: { message: `sem resposta para ${route}` } }, { status: 500 });
    return Response.json(reply.body, { status: reply.status ?? 200 });
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const show = (path: string, { header = false } = {}) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <AccountProvider><CartProvider>
        {header && <Header />}
        <main>
          <Routes>
            <Route index element={<Home />} />
            <Route path="sacola" element={<Checkout />} />
            <Route path="pedido/:id" element={<OrderPage />} />
            <Route path="entrar" element={<SignIn />} />
            <Route path="pedidos" element={<History />} />
            <Route path="enderecos" element={<Addresses />} />
            <Route path="admin" element={<History admin />} />
          </Routes>
        </main>
      </CartProvider></AccountProvider>
    </MemoryRouter>,
  );
async function expectAccessible() {
  // Contraste depende de layout real, que o jsdom não calcula.
  const { violations } = await axe.run(document.body, { rules: { 'color-contrast': { enabled: false } } });
  expect(violations.map((v) => `${v.id}: ${v.nodes[0]?.html}`)).toEqual([]);
}
const fillBag = () =>
  localStorage.setItem('entrelinha:sacola', JSON.stringify([
    { variantId: 1, slug: 'camiseta', name: 'Camiseta', size: 'M', priceCents: 8990, quantity: 1, stock: 3, photo: '/fotos/a-720.webp' },
  ]));
/** Rua, bairro, cidade e UF chegam pelo CEP. */
async function fillForm(user: ReturnType<typeof userEvent.setup>) {
  const data = {
    'Nome completo': 'Clarice Teste', 'E-mail': 'clarice@example.com', 'Telefone com DDD': '11912345678', CEP: '01310100', Número: '1000', Senha: password,
  };
  await screen.findByRole('group', { name: 'Crie sua conta' });
  for (const [label, value] of Object.entries(data)) await user.type(screen.getByLabelText(label), value);
  await screen.findByLabelText(/Econômica/);
}

describe('catálogo', () => {
  it('avisa a falha e permite tentar de novo', async () => {
    let attempts = 0;
    replies['GET /products'] = () =>
      attempts++ ? { body: { data: [product] } } : { status: 500, body: { error: { message: 'Erro interno.' } } };
    show('/');
    await userEvent.click(await screen.findByRole('button', { name: 'Tentar de novo' }));
    expect(await screen.findByRole('heading', { name: 'Camiseta' })).toBeTruthy();
    await expectAccessible();
  });

  it('busca na API e avisa quando não encontra', async () => {
    replies['GET /products'] = { body: { data: [product] } };
    replies['GET /products?q=chap%C3%A9u'] = { body: { data: [] } };
    show('/');
    await userEvent.type(screen.getByLabelText('Buscar peças'), 'chapéu');
    expect(await screen.findByText('Nenhuma peça encontrada.')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Ver todas as peças' }));
    expect(await screen.findByRole('heading', { name: 'Camiseta' })).toBeTruthy();
    expect((screen.getByLabelText('Buscar peças') as HTMLInputElement).value).toBe('');
  });
});

describe('checkout', () => {
  it('preenche o endereço pelo CEP e soma o frete escolhido', async () => {
    fillBag();
    show('/sacola');
    await fillForm(userEvent.setup());
    expect((screen.getByLabelText('Rua') as HTMLInputElement).value).toBe('Avenida Paulista');
    expect((screen.getByLabelText('UF') as HTMLSelectElement).value).toBe('SP');
    expect(screen.getByRole('button', { name: /Pagar R\$\s102,80/ })).toBeTruthy();
    await userEvent.click(screen.getByLabelText(/Expressa/));
    expect(screen.getByRole('button', { name: /Pagar R\$\s109,80/ })).toBeTruthy();
    await expectAccessible();
  });

  it('atualiza o valor quando o frete muda ao pagar', async () => {
    fillBag();
    replies['POST /orders'] = { status: 409, body: { error: { code: 'shipping_changed', message: 'O frete mudou.' } } };
    show('/sacola');
    await fillForm(userEvent.setup());
    replies['GET /shipping/quote?zip=01310100&items=1%3A1'] = {
      body: { data: [{ service: 'economy', name: 'Econômica', priceCents: 1590, days: 4, source: 'estimate' }] },
    };
    await userEvent.click(screen.getByRole('button', { name: /^Pagar/ }));
    expect(await screen.findByRole('button', { name: /Pagar R\$\s105,80/ })).toBeTruthy();
    expect(screen.getByText('O frete mudou.')).toBeTruthy();
    expect(screen.getByText('Valores estimados.')).toBeTruthy();
  });

  it('deixa preencher à mão quando a busca do CEP falha', async () => {
    fillBag();
    replies['GET /shipping/address/01310100'] = { status: 502, body: { error: { message: 'Preencha os campos.' } } };
    show('/sacola');
    await userEvent.type(await screen.findByLabelText('CEP'), '01310100');
    expect(await screen.findByText('Preencha os campos.')).toBeTruthy();
    await userEvent.type(screen.getByLabelText('Rua'), 'Avenida Paulista');
    expect((screen.getByLabelText('Rua') as HTMLInputElement).value).toBe('Avenida Paulista');
  });

  it('aponta os campos vazios, foca o primeiro e não envia', async () => {
    fillBag();
    show('/sacola');
    await screen.findByRole('group', { name: 'Crie sua conta' });
    await userEvent.click(screen.getByRole('button', { name: /Pagar/ }));
    expect(document.activeElement).toBe(screen.getByLabelText('Nome completo'));
    expect(screen.getByLabelText('CEP').getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByText('Crie uma senha para sua conta.')).toBeTruthy();
    expect(calls.some((c) => c.route.startsWith('POST'))).toBe(false);
    await expectAccessible();
  });

  it('reaproveita a chave ao repetir o envio e chega ao Pix', async () => {
    fillBag();
    let attempts = 0;
    replies['POST /orders'] = () =>
      attempts++ ? { status: 201, body: { data: order('awaiting_payment', null) } } : { status: 500, body: { error: { message: 'Falhou.' } } };
    replies['POST /orders/p1/payments'] = { status: 201, body: { data: order('awaiting_payment', 'pending') } };
    replies['GET /orders/p1'] = { body: { data: order('awaiting_payment', 'pending') } };
    const user = userEvent.setup();
    show('/sacola');
    await fillForm(user);
    await user.click(screen.getByRole('button', { name: /Pagar/ }));
    expect((await screen.findByRole('alert')).textContent).toContain('Falhou.');
    await user.click(screen.getByRole('button', { name: /Pagar/ }));
    expect(await screen.findByRole('heading', { name: 'Aguardando o Pix' })).toBeTruthy();

    // A conta nasce antes do pedido, e a segunda tentativa não a cria de novo.
    const registered = calls.filter((c) => c.route === 'POST /auth/register');
    expect(registered.map((c) => c.body)).toEqual([{ name: 'Clarice Teste', email: 'clarice@example.com', password }]);
    const sent = calls.filter((c) => c.route === 'POST /orders');
    expect(sent).toHaveLength(2);
    expect(sent[0]!.key).toBe(sent[1]!.key);
    expect(sent[0]!.body.items).toEqual([{ variantId: 1, quantity: 1 }]);
    await waitFor(() => expect(localStorage.getItem('entrelinha:sacola')).toBe('[]'));
  });

  it('e-mail já cadastrado vira login, sem perder o que foi digitado', async () => {
    fillBag();
    replies['POST /auth/register'] = { status: 409, body: { error: { code: 'email_taken', message: 'Já existe uma conta com este e-mail.' } } };
    replies['POST /auth/login'] = { body: { data: clarice } };
    const user = userEvent.setup();
    show('/sacola');
    await fillForm(user);
    await user.click(screen.getByRole('button', { name: /^Pagar/ }));
    expect((await screen.findByRole('alert')).textContent).toContain('Entre com a sua senha');
    await expectAccessible();
    await user.click(screen.getByRole('button', { name: 'Entrar e continuar' }));
    expect(await screen.findByRole('group', { name: 'Seus dados' })).toBeTruthy();
    expect((await screen.findByLabelText('Número') as HTMLInputElement).value).toBe('1000');
    expect(screen.queryByLabelText('Senha')).toBeNull();
    expect(calls.some((c) => c.route === 'POST /orders')).toBe(false);
  });

  it('usa o endereço padrão da conta e entrega em outro com um clique', async () => {
    fillBag();
    replies['GET /auth/me'] = { body: { data: clarice } };
    replies['GET /addresses'] = { body: { data: [home, work] } };
    replies['GET /shipping/quote?zip=20040002&items=1%3A1'] = {
      body: { data: [{ service: 'economy', name: 'Econômica', priceCents: 1890, days: 5, source: 'melhor-envio' }] },
    };
    replies['POST /orders'] = { status: 500, body: { error: { message: 'Falhou.' } } };
    const user = userEvent.setup();
    show('/sacola');
    expect((await screen.findByRole('radio', { name: /Casa/ }) as HTMLInputElement).checked).toBe(true);
    expect((screen.getByLabelText('Telefone com DDD') as HTMLInputElement).value).toBe('(11) 91234-5678');
    expect(screen.queryByLabelText('CEP')).toBeNull();
    await expectAccessible();
    await user.click(screen.getByRole('radio', { name: /Trabalho/ }));
    await user.click(await screen.findByRole('button', { name: /Pagar R\$\s108,80/ }));
    await screen.findByText('Falhou.');
    expect(calls.find((c) => c.route === 'POST /orders')!.body.shipping).toMatchObject({ zip: '20040-002', street: 'Avenida Rio Branco', number: '5' });
    expect(calls.some((c) => c.route === 'POST /addresses')).toBe(false);
  });

  it('salva o novo endereço com o nome escolhido, uma vez só', async () => {
    fillBag();
    replies['GET /auth/me'] = { body: { data: clarice } };
    replies['GET /addresses'] = { body: { data: [work] } };
    replies['POST /addresses'] = { status: 201, body: { data: { ...home, label: 'Casa da mãe', isDefault: false } } };
    replies['POST /orders'] = { status: 500, body: { error: { message: 'Falhou.' } } };
    const user = userEvent.setup();
    show('/sacola');
    await user.click(await screen.findByRole('radio', { name: 'Outro endereço' }));
    await user.type(screen.getByLabelText('CEP'), '01310100');
    await user.type(screen.getByLabelText('Número'), '1000');
    await user.click(screen.getByRole('radio', { name: 'Outro' }));
    await screen.findByLabelText(/Econômica/);
    await user.click(screen.getByRole('button', { name: /^Pagar/ }));
    expect(document.activeElement).toBe(screen.getByLabelText('Como quer chamar este endereço?'));
    await user.type(screen.getByLabelText('Como quer chamar este endereço?'), 'Casa da mãe');
    await expectAccessible();
    await user.click(screen.getByRole('button', { name: /^Pagar/ }));
    await screen.findByText('Falhou.');
    await user.click(await screen.findByRole('button', { name: /^Pagar R/ }));
    await waitFor(() => expect(calls.filter((c) => c.route === 'POST /orders')).toHaveLength(2));
    const added = calls.filter((c) => c.route === 'POST /addresses');
    expect(added).toHaveLength(1);
    expect(added[0]!.body).toMatchObject({ label: 'Casa da mãe', number: '1000', state: 'SP' });
  });

  it('sessão vencida ao pagar pede a senha de novo', async () => {
    fillBag();
    replies['GET /auth/me'] = { body: { data: clarice } };
    replies['GET /addresses'] = { body: { data: [home] } };
    replies['POST /orders'] = { status: 401, body: { error: { code: 'unauthenticated', message: 'Entre na sua conta para continuar.' } } };
    show('/sacola');
    await userEvent.click(await screen.findByRole('button', { name: /^Pagar R/ }));
    expect((await screen.findByRole('alert')).textContent).toContain('Sua sessão terminou');
    expect((screen.getByLabelText('E-mail') as HTMLInputElement).value).toBe('clarice@example.com');
  });
});

describe('endereços', () => {
  it('edita, troca o padrão e pede confirmação para excluir', async () => {
    let list = [home, work];
    replies['GET /auth/me'] = { body: { data: clarice } };
    replies['GET /addresses'] = () => ({ body: { data: list } });
    replies['PUT /addresses/a2'] = { body: { data: work } };
    replies['POST /addresses/a2/default'] = () => { list = [{ ...work, isDefault: true }, { ...home, isDefault: false }]; return { body: { data: list[0] } }; };
    replies['DELETE /addresses/a1'] = () => { list = list.filter((a) => a.id !== 'a1'); return { body: {} }; };
    const user = userEvent.setup();
    show('/enderecos');
    await user.click(await screen.findByRole('button', { name: 'Editar Trabalho' }));
    await expectAccessible();
    const form = within(screen.getByRole('form', { name: 'Editar Trabalho' }));
    expect((form.getByLabelText('Rua') as HTMLInputElement).value).toBe('Avenida Rio Branco');
    await user.clear(form.getByLabelText('Número'));
    await user.click(form.getByRole('button', { name: 'Salvar endereço' }));
    expect(document.activeElement).toBe(form.getByLabelText('Número'));
    await user.type(form.getByLabelText('Número'), '77');
    await user.click(form.getByRole('button', { name: 'Salvar endereço' }));
    expect(await screen.findByText('Endereço salvo.')).toBeTruthy();
    expect(calls.find((c) => c.route === 'PUT /addresses/a2')!.body).toMatchObject({ label: 'Trabalho', number: '77' });

    await user.click(await screen.findByRole('button', { name: 'Tornar padrão Trabalho' }));
    await waitFor(() => expect(screen.getByRole('heading', { name: /Trabalho/ }).textContent).toContain('Padrão'));
    await user.click(screen.getByRole('button', { name: 'Excluir Casa' }));
    expect(calls.some((c) => c.route.startsWith('DELETE'))).toBe(false);
    await user.click(screen.getByRole('button', { name: 'Sim, excluir' }));
    await waitFor(() => expect(screen.queryByRole('heading', { name: /Casa/ })).toBeNull());
    await expectAccessible();
  });
});

describe('pedido', () => {
  it('mostra a aprovação após a resposta do banco', async () => {
    replies['GET /orders/p1'] = { body: { data: order('awaiting_payment', 'pending') } };
    replies['POST /orders/p1/simulate'] = { body: { data: order('paid', 'approved') } };
    show('/pedido/p1');
    await userEvent.click(await screen.findByRole('button', { name: 'Aprovar' }));
    expect(await screen.findByRole('heading', { name: 'Pagamento aprovado' })).toBeTruthy();
    expect(screen.queryByDisplayValue('PIX-DE-TESTE')).toBeNull();
    await expectAccessible();
  });
});

describe('conta', () => {
  it('leva ao login, mostra o erro e depois o histórico', async () => {
    let attempts = 0;
    replies['POST /auth/login'] = () =>
      attempts++
        ? { body: { data: { name: 'Clarice', email: 'clarice@example.com', role: 'customer', phone: null } } }
        : { status: 401, body: { error: { message: 'E-mail ou senha incorretos.' } } };
    replies['GET /orders?page=1'] = {
      body: {
        data: [{ id: 'p1', status: 'paid', totalCents: 8990, createdAt: '2026-12-28T12:00:00.000Z', customerName: 'Clarice', itemCount: 2, firstItem: 'Camiseta' }],
        pagination: { page: 1, pageSize: 10, total: 1 },
      },
    };
    const user = userEvent.setup();
    show('/pedidos');
    await user.type(await screen.findByLabelText('E-mail'), 'clarice@example.com');
    await user.type(screen.getByLabelText('Senha'), 'uma senha longa');
    await expectAccessible();
    await user.click(screen.getByRole('button', { name: 'Entrar' }));
    expect((await screen.findByRole('alert')).textContent).toContain('incorretos');
    await user.click(screen.getByRole('button', { name: 'Entrar' }));
    expect((await screen.findByRole('link', { name: /Camiseta e mais 1/ })).textContent).toContain('Pago');
    await expectAccessible();
  });

  it('cadastra, aponta o campo com erro e mantém o que foi digitado', async () => {
    let attempts = 0;
    replies['POST /auth/register'] = () =>
      attempts++
        ? { status: 201, body: { data: { name: 'Clarice', email: 'clarice@example.com', role: 'customer', phone: null } } }
        : { status: 422, body: { error: { message: 'Confira.', fields: [{ path: 'password', message: 'Falta na senha: 10 caracteres.' }] } } };
    replies['GET /orders?page=1'] = { body: { data: [], pagination: { page: 1, pageSize: 10, total: 0 } } };
    const user = userEvent.setup();
    show('/entrar');
    await user.type(await screen.findByLabelText('E-mail'), 'clarice@example.com');
    await user.click(screen.getByRole('button', { name: 'Criar uma conta' }));
    expect((screen.getByLabelText('E-mail') as HTMLInputElement).value).toBe('clarice@example.com');
    await user.type(screen.getByLabelText('Nome completo'), 'Clarice');
    await user.type(screen.getByLabelText('Senha'), 'curta');
    await user.click(screen.getByRole('button', { name: 'Criar conta' }));
    const password = screen.getByLabelText('Senha');
    await waitFor(() => expect(document.activeElement).toBe(password));
    expect(password.getAttribute('aria-invalid')).toBe('true');
    expect((screen.getByLabelText('Nome completo') as HTMLInputElement).value).toBe('Clarice');
    await expectAccessible();
    const met = () => document.querySelectorAll('.rules .met').length;
    expect(met()).toBe(1);
    await user.type(password, ' e L0nga!');
    expect(met()).toBe(5);
    await user.click(screen.getByRole('button', { name: 'Mostrar senha' }));
    expect(password.getAttribute('type')).toBe('text');
    await user.type(password, '{Enter}');
    expect(await screen.findByText('Nenhum pedido ainda.')).toBeTruthy();
    expect(calls.findLast((c) => c.route === 'POST /auth/register')!.body).toEqual({
      name: 'Clarice', email: 'clarice@example.com', password: 'curta e L0nga!',
    });
  });

  it('volta ao login quando a sessão vence', async () => {
    replies['GET /auth/me'] = { body: { data: { name: 'C', email: 'c@example.com', role: 'customer', phone: null } } };
    replies['GET /orders?page=1'] = { status: 401, body: { error: { code: 'unauthenticated', message: 'Entre na sua conta para continuar.' } } };
    show('/pedidos');
    expect(await screen.findByRole('heading', { name: 'Entrar' })).toBeTruthy();
  });

  it('avisa quando não consegue sair, sem fingir que saiu', async () => {
    replies['GET /auth/me'] = { body: { data: { name: 'Clarice', email: 'c@example.com', role: 'customer', phone: null } } };
    replies['GET /orders?page=1'] = { body: { data: [], pagination: { page: 1, pageSize: 10, total: 0 } } };
    replies['POST /auth/logout'] = { status: 500, body: { error: { message: 'Erro.' } } };
    show('/pedidos', { header: true });
    await userEvent.click(await screen.findByRole('button', { name: /^Minha conta/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Sair' }));
    expect((await screen.findByRole('alert')).textContent).toBe('Não foi possível sair. Tente de novo.');
    expect(screen.getByRole('heading', { name: 'Meus pedidos' })).toBeTruthy();
  });

  it('a loja continua funcionando se a verificação da conta falhar', async () => {
    replies['GET /auth/me'] = { status: 500, body: { error: { message: 'Erro.' } } };
    fillBag();
    show('/sacola');
    expect(await screen.findByRole('group', { name: 'Crie sua conta' })).toBeTruthy();
  });

  it('barra quem não é administrador', async () => {
    replies['GET /auth/me'] = { body: { data: { name: 'C', email: 'c@example.com', role: 'customer', phone: null } } };
    show('/admin');
    expect(await screen.findByRole('heading', { name: 'Área restrita' })).toBeTruthy();
    expect(calls.some((c) => c.route.includes('/admin'))).toBe(false);
  });

  it('só volta para caminhos da própria loja', () => {
    expect(safePath('/sacola')).toBe('/sacola');
    for (const path of ['https://mal.example', '//mal.example', '/\\mal.example', null]) expect(safePath(path)).toBe('/pedidos');
  });
});

describe('envio', () => {
  it('administrador informa o rastreio e vê o erro do campo', async () => {
    replies['GET /auth/me'] = { body: { data: { name: 'Machado', email: 'm@example.com', role: 'admin', phone: null } } };
    replies['GET /orders/p1'] = { body: { data: shipped('preparing') } };
    replies['POST /admin/orders/p1/fulfillment'] = {
      status: 422, body: { error: { message: 'Confira.', fields: [{ path: 'trackingCode', message: 'Código inválido.' }] } },
    };
    show('/pedido/p1');
    const field = await screen.findByLabelText('Código de rastreio (opcional)');
    await userEvent.type(field, 'AA1');
    await userEvent.click(screen.getByRole('button', { name: 'Marcar como enviado' }));
    expect(await screen.findByText('Código inválido.')).toBeTruthy();
    expect(field.getAttribute('aria-invalid')).toBe('true');

    replies['POST /admin/orders/p1/fulfillment'] = { body: { data: shipped('shipped', 'AA123') } };
    await userEvent.click(screen.getByRole('button', { name: 'Marcar como enviado' }));
    expect(await screen.findByRole('heading', { name: 'Pedido a caminho' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Marcar como entregue' })).toBeTruthy();
    await expectAccessible();
  });

  it('cliente acompanha, mas não vê as ações de envio', async () => {
    replies['GET /orders/p1'] = { body: { data: shipped('shipped', 'AA123') } };
    show('/pedido/p1');
    expect(await screen.findByText('AA123')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Marcar como/ })).toBeNull();
  });
});
