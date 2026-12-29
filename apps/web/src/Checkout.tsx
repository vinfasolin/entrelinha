import { useEffect, useRef, useState, type CSSProperties, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import { useAccount } from './account';
import { api, ApiError, money } from './api';
import { MAX_PER_ITEM, total, useCart } from './cart';
import { EMPTY, FIELDS, STATES, toPayload, validate, type Errors, type Path } from './checkout-form';
import { Field } from './Field';
import { formatPhone, formatZip } from './format';
import { Illustration } from './Illustration';
import { useTitle } from './ui';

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

    const payload = toPayload(values, items.map(({ variantId, quantity }) => ({ variantId, quantity })));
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
      setFailure(error instanceof Error ? error.message : 'Algo deu errado. Tente de novo.');
    }
  }

  if (!items.length)
    return <div className="wrap page notice"><h1>Sua sacola está vazia</h1><p><Link className="button" to="/">Escolher uma peça</Link></p></div>;

  const field = ({ path, ...input }: (typeof FIELDS)[number]) => (
    <Field
      key={path} {...input} name={path} value={values[path]} error={errors[path]}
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
            <div><dt>Entrega</dt><dd>Grátis</dd></div>
            <div className="total"><dt>Total</dt><dd>{money(total(items))}</dd></div>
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
          {failure && <div className="notice error" role="alert"><p>{failure}</p></div>}
          <div className="pay">
            <button className="button" disabled={sending}>
              {sending ? 'Gerando o Pix…' : `Pagar ${money(total(items))} com Pix`}
            </button>
            <p className="hint">Ambiente de testes: nenhum valor é cobrado. Use dados fictícios.</p>
          </div>
        </form>
      </div>
    </div>
  );
}
