import { expect, test } from '@playwright/test';
import { addFirstPiece, fillCheckout, newPerson, restock, setGateway } from './helpers';

/** Situações reais que costumam fazer alguém desistir da compra. */
test.beforeEach(() => {
  restock();
  setGateway('normal');
});

test('clique duplo em pagar cria um só pedido', async ({ page }) => {
  await addFirstPiece(page);
  await page.goto('/sacola');
  await fillCheckout(page);
  let created = 0;
  await page.route('**/api/v1/orders', async (route) => {
    created++;
    // Rede lenta: dá tempo para o segundo clique.
    await new Promise((done) => setTimeout(done, 500));
    await route.continue();
  });
  await page.getByRole('button', { name: /^Pagar/ }).dblclick();
  await expect(page).toHaveURL(/\/pedido\//);
  expect(created).toBe(1);
});

test('erro ao pagar mantém o que foi digitado e repete o mesmo pedido', async ({ page }) => {
  await addFirstPiece(page);
  await page.goto('/sacola');
  await fillCheckout(page);
  const keys: (string | undefined)[] = [];
  await page.route('**/api/v1/orders', async (route) => {
    keys.push(route.request().headers()['idempotency-key']);
    if (keys.length === 1) await route.fulfill({ status: 500, json: { error: { code: 'internal_error', message: 'Algo deu errado.' } } });
    else await route.continue();
  });
  await page.getByRole('button', { name: /^Pagar/ }).click();
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(page.getByLabel('Nome completo')).toHaveValue('Clarice Teste');
  await expect(page.getByLabel('Número', { exact: true })).toHaveValue('1000');
  await page.getByRole('button', { name: /^Pagar/ }).click();
  await expect(page).toHaveURL(/\/pedido\//);
  expect(keys[0]).toBeTruthy();
  expect(keys[1]).toBe(keys[0]);
});

test('a sacola continua lá depois de recarregar', async ({ page }) => {
  await addFirstPiece(page);
  await page.reload();
  await expect(page.getByRole('link', { name: /^Sacola, 1/ })).toBeVisible();
});

test('com a busca de CEP fora do ar, dá para comprar preenchendo à mão', async ({ page }) => {
  await addFirstPiece(page);
  await page.goto('/sacola');
  await page.route('**/api/v1/shipping/address/*', (route) =>
    route.fulfill({ status: 502, json: { error: { code: 'address_unavailable', message: 'Não deu para buscar o endereço agora. Preencha os campos.' } } }),
  );
  await page.getByLabel('Nome completo').fill('Clarice Teste');
  const person = newPerson();
  await page.getByLabel('E-mail').fill(person.email);
  await page.getByLabel('Senha').fill(person.password);
  await page.getByLabel('Telefone com DDD').fill('11912345678');
  await page.getByLabel('CEP').fill('01310100');
  await expect(page.getByText('Preencha os campos.')).toBeVisible();
  await page.getByLabel('Rua').fill('Avenida Paulista');
  await page.getByLabel('Número', { exact: true }).fill('1000');
  await page.getByLabel('Bairro').fill('Bela Vista');
  await page.getByLabel('Cidade').fill('São Paulo');
  await page.getByLabel('UF').selectOption('SP');
  await expect(page.getByRole('radio', { name: /Econômica/ })).toBeChecked();
  await page.getByRole('button', { name: /^Pagar/ }).click();
  await expect(page).toHaveURL(/\/pedido\//);
});

test('a página inicial não pula enquanto carrega', async ({ page, browserName }) => {
  test.skip(browserName === 'webkit', 'O WebKit não mede deslocamento de layout.');
  await page.addInitScript(() => {
    const w = window as unknown as { shift: number };
    w.shift = 0;
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries() as (PerformanceEntry & { value: number; hadRecentInput: boolean })[])
        if (!entry.hadRecentInput) w.shift += entry.value;
    }).observe({ type: 'layout-shift', buffered: true });
  });
  await page.goto('/');
  await expect(page.locator('.card h3').first()).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(500);
  // 0,1 é o limite de "bom" nas Core Web Vitals.
  expect(await page.evaluate(() => (window as unknown as { shift: number }).shift)).toBeLessThan(0.1);
});

test('o valor a pagar só aparece no botão com o frete somado', async ({ page }) => {
  await addFirstPiece(page);
  await page.goto('/sacola');
  await expect(page.getByText('Subtotal', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Pagar com Pix', exact: true })).toBeVisible();
  await fillCheckout(page);
  await expect(page.getByText('Subtotal', { exact: true })).toBeHidden();
  await expect(page.getByRole('button', { name: /^Pagar R\$\s102,80 com Pix/ })).toBeVisible();
});

test('em notebook, a abertura aparece inteira, com o botão', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'Só vale para telas largas e baixas.');
  // Área útil do Chrome em uma tela de 1366 × 768.
  await page.setViewportSize({ width: 1351, height: 600 });
  await page.goto('/');
  await page.evaluate(() => document.fonts.ready);
  const hero = (await page.locator('.hero').boundingBox())!;
  const button = (await page.getByRole('link', { name: 'Ver as peças' }).boundingBox())!;
  expect(button.y + button.height).toBeLessThan(hero.y + hero.height - 16);
  await expect(page.getByRole('link', { name: 'Ver as peças' })).toBeInViewport({ ratio: 1 });
});
