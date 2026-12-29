import { expect, test, type Page } from '@playwright/test';
import { checkScreen, openAccount, signUp } from './helpers';

const isWide = (page: Page) => page.viewportSize()!.width >= 960;

test('o menu leva à categoria, já nas peças', async ({ page }) => {
  await page.goto('/produto/camisa-margem');
  if (!isWide(page)) await page.getByRole('button', { name: 'Abrir menu' }).click();
  await page.getByRole('banner').getByRole('link', { name: 'Acessórios' }).click();
  await expect(page).toHaveURL(/categoria=acessorios/);
  await expect(page.locator('.card')).toHaveCount(3);
  await expect(page.getByRole('dialog', { name: 'Menu' })).toBeHidden();
  await expect(page.getByRole('heading', { name: 'Peças', exact: true })).toBeInViewport();
});

test('a lupa do menu abre a busca com o cursor no campo', async ({ page }) => {
  await page.goto('/produto/camisa-margem');
  await page.getByRole('banner').getByRole('link', { name: 'Buscar' }).click();
  await expect(page.getByLabel('Buscar peças')).toBeFocused();
  await expect(page.getByLabel('Buscar peças')).toBeInViewport();
});

test('o menu da conta fecha com Esc e com clique fora', async ({ page }) => {
  await signUp(page);
  test.skip(!isWide(page), 'No celular, a conta fica no menu lateral.');
  const account = page.getByRole('button', { name: /^Minha conta/ });
  const orders = page.getByRole('banner').getByRole('link', { name: 'Pedidos' });
  await account.click();
  await expect(orders).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(orders).toBeHidden();
  await expect(account).toBeFocused();
  await account.click();
  await page.mouse.click(300, 600);
  await expect(orders).toBeHidden();
});

test('o menu cabe em todas as larguras, com e sem conta', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'Este teste já percorre todas as larguras.');
  test.slow();
  const review = async (name: string) => {
    for (const width of [320, 390, 768, 960, 1024, 1351]) {
      await page.setViewportSize({ width, height: 640 });
      if (name === 'conta') await openAccount(page);
      else if (width < 960) await page.getByRole('button', { name: 'Abrir menu' }).click();
      await checkScreen(page);
      await page.screenshot({ path: `test-results/telas/menu-${name}-${width}.png` });
      await page.keyboard.press('Escape');
    }
  };
  await page.goto('/?categoria=vestuario');
  await expect(page.locator('.card').first()).toBeVisible();
  await review('visitante');
  await signUp(page);
  await review('conta');
});
