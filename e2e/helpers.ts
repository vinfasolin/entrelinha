import { execFileSync } from 'node:child_process';
import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';

const compose = (...args: string[]) => execFileSync('docker', ['compose', 'exec', '-T', ...args], { encoding: 'utf8' }).trim();

export const sql = (query: string) => compose('db', 'psql', '-U', 'entrelinha', '-qAtc', query);

/** Fala com o sandbox por dentro do contêiner, já que ele não publica porta. */
function sandbox(method: string, path: string, body: unknown): string {
  const script = `fetch('http://127.0.0.1:4010${path}',{method:'${method}',headers:{'Content-Type':'application/json'},body:process.argv[1]}).then(async r=>{console.log(await r.text());process.exit(r.ok?0:1)})`;
  return compose('sandbox', 'node', '-e', script, JSON.stringify(body));
}
export const setGateway = (scenario: 'normal' | 'unavailable' | 'slow') => sandbox('PUT', '/_sandbox/scenario', { scenario });
export const sendWebhook = (body: unknown) => sandbox('POST', '/_sandbox/webhooks', body);

export const restock = () => sql(`UPDATE product_variants SET stock = 20 WHERE size <> 'GG'`);

export const newPerson = () => ({ name: 'Clarice Teste', email: `teste.${Date.now()}.${Math.random().toString(36).slice(2, 8)}@example.com`, password: 'Uma senha l0nga!' });

export async function addFirstPiece(page: Page) {
  await page.goto('/');
  await page.getByRole('region', { name: 'Peças', exact: true }).getByRole('listitem').first().getByRole('link').click();
  await page.getByRole('group', { name: 'Tamanho' }).getByRole('radio', { name: 'M', exact: true }).check();
  await page.getByRole('button', { name: 'Adicionar à sacola' }).click();
  await expect(page.getByRole('dialog', { name: 'Sua sacola' })).toBeVisible();
}

/** Preenche como visitante, que cria a conta ali mesmo, ou como quem já entrou. */
export async function fillCheckout(page: Page, email = newPerson().email) {
  const visitor = page.getByRole('group', { name: 'Crie sua conta' });
  await expect(visitor.or(page.getByRole('group', { name: 'Seus dados' }))).toBeVisible();
  if (await visitor.isVisible()) await page.getByLabel('Senha').fill(newPerson().password);
  await page.getByLabel('Nome completo').fill('Clarice Teste');
  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel('Telefone com DDD').pressSequentially('11912345678');
  await expect(page.getByLabel('Telefone com DDD')).toHaveValue('(11) 91234-5678');
  // O serviço de CEP é externo: aqui a resposta é fixa, para o teste não depender dele.
  await page.route('**/api/v1/shipping/address/*', (route) =>
    route.fulfill({ json: { data: { zip: '01310100', street: 'Avenida Paulista', district: 'Bela Vista', city: 'São Paulo', state: 'SP' } } }),
  );
  // O CEP de uma compra anterior continua no campo.
  await page.getByLabel('CEP').fill('');
  await page.getByLabel('CEP').pressSequentially('01310100');
  await expect(page.getByLabel('CEP')).toHaveValue('01310-100');
  await expect(page.getByLabel('Rua')).toHaveValue('Avenida Paulista');
  await expect(page.getByLabel('UF')).toHaveValue('SP');
  await page.getByLabel('Número', { exact: true }).fill('1000');
  await expect(page.getByRole('radio', { name: /Econômica/ })).toBeChecked();
}

export async function buy(page: Page) {
  await addFirstPiece(page);
  await page.getByRole('link', { name: 'Finalizar compra' }).click();
  await fillCheckout(page);
  await page.getByRole('button', { name: /^Pagar/ }).click();
  await expect(page).toHaveURL(/\/pedido\//);
}

export async function signUp(page: Page) {
  const person = newPerson();
  await page.goto('/entrar');
  await page.getByRole('button', { name: 'Criar uma conta' }).click();
  await page.getByLabel('Nome completo').fill(person.name);
  await page.getByLabel('E-mail').fill(person.email);
  await page.getByLabel('Senha').fill(person.password);
  await page.getByRole('button', { name: 'Criar conta' }).click();
  await expect(page.getByRole('heading', { name: 'Meus pedidos' })).toBeVisible();
  return person;
}

/** Pedidos e Sair: no menu da conta em telas largas, no menu lateral nas demais. */
export async function openAccount(page: Page) {
  const menu = page.getByRole('button', { name: 'Abrir menu' });
  const account = page.getByRole('button', { name: /^Minha conta/ });
  await expect(menu.or(account)).toBeVisible();
  await menu.or(account).click();
}
export async function signOut(page: Page) {
  await openAccount(page);
  await page.getByRole('button', { name: 'Sair' }).click();
}

/** Regras que toda tela precisa cumprir, em qualquer largura. */
export async function checkScreen(page: Page) {
  await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => {}))));
  const problems = await page.evaluate(() => {
    const found: string[] = [];
    const width = document.documentElement.clientWidth;
    if (document.documentElement.scrollWidth > width) found.push(`rolagem horizontal: ${document.documentElement.scrollWidth} > ${width}`);
    for (const el of document.querySelectorAll<HTMLElement>('body *')) {
      // No carrossel e na foto ampliada, o que passa da borda aparece ao rolar.
      if (el.closest('svg, .skip, .slides > *, .pan > *, .rail > *') || !el.checkVisibility({ visibilityProperty: true })) continue;
      const box = el.getBoundingClientRect();
      const name = `<${el.tagName.toLowerCase()} class="${el.className}"> ${(el.textContent ?? '').slice(0, 40)}`;
      if (box.width && (box.right > width + 1 || box.left < -1)) found.push(`fora da tela: ${name}`);
      // O campo de texto sempre recorta o próprio conteúdo, mesmo quando o Safari diz que não.
      if (el.tagName !== 'INPUT' && getComputedStyle(el).overflow === 'visible' && el.scrollWidth > el.clientWidth + 1 && el.clientWidth) found.push(`texto vaza: ${name}`);
      if (el.matches('.button') && box.height > 100) found.push(`botão esticado (${Math.round(box.height)} px): ${name}`);
      // Alvos de toque: 44 px de altura, exceto links dentro de frases.
      const inline = el.tagName === 'A' && getComputedStyle(el).display === 'inline';
      if (el.matches('a, button, select, input:not([type=radio], [type=checkbox])') && !inline && box.height < 43.5) found.push(`alvo pequeno (${Math.round(box.height)} px): ${name}`);
    }
    for (const input of document.querySelectorAll<HTMLInputElement>('input:not([type=radio], [type=checkbox])')) {
      if (input.checkVisibility() && input.clientWidth < 60) found.push(`campo espremido (${input.clientWidth} px): ${input.name}`);
    }
    return found;
  });
  expect.soft(problems, `layout em ${page.viewportSize()?.width} px`).toEqual([]);
  const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa', 'best-practice']).analyze();
  expect.soft(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(' | ')}`)).toEqual([]);
}
