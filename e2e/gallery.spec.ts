import { expect, test, type Page } from '@playwright/test';
import { checkScreen } from './helpers';

const open = async (page: Page) => {
  await page.goto('/produto/camisa-margem');
  await expect(page.getByRole('heading', { name: 'Camisa Margem' })).toBeVisible();
  return page.getByRole('region', { name: 'Fotos: Camisa Margem' });
};
/** Foto que ocupa o centro do carrossel. */
const shown = (page: Page) => page.locator('.slides').evaluate((list) => Math.round(list.scrollLeft / list.clientWidth) + 1);

test('toda peça tem ao menos três fotos, e todas carregam', async ({ request }) => {
  const { data } = await (await request.get('/api/v1/products')).json();
  for (const product of data) {
    expect(product.photos.length, product.slug).toBeGreaterThanOrEqual(3);
    for (const photo of product.photos) {
      expect(photo.alt).toBeTruthy();
      for (const url of [photo.url, photo.thumbUrl]) expect((await request.get(url)).headers()['content-type'], url).toBe('image/webp');
    }
  }
});

test('troca de foto por setas, miniaturas e teclado', async ({ page, isMobile }) => {
  test.skip(isMobile, 'No celular não há setas: a troca é pelo dedo ou pelas miniaturas.');
  const gallery = await open(page);
  await expect(gallery.getByRole('status')).toHaveText(/1.*4/);
  await gallery.getByRole('button', { name: 'Próxima foto' }).click();
  await expect.poll(() => shown(page)).toBe(2);
  await gallery.getByRole('button', { name: 'Ver foto 4' }).click();
  await expect(gallery.getByRole('button', { name: 'Ver foto 4' })).toHaveAttribute('aria-current', 'true');
  await expect.poll(() => shown(page)).toBe(4);
  // Depois da última, volta à primeira.
  await gallery.getByRole('button', { name: 'Próxima foto' }).click();
  await expect.poll(() => shown(page)).toBe(1);
  await gallery.getByRole('list', { name: /setas do teclado/ }).focus();
  await page.keyboard.press('ArrowRight');
  await expect.poll(() => shown(page)).toBe(2);
});

test('a lupa segue o mouse e some ao sair', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'No celular, a ampliação é pelo toque.');
  await open(page);
  const lens = page.locator('.lens');
  await expect(lens).toBeHidden();
  const box = (await page.locator('.frame').boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await expect(lens).toBeVisible();
  // O ponto sob o mouse fica no centro da lupa.
  const glass = (await lens.boundingBox())!;
  expect(Math.abs(glass.x + glass.width / 2 - (box.x + box.width / 2))).toBeLessThan(2);
  await expect(lens).toHaveCSS('background-image', /camisa-margem-1\.webp/);
  await page.mouse.move(2, 2);
  await expect(lens).toBeHidden();
});

test('amplia a foto escolhida e devolve o foco ao fechar', async ({ page }) => {
  const gallery = await open(page);
  await gallery.getByRole('button', { name: 'Ver foto 2' }).click();
  await expect(gallery.getByRole('button', { name: 'Ver foto 2' })).toHaveAttribute('aria-current', 'true');
  const magnify = gallery.getByRole('button', { name: 'Ampliar foto' });
  await magnify.click();
  const zoom = page.getByRole('dialog', { name: 'Foto ampliada: Camisa Margem' });
  await expect(zoom.getByRole('img')).toHaveAttribute('src', /camisa-margem-2\.webp/);
  expect(await zoom.locator('.pan').evaluate((area) => area.scrollHeight > area.clientHeight)).toBe(true);
  await checkScreen(page);
  await page.keyboard.press('Escape');
  await expect(zoom).toBeHidden();
  await expect(magnify).toBeFocused();
});

test('as outras peças passam em carrossel', async ({ page }) => {
  await open(page);
  const others = page.getByRole('region', { name: 'Outras peças' });
  await expect(others.locator('.card')).toHaveCount(5);
  const previous = others.getByRole('button', { name: 'Peças anteriores' });
  const next = others.getByRole('button', { name: 'Próximas peças' });
  await expect(previous).toBeDisabled();
  await next.click();
  await expect(previous).toBeEnabled();
  await others.locator('.card').last().scrollIntoViewIfNeeded();
  await others.locator('.card').last().getByRole('link').click();
  await expect(page.getByRole('heading', { level: 1 })).not.toHaveText('Camisa Margem');
});
