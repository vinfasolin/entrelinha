import { expect, test, type Page } from '@playwright/test';
import { buy, addFirstPiece, checkScreen, fillCheckout, restock, setGateway, signUp, sql } from './helpers';

const WIDTHS = [320, 390, 768, 1024, 1440];

/** Confere a tela em todas as larguras e guarda uma imagem de cada para revisão visual. */
async function review(page: Page, name: string) {
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: width < 768 ? 844 : 900 });
    await checkScreen(page);
    // O cabeçalho acompanha a rolagem e apareceria no meio da imagem.
    await page.evaluate(() => scrollTo({ top: 0, behavior: 'instant' }));
    const path = `test-results/telas/${name}-${width}.png`;
    await page.screenshot({ path, fullPage: true });
    await test.info().attach(`${name} em ${width} px`, { path, contentType: 'image/png' });
  }
}

test.beforeEach(({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'Este arquivo já percorre todas as larguras.');
  test.slow();
  restock();
  setGateway('normal');
  page.on('console', (message) => expect.soft(message.text()).not.toContain('Content Security Policy'));
});

test('início', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.card h3').first()).toBeVisible();
  await review(page, 'inicio');
});
test('peça', async ({ page }) => {
  await addFirstPiece(page);
  await page.keyboard.press('Escape');
  await page.getByRole('main').getByLabel('CEP').fill('01310100');
  await expect(page.getByRole('radio', { name: /Econômica/ })).toBeChecked();
  await review(page, 'peca');
});
test('sacola em janela', async ({ page }) => {
  await addFirstPiece(page);
  await page.getByRole('dialog').getByLabel('CEP').fill('01310100');
  await expect(page.getByRole('dialog').getByRole('radio', { name: /Econômica/ })).toBeChecked();
  await review(page, 'janela');
});
test('sacola com erros', async ({ page }) => {
  await addFirstPiece(page);
  await page.goto('/sacola');
  await page.getByRole('button', { name: /^Pagar/ }).click();
  await review(page, 'sacola');
});
test('sacola preenchida', async ({ page }) => {
  await addFirstPiece(page);
  await page.goto('/sacola');
  await fillCheckout(page);
  await review(page, 'frete');
});
test('sacola vazia e página inexistente', async ({ page }) => {
  await page.goto('/sacola');
  await review(page, 'vazia');
  await page.goto('/nao-existe');
  await review(page, 'inexistente');
});
test('pedido pendente e pago', async ({ page }) => {
  await buy(page);
  await expect(page.getByLabel('Pix copia e cola')).toBeVisible();
  await review(page, 'pix');
  await page.getByRole('button', { name: 'Aprovar' }).click();
  await expect(page.getByRole('heading', { name: 'Pagamento aprovado' })).toBeVisible();
  await review(page, 'pago');
});
test('conta e histórico', async ({ page }) => {
  await page.goto('/entrar');
  await review(page, 'entrar');
  await page.getByRole('button', { name: 'Criar uma conta' }).click();
  await page.getByLabel('Senha').fill('Senha curta');
  await review(page, 'cadastro');
  await signUp(page);
  await buy(page);
  await page.goto('/pedidos');
  await expect(page.locator('.orders li')).toHaveCount(1);
  await review(page, 'historico');
});
test('endereços', async ({ page }) => {
  await signUp(page);
  await buy(page);
  await page.goto('/enderecos');
  await expect(page.getByRole('heading', { name: /Principal/ })).toBeVisible();
  await review(page, 'enderecos');
  await page.getByRole('button', { name: 'Novo endereço' }).click();
  await page.getByRole('radio', { name: 'Outro' }).check();
  await page.getByRole('button', { name: 'Salvar endereço' }).click();
  await review(page, 'endereco-novo');
  await addFirstPiece(page);
  await page.goto('/sacola');
  await expect(page.getByRole('radio', { name: /Principal/ })).toBeChecked();
  await review(page, 'sacola-endereco');
  await page.getByRole('radio', { name: 'Outro endereço' }).check();
  await review(page, 'sacola-outro');
});
test('meus dados', async ({ page }) => {
  await signUp(page);
  await page.goto('/conta');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Meus dados');
  await page.getByRole('button', { name: 'Trocar senha' }).click();
  await expect(page.getByText('Informe sua senha atual.')).toBeVisible();
  await review(page, 'meus-dados');
});
test('entrar pela sacola', async ({ page }) => {
  await addFirstPiece(page);
  await page.goto('/sacola');
  await page.getByRole('main').getByRole('button', { name: 'Entrar', exact: true }).click();
  await review(page, 'sacola-entrar');
});
test('envio', async ({ page }) => {
  const { email } = await signUp(page);
  sql(`UPDATE users SET role = 'admin' WHERE email = '${email}'`);
  await buy(page);
  await page.getByRole('button', { name: 'Aprovar' }).click();
  await expect(page.getByRole('heading', { name: 'Envio' })).toBeVisible();
  await review(page, 'envio');
});
