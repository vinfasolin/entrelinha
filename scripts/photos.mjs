// Gera as versões leves das fotos: npm run photos
// Parte sempre do original de 1600 px (`<peça>-<n>.webp`). Os arquivos gerados vão para o Git:
// instalar a loja não depende deste passo.
import { readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const folder = fileURLToPath(new URL('../apps/web/public/fotos/', import.meta.url));
// Os mesmos tamanhos de apps/web/src/photo-url.ts.
const WIDTHS = [360, 720, 1080, 1600];
const kb = async (name) => Math.round((await stat(join(folder, name))).size / 1024);

for (const name of (await readdir(folder)).filter((file) => /-\d\.webp$/.test(file))) {
  const base = name.replace('.webp', '');
  const sizes = [];
  for (const width of WIDTHS) {
    const file = `${base}-${width}.avif`;
    await sharp(join(folder, name)).resize(width).avif({ quality: 52, effort: 7 }).toFile(join(folder, file));
    sizes.push(`${width}: ${await kb(file)} KB`);
  }
  console.log(`${base} (webp ${await kb(name)} KB) → ${sizes.join(', ')}`);
}
