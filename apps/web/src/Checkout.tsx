import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import { useAccount } from './account';
import { api, ApiError, money } from './api';
import { BagItems, DeliveryOptions, pick, Totals } from './Bag';
import { total, useCart } from './cart';
import { EMPTY, FIELDS, STATES, toPayload, validate, type Errors, type Path } from './checkout-form';
import { Field } from './Field';
import { formatPhone, formatZip } from './format';
import { useTitle } from './ui';
import { useAddress, useQuote } from './useDelivery';

const FORMAT: Partial<Record<Path, (value: string) => string>> = { 'customer.phone': formatPhone, 'shipping.zip': formatZip };

export function Checkout() {
  useTitle('Sacola');
  const { items, clear, delivery, setDelivery } = useCart();
  const navigate = useNavigate();
  const form = useRef<HTMLFormElement>(null);
  // Repetir o mesmo envio reaproveita a chave; mudar os dados gera outra.
  const attempt = useRef({ body: '', key: '' });
  const [values, setValues] = useState(() => ({ ...EMPTY, 'shipping.zip': formatZip(delivery.zip) }));
  const [errors, setErrors] = useState<Errors>({});
  const [failure, setFailure] = useState('');
  const [sending, setSending] = useState(false);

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
  const chosen = pick(quote, delivery.service);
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
        if (path === 'shipping.zip') setDelivery({ zip: e.target.value.replace(/\D/g, '').slice(0, 8) });
        if (errors[path]) setErrors({ ...errors, [path]: undefined });
      }}
    />
  );

  return (
    <div className="wrap page">
      <h1>Sacola</h1>
      <div className="checkout">
        <section className="summary" aria-label="Resumo da sacola">
          <BagItems disabled={sending} />
          <Totals chosen={chosen} />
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
            <DeliveryOptions zip={zip} quote={quote} />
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
