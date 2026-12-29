import { useEffect, useRef, useState, type CSSProperties, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import { useAccount } from './account';
import { api, ApiError, money, type ShippingOption } from './api';
import { MAX_PER_ITEM, total, useCart } from './cart';
import { EMPTY, FIELDS, STATES, toPayload, validate, type Errors, type Path } from './checkout-form';
import { Field } from './Field';
import { formatPhone, formatZip } from './format';
import { Illustration } from './Illustration';
import { Failure, useTitle } from './ui';
import { useAddress, useQuote } from './useDelivery';

const FORMAT: Partial<Record<Path, (value: string) => string>> = { 'customer.phone': formatPhone, 'shipping.zip': formatZip };

export function Checkout() {
  useTitle('Sacola');
  const { items, setQuantity, clear } = useCart();
  const navigate = useNavigate();
  const form = useRef<HTMLFormElement>(null);
  // Repetir o mesmo envio reaproveita a chave; mudar os dados gera outra.
  const attempt = useRef({ body: '', key: '' });
  const [values, setValues] = useState(EMPTY);
  const [errors, setErrors] = useState<Errors>({});
  const [failure, setFailure] = useState('');
  const [sending, setSending] = useState(false);

  const [delivery, setDelivery] = useState<ShippingOption['service']>('economy');
  const zip = values['shipping.zip'].replace(/\D/g, '');
  const addressMessage = useAddress(zip, (a) => {
    setValues((v) => ({
      ...v,
      // CEP geral de cidade vem sem rua nem bairro: mantém o que a pessoa digitou.
      'shipping.street': a.street || v['shipping.street'], 'shipping.district': a.district || v['shipping.district'],
      'shipping.city': a.city, 'shipping.state': a.state,
    }));
    setErrors((e) => ({
      ...e, 'shipping.city': undefined, 'shipping.state': undefined,
      ...(a.street && { 'shipping.street': undefined }), ...(a.district && { 'shipping.district': undefined }),
    }));
  });
  const quote = useQuote(zip, items);
  // Nem todo trecho tem os dois serviços.
  const chosen = quote.options?.find((o) => o.service === delivery) ?? quote.options?.[0];
  const amount = total(items) + (chosen?.priceCents ?? 0);

  const { user } = useAccount();
  useEffect(() => {
    // Aproveita os dados da conta sem apagar o que já foi digitado.
    if (user) setValues((v) => ({ ...v, 'customer.name': v['customer.name'] || user.name, 'customer.email': v['customer.email'] || user.email }));
  }, [user]);

  function showErrors(found: Errors) {
    setErrors(found);
    const first = FIELDS.find((f) => found[f.path]);
    if (first) (form.current?.elements.namedItem(first.path) as HTMLInputElement | null)?.focus();
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (sending) return;
    setFailure('');
    const found = validate(values);
    showErrors(found);
    if (Object.keys(found).length) return;
    // A pessoa precisa ver o valor do frete antes de pagar.
    if (!chosen) return setFailure('Aguarde o cálculo do frete para continuar.');

    const payload = toPayload(values, items.map(({ variantId, quantity }) => ({ variantId, quantity })), chosen);
    const body = JSON.stringify(payload);
    if (attempt.current.body !== body) attempt.current = { body, key: crypto.randomUUID() };
    setSending(true);
    try {
      const order = await api.createOrder(payload, attempt.current.key);
      // Se o Pix falhar aqui, o pedido já existe e a próxima tela permite repetir.
      await api.pay(order.id).catch(() => undefined);
      await navigate(`/pedido/${order.id}`);
      clear();
    } catch (error) {
      setSending(false);
      if (error instanceof ApiError && error.fields.length) {
        showErrors(Object.fromEntries(error.fields.map((f) => [f.path, f.message])));
      }
      if (error instanceof ApiError && error.code === 'shipping_changed') quote.retry();
      setFailure(error instanceof Error ? error.message : 'Algo deu errado. Tente de novo.');
    }
  }

  if (!items.length)
    return <div className="wrap page notice"><h1>Sua sacola está vazia</h1><p><Link className="button" to="/">Escolher uma peça</Link></p></div>;

  const field = ({ path, ...input }: (typeof FIELDS)[number]) => (
    <Field
      key={path} {...input} name={path} value={values[path]} error={errors[path]}
      hint={path === 'shipping.zip' ? addressMessage : undefined}
      options={path === 'shipping.state' ? STATES : undefined}
      onChange={(e) => {
        setValues({ ...values, [path]: FORMAT[path]?.(e.target.value) ?? e.target.value });
        if (errors[path]) setErrors({ ...errors, [path]: undefined });
      }}
    />
  );

  return (
    <div className="wrap page">
      <h1>Sacola</h1>
      <div className="checkout">
        <section className="summary" aria-label="Resumo da sacola">
          <ul>
            {items.map((i) => (
              <li key={i.variantId} style={{ '--piece': i.color } as CSSProperties}>
                <Link className="thumb" to={`/produto/${i.slug}`} tabIndex={-1} aria-hidden="true"><Illustration kind={i.illustration} color={i.color} /></Link>
                <div><Link to={`/produto/${i.slug}`}>{i.name}</Link><small>Tamanho {i.size}</small></div>
                <span className="amount">{money(i.priceCents * i.quantity)}</span>
                <div className="stepper">
                  <button disabled={sending} onClick={() => setQuantity(i.variantId, i.quantity - 1)} aria-label={i.quantity === 1 ? `Remover ${i.name}` : `Diminuir ${i.name}`}>−</button>
                  <output aria-label={`Quantidade de ${i.name}`}>{i.quantity}</output>
                  <button disabled={sending || i.quantity >= Math.min(MAX_PER_ITEM, i.stock)} onClick={() => setQuantity(i.variantId, i.quantity + 1)} aria-label={`Aumentar ${i.name}`}>+</button>
                </div>
              </li>
            ))}
          </ul>
          <dl className="totals">
            <div><dt>Peças</dt><dd>{money(total(items))}</dd></div>
            <div><dt>Entrega</dt><dd>{chosen ? money(chosen.priceCents) : 'Informe o CEP'}</dd></div>
            <div className="total"><dt>{chosen ? 'Total' : 'Subtotal'}</dt><dd>{money(amount)}</dd></div>
          </dl>
        </section>
        <form ref={form} onSubmit={submit} noValidate>
          {user === null && <p>Comprando sem conta. <Link to="/entrar?voltar=/sacola">Entre</Link> para guardar o pedido no seu histórico.</p>}
          <fieldset disabled={sending}>
            <legend>Seus dados</legend>
            {FIELDS.slice(0, 3).map(field)}
          </fieldset>
          <fieldset disabled={sending}>
            <legend>Entrega</legend>
            {FIELDS.slice(3).map(field)}
          </fieldset>
          <fieldset disabled={sending} className="delivery">
            <legend>Frete</legend>
            {quote.options?.map((o) => (
              <label key={o.service}>
                <input type="radio" name="delivery" checked={chosen === o} onChange={() => setDelivery(o.service)} />
                <span>{o.service === 'express' ? 'Expressa' : 'Econômica'}<small>{o.source === 'melhor-envio' && `${o.name} dos Correios, `}{o.source === 'melhor-envio' ? 'até' : 'Até'} {o.days} {o.days === 1 ? 'dia útil' : 'dias úteis'}</small></span>
                <strong>{money(o.priceCents)}</strong>
              </label>
            ))}
            {chosen?.source === 'estimate' && <p className="hint">Valores estimados.</p>}
            {quote.error && <Failure message={quote.error.message} retry={quote.retry} />}
            {!quote.options && !quote.error && <p className="hint">{zip.length === 8 ? 'Calculando o frete…' : 'Informe o CEP para ver as opções.'}</p>}
          </fieldset>
          {failure && <div className="notice error" role="alert"><p>{failure}</p></div>}
          <div className="pay">
            <button className="button" disabled={sending}>
              {sending ? 'Gerando o Pix…' : chosen ? `Pagar ${money(amount)} com Pix` : 'Pagar com Pix'}
            </button>
            <p className="hint">Ambiente de testes: nenhum valor é cobrado. Use dados fictícios.</p>
          </div>
        </form>
      </div>
    </div>
  );
}
