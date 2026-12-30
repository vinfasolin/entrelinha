/** A API guarda o endereço em WebP; as versões leves, em AVIF, ficam ao lado (`npm run photos`). */
const WIDTHS = [360, 720, 1080, 1600];
const base = (url: string) => url.replace(/(-720)?\.webp$/, '');

export const avif = (url: string, width: number) => `${base(url)}-${width}.avif`;
export const avifSet = (url: string) => WIDTHS.map((w) => `${avif(url, w)} ${w}w`).join(', ');
export const webpSet = (url: string) => `${base(url)}-720.webp 720w, ${base(url)}.webp 1600w`;

/*
 * Nos `sizes`, 70vw em fotos que ocupam a tela toda do celular: com 3 pixels por ponto, a diferença
 * para a resolução cheia não se vê, e o arquivo cai pela metade.
 */

/** Foto principal na página da peça. */
export const PIECE_SIZES = '(min-width: 76rem) 38rem, (min-width: 56rem) 50vw, 70vw';

/** A foto de abertura também é pedida pelo HTML, antes de o JavaScript chegar (`vite.config.ts`). */
export const HERO = { url: '/fotos/moletom-capitulo-um-2.webp', sizes: '(min-width: 56rem) 50vw, 70vw' };
