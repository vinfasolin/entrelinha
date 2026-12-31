import { expect, test } from '@playwright/test';
import { addFirstPiece, buy, checkScreen, fillCheckout, openAccount, restock, sendWebhook, setGateway, signOut, signUp, sql } from './helpers';

test.beforeEach(({ page }) => {
  restock();
  setGateway('normal');
  // Erro de JavaScript em qualquer tela reprova o teste.
  page.on('pageerror', (error) => { throw error; });
});
test.afterAll(() => void setGateway('normal'));

test('compra e aprova o Pix', async ({ page }) => {
  await buy(page);
  await expect(page.getByLabel('Pix copia e cola')).not.toHaveValue('');
  await expect(page.getByRole('link', { name: 'Sacola, 0 itens' })).toBeVisible();
  await page.getByRole('button', { name: 'Aprovar' }).click();
  await expect(page.getByRole('list', { name: 'Andamento do pedido' }).locator('[aria-current]')).toHaveText('Pago');
  await expect(page.getByRole('heading', { name: 'Pagamento aprovado' })).toBeVisible();
  await expect(page.getByLabel('Pix copia e cola')).toBeHidden();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Pagamento aprovado' })).toBeVisible();
});

test('copia o código Pix', async ({ page, context, browserName }) => {
  test.skip(browserName === 'webkit', 'O WebKit do Playwright não expõe a permissão de área de transferência.');
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await buy(page);
  await page.getByRole('button', { name: 'Copiar código' }).click();
  await expect(page.getByText('Código copiado.')).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(await page.getByLabel('Pix copia e cola').inputValue());
});

test('pagamento recusado permite tentar de novo', async ({ page }) => {
  await buy(page);
  await page.getByRole('button', { name: 'Recusar' }).click();
  await page.getByRole('button', { name: 'Gerar novo Pix' }).click();
  await expect(page.getByRole('heading', { name: 'Tentativa 2' })).toBeVisible();
  await page.getByRole('button', { name: 'Aprovar' }).click();
  await expect(page.getByRole('heading', { name: 'Pagamento aprovado' })).toBeVisible();
});

