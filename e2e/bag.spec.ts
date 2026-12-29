import { expect, test } from '@playwright/test';
import { addFirstPiece, restock, setGateway } from './helpers';

test.beforeEach(() => {
  restock();
  setGateway('normal');
});

test('o CEP informado na peça segue para a sacola e o pagamento', async ({ page }) => {
  await page.goto('/produto/camiseta-nota-de-rodape');
  await page.getByLabel('CEP').pressSequentially('01310100');
  await expect(page.getByLabel('CEP')).toHaveValue('01310-100');
  await expect(page.getByRole('radio', { name: /Econômica.*R\$\s12,90/ })).toBeChecked();
  await page.getByRole('radio', { name: /Expressa/ }).check();
  await page.getByRole('radio', { name: 'M', exact: true }).check();
  await page.getByRole('button', { name: 'Adicionar à sacola' }).click();

  const bag = page.getByRole('dialog', { name: 'Sua sacola' });
  await expect(bag.getByLabel('CEP')).toHaveValue('01310-100');
  await expect(bag.getByRole('radio', { name: /Expressa/ })).toBeChecked();
  await expect(bag.getByText(/^R\$\s109,80$/)).toBeVisible();
  // Trocar na janela não pode mexer no grupo de opções da página atrás dela.
  await bag.getByRole('radio', { name: /Econômica/ }).check();
  await expect(bag.getByText(/^R\$\s102,80$/)).toBeVisible();

  await bag.getByRole('link', { name: 'Finalizar compra' }).click();
  await expect(page).toHaveURL('/sacola');
  await expect(bag).toBeHidden();
  await expect(page.getByLabel('CEP')).toHaveValue('01310-100');
  await expect(page.getByRole('button', { name: /^Pagar R\$\s102,80 com Pix/ })).toBeVisible();
});

test('CEP que não existe é explicado na página da peça', async ({ page }) => {
  await page.goto('/produto/camiseta-nota-de-rodape');
  await page.getByLabel('CEP').fill('00000000');
  await expect(page.getByRole('alert')).toHaveText('Este CEP não existe.');
  await page.getByLabel('CEP').fill('01310100');
  await expect(page.getByRole('alert')).toBeHidden();
  await expect(page.getByRole('radio', { name: /Econômica/ })).toBeChecked();
});

test('a janela abre pelo topo, sem sair da página, e fecha de três jeitos', async ({ page, browserName }) => {
  await page.goto('/?categoria=acessorios');
  const link = page.getByRole('link', { name: 'Sacola, 0 itens' });
  const bag = page.getByRole('dialog', { name: 'Sua sacola está vazia' });
  const closers = [
    () => page.keyboard.press('Escape'),
    () => bag.getByRole('button', { name: 'Fechar sacola' }).click(),
    () => page.mouse.click(3, 3),
  ];
  for (const close of closers) {
    await link.click();
    await expect(bag).toBeVisible();
    await expect(page).toHaveURL('/?categoria=acessorios');
    await close();
    await expect(bag).toBeHidden();
    // O Safari não dá foco a links clicados, então não há foco para devolver.
    if (browserName !== 'webkit') await expect(link).toBeFocused();
  }
});

test('altera a quantidade e esvazia a sacola pela janela', async ({ page }) => {
  await addFirstPiece(page);
  const bag = page.getByRole('dialog');
  await bag.getByRole('button', { name: /^Aumentar/ }).click();
  await expect(bag.getByLabel(/^Quantidade de/)).toHaveText('2');
  await bag.getByRole('button', { name: /^Diminuir/ }).click();
  await bag.getByRole('button', { name: /^Remover/ }).click();
  await expect(bag.getByRole('heading', { name: 'Sua sacola está vazia' })).toBeVisible();
  await expect(bag.getByRole('link', { name: 'Finalizar compra' })).toBeHidden();
  await bag.getByRole('button', { name: 'Continuar comprando' }).click();
  await expect(bag).toBeHidden();
});

test('na página da sacola, o topo não abre a janela', async ({ page }) => {
  await addFirstPiece(page);
  await page.goto('/sacola');
  await page.getByRole('link', { name: /^Sacola, 1/ }).click();
  await expect(page.getByRole('heading', { name: 'Sacola', exact: true })).toBeVisible();
  await expect(page.getByRole('dialog')).toBeHidden();
});

test('a lixeira remove o item inteiro, na janela e na página', async ({ page }) => {
  await addFirstPiece(page);
  const bag = page.getByRole('dialog');
  await bag.getByRole('button', { name: /^Aumentar/ }).click();
  await page.goto('/produto/bone-parenteses');
  await page.getByRole('button', { name: 'Adicionar à sacola' }).click();
  await expect(bag.getByRole('listitem')).toHaveCount(2);
  // Duas camisetas saem de uma vez, e o foco segue para o próximo item.
  await bag.getByRole('button', { name: 'Remover Camiseta Nota de Rodapé, tamanho M' }).click();
  await expect(bag.getByRole('listitem')).toHaveCount(1);
  await expect(bag.getByRole('button', { name: /^Remover Boné/ })).toBeFocused();
  await expect(bag.getByRole('button', { name: /^Diminuir/ })).toBeDisabled();

  await bag.getByRole('link', { name: 'Finalizar compra' }).click();
  await page.getByRole('button', { name: /^Remover Boné/ }).click();
  await expect(page.getByRole('heading', { name: 'Sua sacola está vazia' })).toBeVisible();
});
