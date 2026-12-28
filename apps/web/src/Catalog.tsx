import { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router';
import { api, money, type Product } from './api';
import { useCart } from './cart';
import { Illustration } from './Illustration';
import { Failure, Loading, useLoad, useTitle } from './ui';

const FILTERS = [
  ['todos', 'Tudo'],
  ['vestuario', 'Vestuário'],
  ['acessorios', 'Acessórios'],
] as const;

export function Home() {
  useTitle('Roupas e acessórios');
  const { data, error, retry } = useLoad(api.products, 'products');
  const [filter, setFilter] = useState<string>('todos');
  const shown = data?.filter((p) => filter === 'todos' || p.category === filter);

  return (
    <>
      <section className="hero">
        <h1>Roupa para quem lê até a nota de rodapé<a href="#nota" aria-label="Ver nota">*</a></h1>
        <p id="nota"><span aria-hidden="true">*</span> Cada peça conta do que é feita e como cuidar dela para durar.</p>
      </section>
      <section aria-labelledby="pecas">
        <div className="shelf-head">
          <h2 id="pecas">Peças</h2>
          <div className="filters" role="group" aria-label="Filtrar por categoria">
            {FILTERS.map(([id, label]) => (
              <button key={id} aria-pressed={filter === id} onClick={() => setFilter(id)}>{label}</button>
            ))}
          </div>
        </div>
        {error && <Failure message={error.message} retry={retry} />}
        {!data && !error && <Loading label="Carregando as peças…" />}
        <ul className="grid">
          {shown?.map((p) => <Card key={p.slug} product={p} />)}
        </ul>
      </section>
    </>
  );
}

function Card({ product: p }: { product: Product }) {
  const soldOut = p.variants.every((v) => v.stock === 0);
  return (
    <li className="card">
      <Link to={`/produto/${p.slug}`}>
        <div className="plate"><Illustration kind={p.illustration} color={p.color} /></div>
        <h3>{p.name}</h3>
        <p>{soldOut ? 'Esgotado' : money(p.priceCents)}</p>
      </Link>
    </li>
  );
}

export function ProductPage() {
  const { slug = '' } = useParams();
  const { data, error, retry } = useLoad(() => api.product(slug), slug);
  useTitle(data?.name ?? 'Peça');
  if (error?.status === 404)
    return <div className="notice"><h1>Peça não encontrada</h1><p><Link to="/">Ver todas as peças</Link></p></div>;
  if (error) return <Failure message={error.message} retry={retry} />;
  if (!data) return <Loading label="Carregando a peça…" />;
  return <ProductDetail key={data.slug} product={data} />;
}

function ProductDetail({ product: p }: { product: Product }) {
  const { add } = useCart();
  const single = p.variants.length === 1 ? p.variants[0]!.id : null;
  const [selected, setSelected] = useState<number | null>(single);
  const [message, setMessage] = useState<'added' | 'choose' | null>(null);
  const firstSize = useRef<HTMLInputElement>(null);
  const variant = p.variants.find((v) => v.id === selected);
  const soldOut = p.variants.every((v) => v.stock === 0);

  useEffect(() => {
    if (message === 'choose') firstSize.current?.focus();
  }, [message]);

  function addToBag() {
    if (!variant) return setMessage('choose');
    add({ variantId: variant.id, slug: p.slug, name: p.name, size: variant.size, priceCents: p.priceCents, quantity: 1, stock: variant.stock });
    setMessage('added');
  }

  return (
    <article className="product">
      <div className="plate large"><Illustration kind={p.illustration} color={p.color} /></div>
      <div>
        <h1>{p.name}</h1>
        <p className="price">{money(p.priceCents)}</p>
        <p>{p.description}</p>
        <fieldset className="sizes">
          <legend>Tamanho</legend>
          {p.variants.map((v, index) => (
            <label key={v.id}>
              <input
                type="radio" name="size" ref={index === 0 ? firstSize : undefined}
                checked={selected === v.id} disabled={v.stock === 0}
                onChange={() => { setSelected(v.id); setMessage(null); }}
              />
              <span>{v.size}{v.stock === 0 && <small> esgotado</small>}</span>
            </label>
          ))}
        </fieldset>
        {variant && variant.stock <= 5 && variant.stock > 0 && <p className="hint">Restam {variant.stock} neste tamanho.</p>}
        <button className="button" onClick={addToBag} disabled={soldOut}>{soldOut ? 'Esgotado' : 'Adicionar à sacola'}</button>
        <div role="status" className="feedback">
          {message === 'choose' && 'Escolha um tamanho para continuar.'}
          {message === 'added' && <>Na sacola. <Link to="/sacola">Ver sacola e pagar</Link></>}
        </div>
        <dl className="sheet">
          <dt>Do que é feita</dt><dd>{p.composition}</dd>
          <dt>Como cuidar</dt><dd>{p.care}</dd>
        </dl>
      </div>
    </article>
  );
}