for (const [name, button] of [['Cartão de crédito', 'cartão de crédito'], ['Cartão de débito', 'cartão de débito'], ['Boleto', 'boleto']] as const) {
  test(`compra com ${button}, simulado e sem pedir dados`, async ({ page }) => {
    await addFirstPiece(page);
    await page.goto('/sacola');
    await fillCheckout(page);
    const fields = await page.locator('form input:not([type=radio])').count();
    await page.getByRole('group', { name: 'Pagamento' }).getByRole('radio', { name }).check();
    // Nenhum campo novo: dados de cartão nunca são pedidos.
    await expect(page.locator('form input:not([type=radio])')).toHaveCount(fields);
    await page.getByRole('button', { name: new RegExp(`^Pagar R\\$.* com ${button}$`) }).click();
    await expect(page.getByRole('heading', { name: /^Aguardando o (cartão|boleto)$/ })).toBeVisible();
    await expect(page.getByLabel('Pix copia e cola')).toBeHidden();
    await expect(page.getByText('Pagamento simulado:')).toBeVisible();
    await page.getByRole('button', { name: 'Aprovar' }).click();
    await expect(page.getByRole('heading', { name: 'Pagamento aprovado' })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Histórico do pagamento' })).toContainText(name);
  });
}

test('cartão recusado permite trocar para o Pix', async ({ page }) => {
  await addFirstPiece(page);
  await page.goto('/sacola');
  await fillCheckout(page);
  await page.getByRole('radio', { name: 'Cartão de crédito' }).check();
  await checkScreen(page);
  await page.getByRole('button', { name: /^Pagar/ }).click();
  await page.getByRole('button', { name: 'Recusar' }).click();
  await expect(page.getByRole('heading', { name: 'Pagamento recusado' })).toBeVisible();
  await expect(page.getByRole('radio', { name: 'Cartão de crédito' })).toBeChecked();
  await checkScreen(page);
  await page.getByRole('radio', { name: 'Pix' }).check();
  await page.getByRole('button', { name: 'Gerar novo Pix' }).click();
  await expect(page.getByLabel('Pix copia e cola')).not.toHaveValue('');
  await expect(page.getByRole('heading', { name: 'Tentativa 2' })).toBeVisible();
});

test('gateway fora do ar não perde o pedido', async ({ page }) => {
  await addFirstPiece(page);
  await page.goto('/sacola');
  await fillCheckout(page);
  setGateway('unavailable');
  await page.getByRole('button', { name: /^Pagar/ }).click();
  await expect(page).toHaveURL(/\/pedido\//);
  await expect(page.getByRole('button', { name: 'Gerar novo Pix' })).toBeVisible();
  setGateway('normal');
  await page.getByRole('button', { name: 'Gerar novo Pix' }).click();
  await expect(page.getByLabel('Pix copia e cola')).not.toHaveValue('');
});

test('o aviso do gateway atualiza a tela sem recarregar', async ({ page }) => {
  await buy(page);
  await expect(page.getByLabel('Pix copia e cola')).toBeVisible();
  const order = page.url().split('/').pop()!;
  const [reference, id, cents] = sql(`SELECT id, provider_id, amount_cents FROM payments WHERE order_id = '${order}'`).split('|');
  sendWebhook({ id, reference, amount: Number(cents) / 100, status: 'approved' });
  await expect(page.getByRole('heading', { name: 'Pagamento aprovado' })).toBeVisible({ timeout: 10_000 });
});

test('cancela o pedido', async ({ page }) => {
  await buy(page);
  await page.getByRole('button', { name: 'Cancelar pedido' }).click();
  await expect(page.getByRole('button', { name: 'Manter pedido' })).toBeFocused();
  await page.getByRole('button', { name: 'Sim, cancelar' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toContainText(/cancelado/i);
  await expect(page.getByRole('link', { name: 'Voltar à loja' })).toBeVisible();
});

test('formulário aponta os erros e leva ao primeiro', async ({ page }) => {
  await addFirstPiece(page);
  await page.goto('/sacola');
  await page.getByRole('button', { name: /^Pagar/ }).click();
  await expect(page.getByLabel('Nome completo')).toBeFocused();
  await expect(page.getByLabel('Nome completo')).toHaveAccessibleDescription('Informe seu nome completo.');
  await page.getByLabel('Nome completo').fill('Clarice Teste');
  await expect(page.getByText('Informe seu nome completo.')).toBeHidden();
});

test('o frete muda com a escolha e entra no pedido', async ({ page }) => {
  await addFirstPiece(page);
  await page.goto('/sacola');
  await fillCheckout(page);
  await expect(page.getByRole('button', { name: /^Pagar R\$\s102,80/ })).toBeVisible();
  await page.getByText('Expressa').click();
  await page.getByRole('button', { name: /^Pagar R\$\s109,80/ }).click();
  await expect(page.getByText('Entrega expressa')).toBeVisible();
  await expect(page.getByLabel('Resumo do pedido')).toContainText('109,80');
});

test('exige tamanho e avisa', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('region', { name: 'Peças', exact: true }).getByRole('listitem').first().getByRole('link').click();
  await page.getByRole('button', { name: 'Adicionar à sacola' }).click();
  await expect(page.getByText('Escolha um tamanho para continuar.')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Sacola, 0 itens' })).toBeVisible();
});

test('altera a quantidade e remove da sacola', async ({ page }) => {
  await addFirstPiece(page);
  await page.goto('/sacola');
  await page.getByRole('button', { name: /^Aumentar/ }).click();
  await expect(page.getByRole('link', { name: 'Sacola, 2 itens' })).toBeVisible();
  await page.getByRole('button', { name: /^Diminuir/ }).click();
  await page.getByRole('button', { name: /^Remover/ }).click();
  await expect(page.getByRole('heading', { name: 'Sua sacola está vazia' })).toBeVisible();
});

test('filtra as peças', async ({ page }) => {
  await page.goto('/');
  const cards = page.getByRole('region', { name: 'Peças', exact: true }).locator('.card');
  await expect(cards).toHaveCount(6);
  await page.getByRole('button', { name: 'Acessórios' }).click();
  await expect(cards).toHaveCount(3);
  await expect(page).toHaveURL(/categoria=acessorios/);
  await page.getByLabel('Ordenar por').selectOption('Menor preço');
  await expect(cards.first()).toContainText('Meia Ponto e Vírgula');
  await page.getByLabel('Buscar peças').fill('bone');
  await expect(cards).toHaveCount(1);
  await expect(page.getByText('1 peça encontrada.')).toBeVisible();
  await page.reload();
  await expect(cards).toHaveCount(1);
});

test('conta: histórico, sessão e privacidade', async ({ page, browser }) => {
  const person = await signUp(page);
  await expect(page.getByText('Nenhum pedido ainda.')).toBeVisible();
  await addFirstPiece(page);
  await page.goto('/sacola');
  await expect(page.getByLabel('E-mail')).toHaveValue(person.email);
  await fillCheckout(page, person.email);
  await page.getByRole('button', { name: /^Pagar/ }).click();
  await expect(page.getByLabel('Pix copia e cola')).toBeVisible();
  const url = page.url();

  // Outra pessoa com o link não vê o pedido de quem tem conta.
  const other = await browser.newContext();
  const visitor = await other.newPage();
  await visitor.goto(url);
  await expect(visitor.getByRole('heading', { name: 'Pedido não encontrado' })).toBeVisible();
  await other.close();

  await openAccount(page);
  await page.getByRole('link', { name: 'Pedidos', exact: true }).click();
  await expect(page.locator('.orders li')).toHaveCount(1);
  await page.getByLabel('Situação').selectOption('Pago');
  await expect(page.getByText('Nenhum pedido com este filtro.')).toBeVisible();
  await page.goto('/admin');
  await expect(page.getByRole('heading', { name: 'Área restrita' })).toBeVisible();

  await page.goto('/pedidos');
  await signOut(page);
  await expect(page.getByRole('heading', { name: 'Entrar' })).toBeVisible();
  await page.getByLabel('E-mail').fill(person.email);
  await page.getByLabel('Senha').fill('senha errada aqui');
  await page.getByRole('button', { name: 'Entrar' }).click();
  await expect(page.getByRole('alert')).toHaveText('E-mail ou senha incorretos.');
  await page.getByLabel('Senha').fill(person.password);
  await page.getByRole('button', { name: 'Entrar' }).click();
  await expect(page.locator('.orders li')).toHaveCount(1);
});

test('administrador vê e pagina todos os pedidos', async ({ page }) => {
  const person = await signUp(page);
  sql(`UPDATE users SET role = 'admin' WHERE email = '${person.email}'`);
  sql(`INSERT INTO orders (status, total_cents, customer_name, customer_email, customer_phone, shipping, idempotency_key, request_hash, expires_at)
       SELECT 'cancelled', 1000, 'Pedido de teste', 'e2e@example.com', '11912345678', '{}', gen_random_uuid(), 'e2e', now() FROM generate_series(1, 12)`);
  await page.reload();
  await page.getByRole('link', { name: 'Todos os pedidos' }).click();
  await expect(page.locator('.orders li')).toHaveCount(10);
  await page.getByRole('button', { name: 'Próxima' }).click();
  await expect(page).toHaveURL(/pagina=2/);
  await expect(page.getByText(/^Página 2 de/)).toBeVisible();
  sql(`DELETE FROM orders WHERE request_hash = 'e2e'`);
});

test('compra só com o teclado', async ({ page, isMobile }) => {
  test.skip(isMobile, 'Teclado físico.');
  await page.goto('/');
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: 'Pular para o conteúdo' })).toBeFocused();
  await page.goto('/produto/' + sql('SELECT slug FROM products LIMIT 1'));
  const add = page.getByRole('button', { name: 'Adicionar à sacola' });
  await page.getByRole('radio').first().focus();
  await page.keyboard.press('Space');
  await page.keyboard.press('Tab');
  await expect(add).toBeFocused();
  await page.keyboard.press('Enter');
  const bag = page.getByRole('dialog', { name: 'Sua sacola' });
  await expect(bag.getByRole('button', { name: 'Fechar sacola' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(bag).toBeHidden();
  await expect(add).toBeFocused();
});

test('administrador envia e o cliente acompanha até a entrega', async ({ page, browser }) => {
  await signUp(page);
  await buy(page);
  await page.getByRole('button', { name: 'Aprovar' }).click();
  await expect(page.getByText('Entregar para Clarice Teste')).toBeVisible();
  const url = page.url();

  const staffContext = await browser.newContext({ baseURL: new URL(url).origin });
  const staff = await staffContext.newPage();
  const { email } = await signUp(staff);
  sql(`UPDATE users SET role = 'admin' WHERE email = '${email}'`);
  await staff.goto('/admin');
  await staff.getByLabel('Situação').selectOption('Em preparação');
  await staff.locator(`.orders a[href="${new URL(url).pathname}"]`).click();
  await staff.getByLabel('Código de rastreio (opcional)').fill('aa123456789br');
  await staff.getByRole('button', { name: 'Marcar como enviado' }).click();
  await expect(staff.getByRole('heading', { name: 'Pedido a caminho' })).toBeVisible();

  await page.reload();
  await expect(page.getByText('AA123456789BR')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Marcar como entregue' })).toBeHidden();
  await staff.getByRole('button', { name: 'Marcar como entregue' }).click();
  await expect(staff.getByRole('heading', { name: 'Pedido entregue' })).toBeVisible();
  await staffContext.close();
});
