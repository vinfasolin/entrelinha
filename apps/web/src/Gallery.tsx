import { useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import type { Photo } from './api';
import { avif, PIECE_SIZES } from './photo-url';
import { Picture } from './Picture';

const ZOOM = 2.5;

/** Quem pediu menos movimento no sistema vê a troca sem animação. */
export const glide = () => (window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth');

/** Carrossel com rolagem nativa: no celular desliza com o dedo, no computador tem setas e miniaturas. */
export function Gallery({ photos, name }: { photos: Photo[]; name: string }) {
  const [current, setCurrent] = useState(0);
  const slides = useRef<HTMLUListElement>(null);
  const lens = useRef<HTMLDivElement>(null);
  const zoom = useRef<HTMLDialogElement>(null);
  const pan = useRef<HTMLDivElement>(null);
  // O Safari não devolve o foco sozinho ao fechar.
  const magnify = useRef<HTMLButtonElement>(null);
  const [zoomed, setZoomed] = useState(false);
  const [ready, setReady] = useState(false);
  const photo = photos[current];
  if (!photo) return null;

  function go(index: number) {
    const list = slides.current!;
    const next = (index + photos.length) % photos.length;
    list.scrollTo({ left: next * list.clientWidth, behavior: glide() });
  }
  function onKeyDown(event: KeyboardEvent) {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (!step) return;
    event.preventDefault();
    go(current + step);
  }

  /** A lupa segue o mouse sem passar pelo React: são dezenas de movimentos por segundo. */
  function moveLens(event: PointerEvent<HTMLElement>) {
    const glass = lens.current!;
    if (event.pointerType !== 'mouse') return;
    const box = event.currentTarget.getBoundingClientRect();
    const x = event.clientX - box.left;
    const y = event.clientY - box.top;
    const radius = glass.offsetWidth / 2;
    glass.style.translate = `${x - radius}px ${y - radius}px`;
    glass.style.backgroundImage = `image-set(url("${avif(photo!.url, 1600)}") type("image/avif"), url("${photo!.url}") type("image/webp"))`;
    glass.style.backgroundSize = `${box.width * ZOOM}px ${box.height * ZOOM}px`;
    glass.style.backgroundPosition = `${radius - x * ZOOM}px ${radius - y * ZOOM}px`;
    glass.dataset.on = '';
  }
  const hideLens = () => { delete lens.current!.dataset.on; };

  function openZoom() {
    hideLens();
    setZoomed(true);
    zoom.current!.showModal();
    // Começa pelo meio da foto, onde está a peça.
    requestAnimationFrame(() => {
      const area = pan.current;
      if (area) area.scrollTo((area.scrollWidth - area.clientWidth) / 2, (area.scrollHeight - area.clientHeight) / 2);
    });
  }

  return (
    <section className="gallery" aria-roledescription="carrossel" aria-label={`Fotos: ${name}`}>
      <div className="stage">
        <div className="frame" onPointerMove={moveLens} onPointerLeave={hideLens} onClick={openZoom}>
          <ul
            className="slides" ref={slides} tabIndex={0} aria-label="Fotos, use as setas do teclado" onKeyDown={onKeyDown}
            onScroll={(e) => { hideLens(); setCurrent(Math.round(e.currentTarget.scrollLeft / (e.currentTarget.clientWidth || 1))); }}
          >
            {photos.map((p, i) => (
              <li key={p.url}>
                {/* As outras esperam a primeira, que é a que a pessoa veio ver. */}
                {i === 0 || ready || current > 0 ? (
                  <Picture
                    url={p.url} sizes={PIECE_SIZES}
                    alt={p.alt} loading={i ? 'lazy' : 'eager'} fetchPriority={i ? 'low' : 'high'} draggable={false}
                    onLoad={() => setReady(true)} onError={() => setReady(true)}
                  />
                ) : <div className="waiting" />}
              </li>
            ))}
          </ul>
          <div className="lens" ref={lens} aria-hidden="true" />
        </div>
        <button className="arrow previous" onClick={() => go(current - 1)} aria-label="Foto anterior"><Arrow /></button>
        <button className="arrow next" onClick={() => go(current + 1)} aria-label="Próxima foto"><Arrow /></button>
        <button className="magnify" ref={magnify} onClick={openZoom} aria-label="Ampliar foto">
          <svg {...icon}><circle cx="10.5" cy="10.5" r="6.5" /><path d="m15.5 15.5 5 5M10.5 7.5v6M7.5 10.5h6" /></svg>
        </button>
        <p className="position" role="status"><span className="sr-only">Foto </span>{current + 1}<span className="sr-only"> de </span><span aria-hidden="true"> / </span>{photos.length}</p>
      </div>
      <ul className="thumbs">
        {photos.map((p, i) => (
          <li key={p.url}>
            <button onClick={() => go(i)} aria-label={`Ver foto ${i + 1}`} aria-current={i === current ? 'true' : undefined}>
              <Picture url={p.url} sizes="4.5rem" alt="" fetchPriority="low" />
            </button>
          </li>
        ))}
      </ul>
      <dialog className="zoom" ref={zoom} aria-label={`Foto ampliada: ${name}`} onClose={() => { setZoomed(false); magnify.current!.focus(); }}>
        <div className="pan" ref={pan} tabIndex={0} role="group" aria-label="Foto ampliada, role para ver os detalhes">
          {zoomed && <Picture url={photo.url} sizes="1600px" alt={photo.alt} />}
        </div>
        <button className="close" onClick={() => zoom.current!.close()} aria-label="Fechar foto ampliada">×</button>
      </dialog>
    </section>
  );
}

const icon = { viewBox: '0 0 24 24', width: 22, height: 22, fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true } as const;
/** A foto principal, antes de os dados da peça chegarem. */
export const GalleryPreview = ({ slug }: { slug: string }) => (
  <div className="gallery"><div className="stage"><div className="frame"><ul className="slides"><li>
    <Picture url={`/fotos/${slug}-1.webp`} sizes={PIECE_SIZES} alt="" fetchPriority="high" decoding="sync" />
  </li></ul></div></div></div>
);

export const Arrow = () => <svg {...icon}><path d="m9 5 7 7-7 7" /></svg>;
