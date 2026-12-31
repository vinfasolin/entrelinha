import { useEffect, useRef, useState } from 'react';
import { preload } from 'react-dom';
import { Link, useParams, useSearchParams } from 'react-router';
import { api, money, type Product } from './api';
import { DeliveryOptions, ZipField } from './Bag';
import { useCart } from './cart';
import { Arrow, Gallery, GalleryPreview, glide } from './Gallery';
import { avif, avifSet, HERO, PIECE_SIZES } from './photo-url';
import { Picture } from './Picture';
import { Failure, Loading, useLoad, useTitle } from './ui';
import { useQuote } from './useDelivery';

const FILTERS = [
  ['', 'Tudo'],
  ['vestuario', 'Vestuário'],
  ['acessorios', 'Acessórios'],
] as const;
const SORTS = [
  ['', 'Destaques'],
  ['price_asc', 'Menor preço'],
  ['price_desc', 'Maior preço'],
  ['name', 'Nome'],
] as const;

export function Home() {
  useTitle('Roupas e acessórios');
  const { data, error, retry } = useLoad(() => api.products(), 'products', true);
  // Filtros ficam na URL: o botão voltar e links compartilhados funcionam.
  const [params, setParams] = useSearchParams();
  const filter = params.get('categoria') ?? '';
  const sort = params.get('ordem') ?? '';
  const search = params.get('busca') ?? '';
  const change = (name: string, value: string) =>
    setParams((current) => {
      const next = new URLSearchParams(current);
      if (value) next.set(name, value);
      else next.delete(name);
      return next;
    }, { preventScrollReset: true, replace: name === 'busca' });

  const [typed, setTyped] = useState(search);
  // Só quando a URL muda por fora, para não apagar o espaço de quem ainda digita.
  useEffect(() => setTyped((current) => (current.trim() === search ? current : search)), [search]);
  useEffect(() => {
    if (typed.trim() === search) return;
    const timer = setTimeout(() => change('busca', typed.trim()), 300);
    return () => clearTimeout(timer);
  }, [typed]);

  const query = new URLSearchParams({
    ...(filter && { category: filter }), ...(search && { q: search }), ...(sort && { sort }),
  }).toString();
  const found = useLoad(() => (query ? api.products(query) : Promise.resolve(null)), query);
  const result = query ? found.data : data;
  // Mantém a lista anterior na tela enquanto a nova carrega.
  const last = useRef(result);
  if (result) last.current = result;
  const shown = last.current;

  return (
    <>
      <section className="hero">
        <div className="wrap">
          <h1>Roupa para quem lê até a nota de rodapé</h1>
          <p>Seis peças de vestuário e acessórios. Cada uma conta do que é feita e como cuidar dela para durar.</p>
          <a className="button light" href="#pecas">Ver as peças</a>
        </div>
        <Picture {...HERO} alt="" fetchPriority="high" decoding="sync" />
      </section>
      <section className="wrap shelf" aria-labelledby="pecas">
        <div className="shelf-head">
          <h2 id="pecas">Peças</h2>
          <div className="filters" role="group" aria-label="Filtrar por categoria">
            {FILTERS.map(([id, label]) => (
              <button key={id} aria-pressed={filter === id} onClick={() => change('categoria', id)}>{label}</button>
            ))}
          </div>
        </div>
        <form className="search" role="search" onSubmit={(e) => { e.preventDefault(); change('busca', typed.trim()); }}>
          <div className="field">
            <label htmlFor="busca">Buscar peças</label>
            <input id="busca" type="search" value={typed} maxLength={80} placeholder="algodão, boné, bolsa…" onChange={(e) => setTyped(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="ordem">Ordenar por</label>
            <select id="ordem" value={sort} onChange={(e) => change('ordem', e.target.value)}>
              {SORTS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
            </select>
          </div>
        </form>
        <p className="hint count" role="status">
          {search && result && (result.length === 1 ? '1 peça encontrada.' : `${result.length || 'Nenhuma'} ${result.length ? 'peças encontradas' : 'peça encontrada'}.`)}
        </p>
        {query && found.error && <Failure message={found.error.message} retry={found.retry} />}
        {result?.length === 0 && <button className="button secondary" onClick={() => setParams({}, { preventScrollReset: true })}>Ver todas as peças</button>}
        {error && <Failure message={error.message} retry={retry} />}
        {!data && !error && (
          <>
            <Loading label="Carregando as peças…" />
            <ul className="grid" aria-hidden="true">{[1, 2, 3].map((n) => <li key={n} className="card"><div className="plate" /></li>)}</ul>
          </>
        )}
        <ul className="grid">{shown?.map((p) => <Card key={p.slug} product={p} />)}</ul>
      </section>
      {data && <Editorial products={data} />}
      <section className="how">
        <div className="wrap">
          <h2>Como funciona a compra</h2>
          <dl>
            <div><dt>Pix, cartão ou boleto</dt><dd>Você escolhe ao finalizar. Cartão e boleto são simulados.</dd></div>
            <div><dt>Peças reservadas</dt><dd>O estoque fica guardado para você enquanto o pagamento estiver no prazo.</dd></div>
            <div><dt>Conta criada na compra</dt><dd>Na primeira compra você só escolhe uma senha. Pedidos e endereços ficam guardados.</dd></div>
          </dl>
        </div>
      </section>
    </>
  );
}

/** Três peças em destaque, como em uma revista. */
function Editorial({ products }: { products: Product[] }) {
  const spread = [['camiseta-nota-de-rodape', 3], ['camisa-margem', 2], ['bolsa-biblioteca', 1]] as const;
  return (
    <section className="wrap editorial" aria-label="Em detalhe">
      {spread.map(([slug, index]) => {
        const p = products.find((item) => item.slug === slug);
        const photo = p?.photos[index];
        return p && photo && (
          <Link key={slug} to={`/produto/${slug}`}>
            <Picture url={photo.url} sizes="(min-width: 76rem) 25rem, (min-width: 48rem) 33vw, 70vw" alt="" loading="lazy" />
            <h2>{p.name}</h2>
            <p>{p.description}</p>
          </Link>
        );
      })}
    </section>
  );
}

function Card({ product: p }: { product: Product }) {
  const soldOut = p.variants.every((v) => v.stock === 0);
  const sizes = p.variants.filter((v) => v.stock > 0).map((v) => v.size).join(', ');
  // Ao apontar ou tocar na peça, adianta a foto principal da próxima página.
  const ahead = () => {
    const url = p.photos[0]?.url;
    if (url) preload(avif(url, 1080), { as: 'image', type: 'image/avif', imageSrcSet: avifSet(url), imageSizes: PIECE_SIZES });
  };
  return (
    <li className="card">
      <Link to={`/produto/${p.slug}`} onPointerEnter={ahead} onFocus={ahead}>
        <div className="plate">
          {/* A segunda foto aparece ao passar o mouse. */}
          {p.photos.slice(0, 2).map((photo) => <Picture key={photo.url} url={photo.url} sizes="(min-width: 75rem) 18rem, (min-width: 48rem) 31vw, 50vw" alt="" loading="lazy" />)}
        </div>
        <h3>{p.name}</h3>
        <p className="card-price">{soldOut ? 'Esgotado' : money(p.priceCents)}</p>
        {!soldOut && <p className="hint">Tamanho {sizes}</p>}
      </Link>
    </li>
  );
}

export function ProductPage() {
  const { slug = '' } = useParams();
  const { data: products, error, retry } = useLoad(() => api.products(), 'products', true);
  const product = products?.find((p) => p.slug === slug);
  useTitle(product?.name ?? 'Peça');
  if (error && !products) return <div className="wrap page"><Failure message={error.message} retry={retry} /></div>;
  if (!products)
    return __PIECES__.includes(slug)
      ? <div className="wrap product"><GalleryPreview slug={slug} /><div className="product-info"><Loading label="Carregando a peça…" /></div></div>
      : <div className="wrap page"><Loading label="Carregando a peça…" /></div>;
  if (!product)
    return <div className="wrap page notice"><h1>Peça não encontrada</h1><p><Link to="/">Ver todas as peças</Link></p></div>;
  const others = products.filter((p) => p !== product);
  const start = products.indexOf(product);
  const related = others.map((_, i) => others[(start + i) % others.length]!);
  return (
    <>
      <ProductDetail key={slug} product={product} />
      <Related key={`outras-${slug}`} products={related} />
    </>
  );
}

/** Carrossel com as outras peças da loja. */
function Related({ products }: { products: Product[] }) {
  const rail = useRef<HTMLUListElement>(null);
  const [edge, setEdge] = useState<'start' | 'end' | null>('start');
  function move(direction: 1 | -1) {
    const list = rail.current!;
    const step = list.firstElementChild!.getBoundingClientRect().width;
    list.scrollBy({ left: direction * step, behavior: glide() });
  }
  function onScroll() {
    const { scrollLeft, clientWidth, scrollWidth } = rail.current!;
    setEdge(scrollLeft < 8 ? 'start' : scrollLeft + clientWidth > scrollWidth - 8 ? 'end' : null);
  }
  return (
    <section className="wrap shelf" aria-labelledby="outras" aria-roledescription="carrossel">
      <div className="shelf-head">
        <h2 id="outras">Outras peças</h2>
        <div className="rail-arrows">
          <button className="arrow previous" onClick={() => move(-1)} disabled={edge === 'start'} aria-label="Peças anteriores"><Arrow /></button>
          <button className="arrow next" onClick={() => move(1)} disabled={edge === 'end'} aria-label="Próximas peças"><Arrow /></button>
        </div>
      </div>
      <ul className="rail" ref={rail} onScroll={onScroll}>{products.map((p) => <Card key={p.slug} product={p} />)}</ul>
    </section>
  );
}

function ProductDetail({ product: p }: { product: Product }) {
  const { add, setOpen } = useCart();
  const single = p.variants.length === 1 ? p.variants[0]!.id : null;
  const [selected, setSelected] = useState<number | null>(single);
  const [message, setMessage] = useState<'added' | 'choose' | null>(null);
  const firstSize = useRef<HTMLInputElement>(null);
  const variant = p.variants.find((v) => v.id === selected);
  const soldOut = p.variants.every((v) => v.stock === 0);
  const firstAvailable = p.variants.findIndex((v) => v.stock > 0);

  useEffect(() => {
    if (message === 'choose') firstSize.current?.focus();
  }, [message]);

  function addToBag() {
    if (!variant) return setMessage('choose');
    add({ variantId: variant.id, slug: p.slug, name: p.name, size: variant.size, priceCents: p.priceCents, quantity: 1, stock: variant.stock, photo: p.photos[0]?.thumbUrl ?? '' });
    setMessage('added');
    setOpen(true);
  }

  return (
    <article className="wrap product">
      <Gallery photos={p.photos} name={p.name} />
      <div className="product-info">
        <Link className="back" to="/">Todas as peças</Link>
        <h1>{p.name}</h1>
        <p className="price">{money(p.priceCents)}</p>
        <p className="lead">{p.description}</p>
        <fieldset className="sizes">
          <legend>Tamanho</legend>
          <div>
            {p.variants.map((v, index) => (
              <label key={v.id}>
                <input
                  type="radio" name="size" ref={index === firstAvailable ? firstSize : undefined}
                  checked={selected === v.id} disabled={v.stock === 0}
                  onChange={() => { setSelected(v.id); setMessage(null); }}
                />
                <span>{v.size}{v.stock === 0 && <small> esgotado</small>}</span>
              </label>
            ))}
          </div>
          {variant && variant.stock <= 5 && <p className="hint">Restam {variant.stock} neste tamanho.</p>}
        </fieldset>
        <div className="buy">
          <button className="button" onClick={addToBag} disabled={soldOut}>{soldOut ? 'Esgotado' : 'Adicionar à sacola'}</button>
          <div role="status" className={`feedback ${message ?? ''}`}>
            {message === 'choose' && 'Escolha um tamanho para continuar.'}
            {message === 'added' && <><p>Na sacola.</p><Link className="button secondary" to="/sacola">Ver sacola e pagar</Link></>}
          </div>
        </div>
        {!soldOut && <PieceDelivery variantId={p.variants[firstAvailable]!.id} />}
        <dl className="sheet">
          <div><dt>Do que é feita</dt><dd>{p.composition}</dd></div>
          <div><dt>Como cuidar</dt><dd>{p.care}</dd></div>
        </dl>
      </div>
    </article>
  );
}

/** Medidas e peso são da peça, então o tamanho escolhido não muda o frete. */
function PieceDelivery({ variantId }: { variantId: number }) {
  const { delivery } = useCart();
  const quote = useQuote(delivery.zip, [{ variantId, quantity: 1 }]);
  return (
    <fieldset className="delivery piece-delivery">
      <legend>Frete e prazo</legend>
      <ZipField name="peca.cep" />
      <DeliveryOptions zip={delivery.zip} quote={quote} />
      {quote.options && <p className="hint">Frete para uma peça. Com mais peças, a sacola recalcula.</p>}
    </fieldset>
  );
}
