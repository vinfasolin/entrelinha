import { useEffect, useId, useRef, type CSSProperties, type MouseEvent } from 'react';
import { Link } from 'react-router';
import { money, type ShippingOption } from './api';
import { MAX_PER_ITEM, total, useCart } from './cart';
import { Field } from './Field';
import { formatZip } from './format';
import { Illustration } from './Illustration';
import { Failure } from './ui';
import { useQuote } from './useDelivery';

type Quote = ReturnType<typeof useQuote>;

/** Nem todo trecho tem os dois serviços: sem o preferido, vale o primeiro. */
export const pick = (quote: Quote, service: ShippingOption['service']) =>
  quote.options?.find((o) => o.service === service) ?? quote.options?.[0];

export function BagItems({ disabled = false }: { disabled?: boolean }) {
  const { items, setQuantity } = useCart();
  const list = useRef<HTMLUListElement>(null);
  function remove(variantId: number) {
    setQuantity(variantId, 0);
    // O botão some junto com o item: quem usa teclado continua na lista.
    requestAnimationFrame(() => list.current?.querySelector<HTMLElement>('.remove')?.focus());
  }
  return (
    <ul ref={list}>
      {items.map((i) => (
        <li key={i.variantId} style={{ '--piece': i.color } as CSSProperties}>
          <Link className="thumb" to={`/produto/${i.slug}`} tabIndex={-1} aria-hidden="true"><Illustration kind={i.illustration} color={i.color} /></Link>
          <div><Link to={`/produto/${i.slug}`}>{i.name}</Link><small>Tamanho {i.size}</small></div>
          <span className="amount">{money(i.priceCents * i.quantity)}</span>
          <div className="stepper">
            <button disabled={disabled || i.quantity === 1} onClick={() => setQuantity(i.variantId, i.quantity - 1)} aria-label={`Diminuir ${i.name}`}>−</button>
            <output aria-label={`Quantidade de ${i.name}`}>{i.quantity}</output>
            <button disabled={disabled || i.quantity >= Math.min(MAX_PER_ITEM, i.stock)} onClick={() => setQuantity(i.variantId, i.quantity + 1)} aria-label={`Aumentar ${i.name}`}>+</button>
            <button className="remove" disabled={disabled} onClick={() => remove(i.variantId)} aria-label={`Remover ${i.name}, tamanho ${i.size}`} title="Remover">
              <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5" />
              </svg>
            </button>
          </div>
        </li>
      ))}
    </ul>
  );
}

/** `brief` mostra só o total: na janela, peças e frete já estão logo acima. */
export function Totals({ chosen, brief = false }: { chosen?: ShippingOption; brief?: boolean }) {
  const { items, delivery } = useCart();
  const pieces = total(items);
  return (
    <dl className="totals">
      {!brief && <div><dt>Peças</dt><dd>{money(pieces)}</dd></div>}
      {!brief && <div><dt>Entrega</dt><dd>{chosen ? money(chosen.priceCents) : delivery.zip.length === 8 ? 'A calcular' : 'Informe o CEP'}</dd></div>}
      <div className="total"><dt>{chosen ? 'Total' : 'Subtotal'}</dt><dd>{money(pieces + (chosen?.priceCents ?? 0))}</dd></div>
    </dl>
  );
}

export function ZipField({ name }: { name: string }) {
  const { delivery, setDelivery } = useCart();
  return (
    <Field
      name={name} label="CEP" autoComplete="postal-code" inputMode="numeric" placeholder="00000-000"
      value={formatZip(delivery.zip)} onChange={(e) => setDelivery({ zip: e.target.value.replace(/\D/g, '').slice(0, 8) })}
    />
  );
}

export function DeliveryOptions({ zip, quote }: { zip: string; quote: Quote }) {
  const { delivery, setDelivery } = useCart();
  // A peça e a janela da sacola podem estar na tela juntas: cada uma é um grupo.
  const group = useId();
  const chosen = pick(quote, delivery.service);
  return (
    <>
      {quote.options?.map((o) => (
        <label key={o.service} className="option">
          <input type="radio" name={group} checked={chosen === o} onChange={() => setDelivery({ service: o.service })} />
          <span>{o.service === 'express' ? 'Expressa' : 'Econômica'}<small>{o.source === 'melhor-envio' && `${o.name} dos Correios, `}{o.source === 'melhor-envio' ? 'até' : 'Até'} {o.days} {o.days === 1 ? 'dia útil' : 'dias úteis'}</small></span>
          <strong>{money(o.priceCents)}</strong>
        </label>
      ))}
      {chosen?.source === 'estimate' && <p className="hint">Valores estimados.</p>}
      {quote.error && (
        <Failure
          message={quote.error.fields[0]?.message ?? quote.error.message}
          // Repetir não conserta um CEP que não existe.
          retry={quote.error.status === 422 ? undefined : quote.retry}
        />
      )}
      {!quote.options && !quote.error && <p className="hint" role="status">{zip.length === 8 ? 'Calculando o frete…' : 'Informe o CEP para ver as opções.'}</p>}
    </>
  );
}

/** Sacola por cima da página atual. O <dialog> nativo cuida do foco, da tecla Esc e do fundo inerte. */
export function BagDialog() {
  const { open, setOpen } = useCart();
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (open) dialog.current?.showModal();
    else dialog.current?.close();
  }, [open]);
  const closeByClick = (event: MouseEvent) => {
    // No fundo escuro, ou em um link, que pode levar à própria página atual.
    if (event.target === dialog.current || (event.target as Element).closest('a')) setOpen(false);
  };
  return (
    <dialog ref={dialog} className="bag-dialog" aria-labelledby="sacola-titulo" onClose={() => setOpen(false)} onClick={closeByClick}>
      {open && <BagPreview close={() => setOpen(false)} />}
    </dialog>
  );
}

function BagPreview({ close }: { close: () => void }) {
  const { items, delivery } = useCart();
  const quote = useQuote(delivery.zip, items);
  return (
    <div className="bag-content">
      <div className="bag-head">
        <h2 id="sacola-titulo">{items.length ? 'Sua sacola' : 'Sua sacola está vazia'}</h2>
        <button className="close" onClick={close} aria-label="Fechar sacola"><span aria-hidden="true">×</span></button>
      </div>
      {items.length > 0 && (
        <>
          <div className="summary"><BagItems /></div>
          <fieldset className="delivery">
            <legend>Frete</legend>
            <ZipField name="sacola.cep" />
            <DeliveryOptions zip={delivery.zip} quote={quote} />
          </fieldset>
        </>
      )}
      <div className="bag-actions">
        {items.length > 0 && <Totals brief chosen={pick(quote, delivery.service)} />}
        {items.length > 0 && <Link className="button" to="/sacola">Finalizar compra</Link>}
        <button className="button secondary" onClick={close}>Continuar comprando</button>
      </div>
    </div>
  );
}
