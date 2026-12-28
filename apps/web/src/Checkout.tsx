import { useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import { api, ApiError, money } from './api';
import { MAX_PER_ITEM, total, useCart } from './cart';
import { EMPTY, FIELDS, toPayload, validate, type Errors, type Path } from './checkout-form';
import { useTitle } from './ui';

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
    return <div className="notice"><h1>Sua sacola está vazia</h1><p><Link to="/">Escolher uma peça</Link></p></div>;

  const field = ({ path, label, ...input }: (typeof FIELDS)[number]) => (
    <div key={path} className={`field ${path.replace('.', '-')}`}>
      <label htmlFor={path}>{label}</label>
      <input
        {...input} id={path} name={path} value={values[path as Path]}
        aria-invalid={!!errors[path]} aria-describedby={errors[path] ? `${path}-erro` : undefined}
        onChange={(e) => {
          setValues({ ...values, [path]: e.target.value });
          if (errors[path]) setErrors({ ...errors, [path]: undefined });
        }}
      />
      {errors[path] && <p id={`${path}-erro`} className="field-error">{errors[path]}</p>}
    </div>
  );

  return (
    <>
      <h1>Sacola</h1>
      <div className="checkout">
        <form ref={form} onSubmit={submit} noValidate>
          <fieldset disabled={sending}>
            <legend>Seus dados</legend>
            {FIELDS.slice(0, 3).map(field)}
          </fieldset>
          <fieldset disabled={sending}>
            <legend>Entrega</legend>
            {FIELDS.slice(3).map(field)}
          </fieldset>
          {failure && <div className="notice error" role="alert"><p>{failure}</p></div>}
          <button className="button" disabled={sending}>
            {sending ? 'Gerando o Pix…' : `Pagar ${money(total(items))} com Pix`}
          </button>
          <p className="hint">Ambiente de testes: nenhum valor é cobrado. Use dados fictícios.</p>
        </form>
        <section className="summary" aria-label="Resumo da sacola">
          <ul>
            {items.map((i) => (
              <li key={i.variantId}>
                <div><Link to={`/produto/${i.slug}`}>{i.name}</Link><small>Tamanho {i.size}</small></div>
                <span>{money(i.priceCents * i.quantity)}</span>
                <div className="stepper">
                  <button disabled={sending} onClick={() => setQuantity(i.variantId, i.quantity - 1)} aria-label={i.quantity === 1 ? `Remover ${i.name}` : `Diminuir ${i.name}`}>−</button>
                  <output aria-label={`Quantidade de ${i.name}`}>{i.quantity}</output>
                  <button disabled={sending || i.quantity >= Math.min(MAX_PER_ITEM, i.stock)} onClick={() => setQuantity(i.variantId, i.quantity + 1)} aria-label={`Aumentar ${i.name}`}>+</button>
                </div>
              </li>
            ))}
          </ul>
          <p className="total"><span>Total</span><strong>{money(total(items))}</strong></p>
          <p className="hint">Entrega grátis.</p>
        </section>
      </div>
    </>
  );
}
