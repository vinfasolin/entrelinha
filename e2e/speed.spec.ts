import { expect, test, type Page } from '@playwright/test';

/** Soma o que a rede trouxe até a página se acalmar. */
async function weigh(page: Page, path: string) {
  const files: { url: string; type: string; bytes: number; encoding?: string }[] = [];
  page.on('requestfinished', async (request) => {
    const response = await request.response();
    const { responseBodySize } = await request.sizes();
    files.push({ url: new URL(request.url()).pathname, type: request.resourceType(), bytes: responseBodySize, encoding: response?.headers()['content-encoding'] });
  });
  await page.goto(path);
  await page.waitForLoadState('networkidle');
  return files;
}

test('a primeira visita é leve: fotos em AVIF e código comprimido', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Os outros navegadores não informam o tamanho recebido.');
  for (const [path, limit] of [['/', 400], ['/produto/camisa-margem', 550]] as const) {
    const files = await weigh(page, path);
    const total = files.reduce((sum, f) => sum + f.bytes, 0) / 1024;
    expect(total, `${path} em KB`).toBeLessThan(limit);
    const photos = files.filter((f) => f.url.startsWith('/fotos/'));
    expect(photos.length).toBeGreaterThan(0);
    expect(photos.filter((f) => !f.url.endsWith('.avif')).map((f) => f.url)).toEqual([]);
    for (const file of files.filter((f) => /\.(js|css)$/.test(f.url))) expect(file.encoding, file.url).toMatch(/^(br|gzip)$/);
    page.removeAllListeners('requestfinished');
  }
});

test('a vitrine já vem pronta no HTML, antes do JavaScript', async ({ browser, baseURL }) => {
  const context = await browser.newContext({ javaScriptEnabled: false, baseURL });
  const page = await context.newPage();
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Roupa para quem lê até a nota de rodapé');
  await expect(page.locator('.hero img')).toBeVisible();
  await context.close();
});

test('a foto da peça vem no HTML e continua lá quando a página assume', async ({ page, browser, baseURL }) => {
  const context = await browser.newContext({ javaScriptEnabled: false, baseURL });
  const plain = await context.newPage();
  await plain.goto('/produto/camisa-margem');
  await expect(plain.locator('.gallery img')).toBeVisible();
  const before = await plain.locator('.gallery img').boundingBox();
  await context.close();
  await page.goto('/produto/camisa-margem');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Camisa Margem');
  const after = await page.locator('.slides img').first().boundingBox();
  expect(Math.abs(after!.width - before!.width)).toBeLessThan(20);
  expect(Math.abs(after!.y - before!.y)).toBeLessThan(2);
});

test('trocar de página enquanto as outras telas são adiantadas não volta para a anterior', async ({ page }) => {
  // Segura o arquivo das outras telas, para a troca acontecer no meio do carregamento.
  await page.route('**/assets/pages-*.js', async (route) => {
    await new Promise((done) => setTimeout(done, 1500));
    await route.continue().catch(() => {});
  });
  for (let i = 0; i < 3; i++) {
    await page.goto('/produto/camisa-margem');
    await page.waitForRequest('**/assets/pages-*.js');
    await page.goto('/sacola');
    await page.waitForTimeout(500);
    expect(new URL(page.url()).pathname).toBe('/sacola');
  }
});

test('se o arquivo adiantado falhar, a página aberta não recarrega', async ({ page }) => {
  await page.route('**/assets/pages-*.js', (route) => route.abort());
  let loads = 0;
  page.on('load', () => { loads += 1; });
  await page.goto('/');
  await page.waitForTimeout(2500);
  expect(loads).toBe(1);
});

test('endereço de peça que não existe abre a loja com o aviso', async ({ page }) => {
  await page.goto('/produto/nao-existe');
  await expect(page.getByRole('heading', { name: 'Peça não encontrada' })).toBeVisible();
});

test('toda foto do catálogo existe em cada tamanho e formato', async ({ request }) => {
  const products: { photos: { url: string }[] }[] = (await (await request.get('/api/v1/products')).json()).data;
  const photos = products.flatMap((p) => p.photos.map((photo) => photo.url.replace('.webp', '')));
  expect(products).toHaveLength(6);
  expect(photos.length).toBeGreaterThanOrEqual(18);
  for (const photo of photos)
    for (const [end, type] of [['.webp', 'image/webp'], ['-720.webp', 'image/webp'], ...[360, 720, 1080, 1600].map((w) => [`-${w}.avif`, 'image/avif'])])
      expect((await request.get(`${photo}${end}`)).headers()['content-type'], photo + end).toBe(type);
});
