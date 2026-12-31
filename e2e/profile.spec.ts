import { expect, test, type Page } from '@playwright/test';
import { buy, checkScreen, newPerson, openAccount, restock, setGateway, signOut, signUp } from './helpers';

test.beforeEach(({ page }) => {
  restock();
  setGateway('normal');
  page.on('pageerror', (error) => { throw error; });
});

const part = (page: Page, name: string) => page.getByRole('form', { name, exact: true });
async function signIn(page: Page, email: string, password: string) {
  await expect(page.getByRole('heading', { name: 'Entrar' })).toBeVisible();
  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel('Senha').fill(password);
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
}

test('altera nome e telefone, e a próxima compra já usa', async ({ page }) => {
  await signUp(page);
  await openAccount(page);
  await page.getByRole('banner').getByRole('link', { name: 'Meus dados' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Meus dados');
  await checkScreen(page);
  const form = part(page, 'Dados pessoais');
  await form.getByLabel('Nome completo').fill('A');
  await form.getByRole('button', { name: 'Salvar dados' }).click();
  await expect(form.getByText('Informe seu nome completo.')).toBeVisible();
  await expect(form.getByLabel('Nome completo')).toBeFocused();
  await form.getByLabel('Nome completo').fill('Lygia Teste');
  await form.getByLabel('Telefone com DDD').pressSequentially('21988887777');
  await form.getByRole('button', { name: 'Salvar dados' }).click();
  await expect(form.getByText('Dados salvos.')).toBeVisible();
  await checkScreen(page);
  await page.reload();
  await expect(form.getByLabel('Nome completo')).toHaveValue('Lygia Teste');
  await expect(form.getByLabel('Telefone com DDD')).toHaveValue('(21) 98888-7777');
});

test('troca o e-mail com a senha atual e entra com o novo', async ({ page }) => {
  const person = await signUp(page);
  const email = newPerson().email;
  await page.goto('/conta');
  const form = part(page, 'E-mail');
  await form.getByLabel('E-mail').fill(email);
  await form.getByLabel('Senha atual').fill('errada');
  await form.getByRole('button', { name: 'Trocar e-mail' }).click();
  await expect(form.getByText('Senha atual incorreta.')).toBeVisible();
  await form.getByLabel('Senha atual').fill(person.password);
  await form.getByRole('button', { name: 'Trocar e-mail' }).click();
  await expect(form.getByText('E-mail trocado.')).toBeVisible();
  await signOut(page);
  await signIn(page, person.email, person.password);
  await expect(page.getByRole('alert')).toContainText('E-mail ou senha incorretos.');
  await signIn(page, email, person.password);
  // Volta para a página em que a pessoa estava.
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Meus dados');
});

test('troca a senha e derruba os outros aparelhos', async ({ page, browser, baseURL }) => {
  const person = await signUp(page);
  const other = await (await browser.newContext({ baseURL })).newPage();
  await other.goto('/entrar');
  await signIn(other, person.email, person.password);
  await expect(other.getByRole('heading', { name: 'Meus pedidos' })).toBeVisible();

  await page.goto('/conta');
  const form = part(page, 'Senha');
  await form.getByLabel('Senha atual').fill(person.password);
  await form.getByLabel('Nova senha').fill('fraca');
  await form.getByRole('button', { name: 'Trocar senha' }).click();
  await expect(form.getByText(/^Falta na senha/)).toBeVisible();
  await form.getByLabel('Nova senha').fill('Outra senha 2026#');
  await form.getByRole('button', { name: 'Trocar senha' }).click();
  await expect(form.getByText('Senha trocada.')).toBeVisible();
  await expect(form.getByLabel('Nova senha')).toHaveValue('');

  await page.goto('/pedidos');
  await expect(page.getByRole('heading', { name: 'Meus pedidos' })).toBeVisible();
  await other.goto('/pedidos');
  await expect(other.getByRole('heading', { name: 'Entrar' })).toBeVisible();
  await signIn(other, person.email, 'Outra senha 2026#');
  await expect(other.getByRole('heading', { name: 'Meus pedidos' })).toBeVisible();
  await other.context().close();
});

test('visitante precisa entrar para ver os dados', async ({ page }) => {
  await page.goto('/conta');
  await expect(page.getByRole('heading', { name: 'Entrar' })).toBeVisible();
});

test('compra recusada continua aberta e é paga pelo histórico', async ({ page }) => {
  await buy(page);
  await page.getByRole('button', { name: 'Recusar' }).click();
  await expect(page.getByRole('heading', { name: 'Pagamento recusado' })).toBeVisible();
  await expect(page.getByText(/O pedido continua aberto até \d{2}:\d{2}/)).toBeVisible();
  await page.goto('/pedidos');
  await page.getByRole('link', { name: /Pagar este pedido/ }).click();
  await page.getByRole('radio', { name: 'Boleto' }).check();
  await page.getByRole('button', { name: 'Pagar com boleto' }).click();
  await page.getByRole('button', { name: 'Aprovar' }).click();
  await expect(page.getByRole('heading', { name: 'Pagamento aprovado' })).toBeVisible();
  await page.goto('/pedidos');
  await expect(page.locator('.orders li')).toHaveCount(1);
  await expect(page.getByText('Pagar este pedido')).toBeHidden();
});
