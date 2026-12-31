import { expect, test, type Page } from '@playwright/test';
import { addFirstPiece, buy, checkScreen, newPerson, openAccount, restock, signOut, signUp, sql } from './helpers';

test.beforeEach(restock);

const alert = (page: Page) => page.getByRole('alert');

async function signIn(page: Page, email: string, password: string) {
  // A sacola também tem um campo de e-mail: espera a tela de login aparecer.
  await expect(page.getByRole('heading', { name: 'Entrar' })).toBeVisible();
  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel('Senha').fill(password);
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
}

test('cadastro vazio aponta cada campo e leva ao primeiro', async ({ page }) => {
  await page.goto('/entrar');
  await page.getByRole('button', { name: 'Criar uma conta' }).click();
  await page.getByRole('button', { name: 'Criar conta' }).click();
  await expect(page.getByText('Informe seu nome completo.')).toBeVisible();
  await expect(page.getByLabel('Nome completo')).toBeFocused();
  for (const label of ['Nome completo', 'E-mail', 'Senha']) {
    await expect(page.getByLabel(label)).toHaveAttribute('aria-invalid', 'true');
  }
  await checkScreen(page);
});

test('senha fraca é recusada, os requisitos são marcados ao digitar, e corrigir basta para concluir', async ({ page }) => {
  const person = newPerson();
  await page.goto('/entrar');
  await page.getByRole('button', { name: 'Criar uma conta' }).click();
  await page.getByLabel('Nome completo').fill(person.name);
  await page.getByLabel('E-mail').fill(person.email);
  await page.getByLabel('Senha').fill('curta');
  await page.getByRole('button', { name: 'Criar conta' }).click();
  await expect(page.getByLabel('Senha')).toBeFocused();
  await expect(page.getByLabel('Senha')).toHaveAttribute('aria-invalid', 'true');
  await expect(page.getByLabel('E-mail')).toHaveValue(person.email);
  await expect(page.getByText('Falta na senha: 10 caracteres, letra maiúscula, número, caractere especial.')).toBeVisible();
  const met = page.locator('.rules .met');
  await expect(met).toHaveText(['✓ Uma letra minúscula (cumprido)']);
  await page.getByLabel('Senha').fill('Curta1!');
  await expect(met).toHaveCount(4);
  await page.getByLabel('Senha').fill(person.password);
  await expect(met).toHaveCount(5);
  await page.getByRole('button', { name: 'Mostrar senha' }).click();
  await expect(page.getByLabel('Senha')).toHaveAttribute('type', 'text');
  await expect(page.getByRole('button', { name: 'Ocultar senha' })).toBeVisible();
  await page.getByLabel('Senha').press('Enter');
  await expect(page.getByRole('heading', { name: 'Meus pedidos' })).toBeVisible();
  await expect(page.getByText(person.name)).toBeVisible();
});

test('e-mail já cadastrado é avisado, e dá para entrar sem digitar de novo', async ({ page }) => {
  const person = await signUp(page);
  await signOut(page);
  await page.getByRole('button', { name: 'Criar uma conta' }).click();
  await page.getByLabel('Nome completo').fill(person.name);
  await page.getByLabel('E-mail').fill(person.email.toUpperCase());
  await page.getByLabel('Senha').fill(person.password);
  await page.getByRole('button', { name: 'Criar conta' }).click();
  await expect(alert(page)).toHaveText('Já existe uma conta com este e-mail.');
  await page.getByRole('button', { name: 'Já tenho conta' }).click();
  await expect(alert(page)).toBeHidden();
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Meus pedidos' })).toBeVisible();
});

test('login sem senha pede a senha; e-mail desconhecido não é revelado', async ({ page }) => {
  await page.goto('/entrar');
  await signIn(page, 'ninguem@example.com', '');
  await expect(page.getByText('Informe sua senha.')).toBeVisible();
  await expect(page.getByLabel('Senha')).toBeFocused();
  await signIn(page, 'ninguem@example.com', 'uma senha qualquer');
  await expect(alert(page)).toHaveText('E-mail ou senha incorretos.');
});

test('clique duplo em criar conta cadastra uma vez só', async ({ page }) => {
  const person = newPerson();
  let sent = 0;
  await page.route('**/api/v1/auth/register', async (route) => {
    sent++;
    await new Promise((done) => setTimeout(done, 500));
    await route.continue();
  });
  await page.goto('/entrar');
  await page.getByRole('button', { name: 'Criar uma conta' }).click();
  await page.getByLabel('Nome completo').fill(person.name);
  await page.getByLabel('E-mail').fill(person.email);
  await page.getByLabel('Senha').fill(person.password);
  await page.getByRole('button', { name: 'Criar conta' }).dblclick();
  await expect(page.getByRole('heading', { name: 'Meus pedidos' })).toBeVisible();
  expect(sent).toBe(1);
});

