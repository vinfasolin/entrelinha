import type { ImgHTMLAttributes } from 'react';
import { avifSet, webpSet } from './photo-url';

interface Props extends ImgHTMLAttributes<HTMLImageElement> { url: string; alt: string; /** Largura da foto na tela: o navegador baixa só o tamanho necessário. */ sizes: string }

/** Foto em AVIF, com WebP para navegadores antigos. */
export const Picture = ({ url, sizes, alt, ...img }: Props) => (
  <picture>
    <source type="image/avif" srcSet={avifSet(url)} sizes={sizes} />
    <img src={url} srcSet={webpSet(url)} sizes={sizes} alt={alt} width="1600" height="2000" decoding="async" {...img} />
  </picture>
);
