import { expect, test } from '@playwright/test';
import { addFirstPiece, buy, fillCheckout, newPerson, openAccount, restock, setGateway, signOut, sql } from './helpers';

test.beforeEach(({ page }) => {
  restock();
  setGateway('normal');
  page.on('pageerror', (error) => { throw error; });
});

test('visitante compra e sai com conta, telefone e endereço padrão', async ({ page }) => {
  await buy(page);
  await expect(page.getByLabel('Pix copia e cola')).toBeVisible();
  await openAccount(page);
  await page.getByRole('banner').getByRole('link', { name: 'Endereços' }).click();
  await expect(page.getByRole('heading', { name: 'Principal Padrão' })).toBeVisible();
  await expect(page.getByText('Avenida Paulista, 1000')).toBeVisible();
  await page.goto('/pedidos');
  await expect(page.locator('.orders li')).toHaveCount(1);

  // Na segunda compra não há nada para preencher.
  await addFirstPiece(page);
  await page.goto('/sacola');
  await expect(page.getByRole('radio', { name: /Principal/ })).toBeChecked();
  await expect(page.getByLabel('Telefone com DDD')).toHaveValue('(11) 91234-5678');
  await page.getByRole('button', { name: /^Pagar R/ }).click();
  await expect(page.getByLabel('Pix copia e cola')).toBeVisible();
});

test('a conta criada na compra já entra, continua aberta e aceita a senha escolhida', async ({ page }) => {
  await buy(page);
  await expect(page.getByText('Sua conta foi criada e você já entrou nela.')).toBeVisible();
  await page.getByRole('button', { name: 'Aprovar' }).click();
  await expect(page.getByRole('heading', { name: 'Pagamento aprovado' })).toBeVisible();
  const order = new URL(page.url()).pathname;

  // Recarregar não derruba a sessão.
  await page.reload();
  await page.getByRole('link', { name: 'Ver meus pedidos' }).click();
  await expect(page.locator(`.orders a[href="${order}"]`)).toBeVisible();
  const { data } = await (await page.request.get('/api/v1/auth/me')).json();

  // A mesma conta abre depois, com o e-mail e a senha da compra.
  await signOut(page);
  await expect(page.getByRole('heading', { name: 'Entrar' })).toBeVisible();
  await page.getByLabel('E-mail').fill(data.email);
  await page.getByLabel('Senha').fill(newPerson().password);
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(page.locator(`.orders a[href="${order}"]`)).toBeVisible();
});

test('sem senha não há compra, e a senha fraca é explicada', async ({ page }) => {
  await addFirstPiece(page);
  await page.goto('/sacola');
  await fillCheckout(page);
  const before = sql('SELECT count(*) FROM orders');
  await page.getByLabel('Senha').fill('');
  await page.getByRole('button', { name: /^Pagar/ }).click();
  await expect(page.getByText('Crie uma senha para sua conta.')).toBeVisible();
  await expect(page.getByLabel('Senha')).toBeFocused();
  await page.getByLabel('Senha').fill('curta');
  await page.getByRole('button', { name: /^Pagar/ }).click();
  await expect(page.getByText('A senha ainda não cumpre todos os requisitos.')).toBeVisible();
  await expect(page).toHaveURL('/sacola');
  expect(sql('SELECT count(*) FROM orders')).toBe(before);
});

test('e-mail que já tem conta pede a senha e continua a mesma compra', async ({ page }) => {
  await buy(page);
  await openAccount(page);
  await page.getByRole('banner').getByRole('link', { name: 'Pedidos' }).click();
  await expect(page.locator('.orders li')).toHaveCount(1);
  const email = sql('SELECT email FROM users ORDER BY created_at DESC LIMIT 1');
  await signOut(page);
  await expect(page.getByRole('heading', { name: 'Entrar' })).toBeVisible();
  await addFirstPiece(page);
  await page.goto('/sacola');
  await fillCheckout(page, email);
  await page.getByRole('button', { name: /^Pagar/ }).click();
  await expect(page.getByRole('alert')).toContainText('Já existe uma conta com este e-mail');
  await page.getByRole('button', { name: 'Entrar e continuar' }).click();
  await expect(page.getByRole('radio', { name: /Principal/ })).toBeChecked();
  await page.getByRole('button', { name: /^Pagar R/ }).click();
  await expect(page.getByLabel('Pix copia e cola')).toBeVisible();
  await page.goto('/pedidos');
  await expect(page.locator('.orders li')).toHaveCount(2);
});

test('entrega em outro endereço, que fica salvo com o nome escolhido', async ({ page }) => {
  await buy(page);
  await expect(page.getByLabel('Pix copia e cola')).toBeVisible();
  await addFirstPiece(page);
  await page.goto('/sacola');
  await page.getByRole('radio', { name: 'Outro endereço' }).check();
  await page.route('**/api/v1/shipping/address/*', (route) =>
    route.fulfill({ json: { data: { zip: '20040002', street: 'Avenida Rio Branco', district: 'Centro', city: 'Rio de Janeiro', state: 'RJ' } } }),
  );
  await page.getByRole('textbox', { name: 'CEP' }).fill('20040002');
  await expect(page.getByLabel('Rua')).toHaveValue('Avenida Rio Branco');
  await page.getByLabel('Número', { exact: true }).fill('5');
  await page.getByRole('radio', { name: 'Outro', exact: true }).check();
  await page.getByLabel('Como quer chamar este endereço?').pressSequentially('Casa da praia');
  await page.getByRole('button', { name: /^Pagar R/ }).click();
  await expect(page.getByText('Avenida Rio Branco, 5')).toBeVisible();

  await page.goto('/enderecos');
  await expect(page.getByRole('heading', { name: 'Principal Padrão' })).toBeVisible();
  await page.getByRole('button', { name: 'Tornar padrão Casa da praia' }).click();
  await expect(page.getByRole('heading', { name: 'Casa da praia Padrão' })).toBeVisible();
  await page.getByRole('button', { name: 'Excluir Principal' }).click();
  await page.getByRole('button', { name: 'Sim, excluir' }).click();
  await expect(page.locator('.addresses > li')).toHaveCount(1);

  await page.getByRole('button', { name: 'Editar Casa da praia' }).click();
  await page.getByRole('radio', { name: 'Trabalho' }).check();
  await page.getByLabel('Complemento').fill('Sala 3');
  await page.getByRole('button', { name: 'Salvar endereço' }).click();
  await expect(page.getByText('Avenida Rio Branco, 5, Sala 3')).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Trabalho Padrão' })).toBeVisible();
});
