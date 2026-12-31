import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { brotliCompressSync, gzipSync } from 'node:zlib';
import react from '@vitejs/plugin-react';
import { createServer, defineConfig, type Plugin } from 'vite';
import { avifSet, HERO, PIECE_SIZES } from './src/photo-url.ts';

/** Cada peça tem a foto principal em `<peça>-1.webp`. */
const PIECES = readdirSync(new URL('./public/fotos', import.meta.url)).filter((file) => file.endsWith('-1.webp')).map((file) => file.replace('-1.webp', ''));
const define = { __PIECES__: JSON.stringify(PIECES) };

/** O navegador só descobriria estes arquivos depois de baixar e executar o JavaScript. */
function earlyLoading(): Plugin {
  let folder = '';
  const products = '<link rel="preload" as="fetch" href="/api/v1/products" crossorigin />';
  const photo = (url: string, sizes: string) => `<link rel="preload" as="image" type="image/avif" imagesrcset="${avifSet(url)}" imagesizes="${sizes}" fetchpriority="high" />`;
  return {
    name: 'early-loading',
    apply: 'build',
    configResolved(config) { folder = config.build.outDir; },
    transformIndexHtml: {
      order: 'post',
      handler: (_, { bundle }) =>
        Object.keys(bundle ?? {})
          .filter((file) => /(bodoni-moda-latin-opsz-normal|figtree-latin-wght-normal).*woff2$/.test(file))
          .map((file) => ({ tag: 'link', attrs: { rel: 'preload', as: 'font', type: 'font/woff2', href: `/${file}`, crossorigin: '' }, injectTo: 'head-prepend' as const })),
    },
    async closeBundle() {
      const server = await createServer({ configFile: false, define, plugins: [react()], server: { middlewareMode: true, ws: false }, appType: 'custom', logLevel: 'error' });
      const { prerender } = await server.ssrLoadModule('/src/prerender.tsx');
      const shop = prerender('/');
      const pieces = PIECES.map((slug) => [slug, prerender(`/produto/${slug}`)] as const);
      await server.close();
      // O nginx entrega cada página conforme o endereço.
      const html = readFileSync(join(folder, 'index.html'), 'utf8');
      const page = (name: string, links: string, content = '') =>
        writeFileSync(join(folder, name), html.replace('<title>', `${links}<title>`).replace('<div id="root">', () => `<div id="root">${content}`));
      page('home.html', photo(HERO.url, HERO.sizes) + products, shop);
      mkdirSync(join(folder, 'pecas'), { recursive: true });
      for (const [slug, content] of pieces) page(`pecas/${slug}.html`, photo(`/fotos/${slug}-1.webp`, PIECE_SIZES) + products, content);
      // Comprimidos uma vez aqui, no nível máximo, em vez de a cada visita.
      for (const file of readdirSync(folder, { recursive: true, encoding: 'utf8' }))
        if (/\.(js|css|html)$/.test(file)) {
          const content = readFileSync(join(folder, file));
          writeFileSync(join(folder, `${file}.gz`), gzipSync(content, { level: 9 }));
          if (!file.endsWith('.html')) writeFileSync(join(folder, `${file}.br`), brotliCompressSync(content));
        }
    },
  };
}

export default defineConfig({
  define,
  // Fontes embutidas como data: seriam bloqueadas pela política de segurança (CSP) da loja.
  build: { assetsInlineLimit: 0 },
  plugins: [react(), earlyLoading()],
  // Mesma origem em dev e em produção (nginx): dispensa CORS.
  server: { port: 5173, proxy: { '/api': process.env.API_URL ?? 'http://localhost:3333' } },
});