test('entrar no meio da compra não tira ninguém da sacola', async ({ page }) => {
  const person = await signUp(page);
  await signOut(page);
  await expect(page.getByRole('heading', { name: 'Entrar' })).toBeVisible();
  await addFirstPiece(page);
  await page.getByRole('link', { name: 'Finalizar compra' }).click();
  await page.getByRole('main').getByRole('button', { name: 'Entrar', exact: true }).click();
  await page.getByLabel('E-mail').fill(person.email);
  await page.getByLabel('Senha').fill(person.password);
  await page.getByRole('button', { name: 'Entrar e continuar' }).click();
  await expect(page.getByRole('group', { name: 'Seus dados' })).toBeVisible();
  await expect(page).toHaveURL('/sacola');
  await expect(page.getByRole('link', { name: /^Sacola, 1/ })).toBeVisible();
  await expect(page.getByLabel('Nome completo')).toHaveValue(person.name);
  await expect(page.getByLabel('E-mail')).toHaveValue(person.email);
});

test('a sessão continua ao recarregar e não fica ao alcance de scripts', async ({ page, context }) => {
  await signUp(page);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Meus pedidos' })).toBeVisible();
  expect((await context.cookies(new URL('/api/v1', page.url()).href)).map((c) => c.httpOnly)).toEqual([true]);
  const readable = await page.evaluate(() => document.cookie + JSON.stringify({ ...localStorage, ...sessionStorage }));
  expect(readable).not.toContain('session');
  await page.goto('/entrar');
  await expect(page).toHaveURL('/pedidos');
});

test('sessão vencida leva ao login e, depois, de volta aos pedidos', async ({ page }) => {
  const person = await signUp(page);
  sql(`DELETE FROM sessions WHERE user_id = (SELECT id FROM users WHERE email = '${person.email}')`);
  // Sem recarregar: a tela ainda acha que a pessoa está conectada.
  await page.getByLabel('Situação').selectOption('Pago');
  await expect(page.getByRole('heading', { name: 'Entrar' })).toBeVisible();
  await signIn(page, person.email, person.password);
  await expect(page.getByRole('heading', { name: 'Meus pedidos' })).toBeVisible();
});

test('depois de sair, o botão voltar não mostra os pedidos', async ({ page }) => {
  await page.goto('/');
  await signUp(page);
  await signOut(page);
  await expect(page.getByRole('heading', { name: 'Entrar' })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'Meus pedidos' })).toBeHidden();
  await page.goto('/pedidos');
  await expect(page.getByRole('heading', { name: 'Entrar' })).toBeVisible();
});

test('link de login malicioso não leva a outro site', async ({ page }) => {
  const person = await signUp(page);
  await signOut(page);
  await expect(page.getByRole('heading', { name: 'Entrar' })).toBeVisible();
  await page.goto('/entrar?voltar=//example.org/roubo');
  await signIn(page, person.email, person.password);
  await expect(page).toHaveURL(/^http:\/\/localhost[^/]*\/pedidos$/);
});

test('excesso de tentativas e loja fora do ar têm mensagem clara', async ({ page }) => {
  await page.goto('/entrar');
  // O limite real é testado na API; aqui importa o que a pessoa lê.
  await page.route('**/api/v1/auth/login', (route) =>
    route.fulfill({ status: 429, json: { error: { code: 'rate_limited', message: 'Muitas tentativas. Aguarde um minuto.' } } }),
  );
  await signIn(page, 'clarice@example.com', 'uma senha longa');
  await expect(alert(page)).toHaveText('Muitas tentativas. Aguarde um minuto.');
  await page.unroute('**/api/v1/auth/login');
  await page.route('**/api/v1/auth/login', (route) => route.abort());
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(alert(page)).toContainText('Verifique sua conexão');
  await expect(page.getByLabel('E-mail')).toHaveValue('clarice@example.com');
});

test('sair leva ao login a partir de qualquer página', async ({ page }) => {
  const person = await signUp(page);
  await addFirstPiece(page);
  for (const path of ['/', '/produto/camisa-margem', '/sacola', '/pedidos', '/enderecos', '/conta']) {
    await page.goto(path);
    await signOut(page);
    await expect(page.getByRole('heading', { name: 'Entrar' })).toBeVisible();
    await expect(page).toHaveURL('/entrar');
    await expect(page.getByRole('dialog')).toBeHidden();
    // A sacola é do aparelho, não da conta.
    await expect(page.getByRole('link', { name: /^Sacola, 1/ })).toBeVisible();
    await page.request.post('/api/v1/auth/login', { data: { email: person.email, password: person.password } });
  }
});

test('sair na página de um pedido também tira o pedido da tela', async ({ page }) => {
  await buy(page);
  await signOut(page);
  await expect(page).toHaveURL('/entrar');
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'Pedido não encontrado' })).toBeVisible();
});

test('sair em uma aba tira o pedido da outra', async ({ page }) => {
  await buy(page);
  await expect(page.getByLabel('Pix copia e cola')).toBeVisible();
  await page.request.post('/api/v1/auth/logout');
  await expect(page.getByRole('heading', { name: 'Pedido não encontrado' })).toBeVisible({ timeout: 10_000 });
  await expect(page.getByLabel('Pix copia e cola')).toBeHidden();
});
