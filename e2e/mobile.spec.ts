import { expect, test, type Page } from '@playwright/test';
import { checkScreen, fillCheckout, restock, setGateway } from './helpers';

test.beforeEach(({ page, isMobile }) => {
  test.skip(!isMobile, 'Só para os celulares.');
  test.slow();
  restock();
  setGateway('normal');
  page.on('pageerror', (error) => { throw error; });
});

/** Confere a tela e guarda a imagem do que a pessoa vê, sem esticar a página. */
async function look(page: Page, name: string) {
  await checkScreen(page);
  const path = `test-results/celular/${test.info().project.name}-${name}.png`;
  await page.screenshot({ path });
  await test.info().attach(name, { path, contentType: 'image/png' });
}

test('compra completa por toque, do menu ao Pix aprovado', async ({ page }) => {
  await page.goto('/');
  await look(page, '01-inicio');
  await page.getByRole('button', { name: 'Abrir menu' }).tap();
  await look(page, '02-menu');
  await page.getByRole('dialog', { name: 'Menu' }).getByRole('link', { name: 'Vestuário' }).tap();
  await expect(page.locator('.card')).toHaveCount(3);
  await look(page, '03-vestuario');
  await page.locator('.card').last().tap();
  await expect(page.getByRole('heading', { level: 1, name: 'Camisa Margem' })).toBeVisible();
  await look(page, '04-peca');
  await page.locator('.frame').tap();
  const zoom = page.getByRole('dialog', { name: /^Foto ampliada/ });
  await expect(zoom.getByRole('img')).toBeVisible();
  await look(page, '05-foto-ampliada');
  await zoom.getByRole('button', { name: 'Fechar foto ampliada' }).tap();
  await expect(zoom).toBeHidden();
  await expect(page.locator('.lens')).toBeHidden();
  await page.getByRole('radio', { name: 'M', exact: true }).tap();
  await page.getByRole('button', { name: 'Adicionar à sacola' }).tap();
  const bag = page.getByRole('dialog', { name: 'Sua sacola' });
  await expect(bag).toBeVisible();
  await look(page, '06-sacola');
  await bag.getByRole('link', { name: 'Finalizar compra' }).tap();
  await fillCheckout(page);
  await look(page, '07-pagamento');
  await page.getByRole('button', { name: /^Pagar/ }).tap();
  await expect(page.getByLabel('Pix copia e cola')).toBeVisible();
  await look(page, '08-pix');
  await page.getByRole('button', { name: 'Aprovar' }).tap();
  await expect(page.getByRole('heading', { name: 'Pagamento aprovado' })).toBeVisible();
  // A notícia precisa estar à vista, sem rolar.
  await expect(page.getByRole('heading', { name: 'Pagamento aprovado' })).toBeInViewport({ ratio: 1 });
  await look(page, '09-aprovado');
});

test('deslizar o dedo passa a foto', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Só o Chromium simula o gesto de deslizar.');
  await page.goto('/produto/moletom-capitulo-um');
  const box = (await page.locator('.slides').boundingBox())!;
  const client = await page.context().newCDPSession(page);
  const y = box.y + box.height / 2;
  const finger = (type: 'touchStart' | 'touchMove' | 'touchEnd', x?: number) =>
    client.send('Input.dispatchTouchEvent', { type, touchPoints: x === undefined ? [] : [{ x, y }] });
  // Começa na borda, onde fica a seta no computador.
  await finger('touchStart', box.x + box.width * 0.93);
  for (let step = 1; step <= 10; step++) {
    await finger('touchMove', box.x + box.width * (0.93 - step * 0.07));
    await page.waitForTimeout(16);
  }
  await finger('touchEnd');
  await expect(page.getByRole('button', { name: 'Ver foto 2' })).toHaveAttribute('aria-current', 'true');
  // Deslizar não pode ser confundido com o toque que amplia.
  await expect(page.getByRole('dialog', { name: /^Foto ampliada/ })).toBeHidden();
});

test('tocar na miniatura passa a foto', async ({ page }) => {
  await page.goto('/produto/camisa-margem');
  await expect(page.getByRole('button', { name: 'Próxima foto' })).toBeHidden();
  await page.getByRole('button', { name: 'Ver foto 3' }).tap();
  await expect(page.getByRole('button', { name: 'Ver foto 3' })).toHaveAttribute('aria-current', 'true');
  await expect.poll(() => page.locator('.slides').evaluate((list) => Math.round(list.scrollLeft / list.clientWidth))).toBe(2);
});

test('com o celular deitado, nada fica cortado', async ({ page }) => {
  const { width, height } = page.viewportSize()!;
  await page.setViewportSize({ width: height, height: width });
  await page.goto('/');
  await look(page, 'deitado-inicio');
  await page.getByRole('button', { name: 'Abrir menu' }).tap();
  await look(page, 'deitado-menu');
  await page.keyboard.press('Escape');
  await page.goto('/produto/camisa-margem');
  await look(page, 'deitado-peca');
  await page.getByRole('radio', { name: 'M', exact: true }).tap();
  await page.getByRole('button', { name: 'Adicionar à sacola' }).tap();
  await expect(page.getByRole('dialog', { name: 'Sua sacola' })).toBeVisible();
  await look(page, 'deitado-sacola');
});
