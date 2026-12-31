import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import { useAccount } from './account';
import { AddressFields, AddressLines, LabelField } from './AddressFields';
import { api, ApiError, money, type PaymentMethod, type SavedAddress } from './api';
import { BagItems, DeliveryOptions, pick, Totals } from './Bag';
import { total, useCart } from './cart';
import { ADDRESS_FIELDS, CUSTOMER_FIELDS, EMPTY, FIELDS, focusFirst, fromSaved, toPayload, validate, type AddressValues, type Errors, type Values } from './checkout-form';
import { Field } from './Field';
import { formatPhone, formatZip } from './format';
import { PasswordField } from './Password';
import { PASSWORD_RULES } from './password-rules';
import { inSentence, PaymentMethods } from './PaymentMethods';
import { Loading, useTitle } from './ui';
import { useQuote } from './useDelivery';

const ORDER = [...CUSTOMER_FIELDS.map((f) => f.path), 'customer.password', 'label', ...FIELDS.slice(CUSTOMER_FIELDS.length).map((f) => f.path)];
const NEW = 'novo';
const EMPTY_ADDRESS = Object.fromEntries(ADDRESS_FIELDS.map((f) => [f.path, ''])) as AddressValues;

export function Checkout() {
  useTitle('Sacola');
  const { items, clear, delivery, setDelivery } = useCart();
  const { user, setUser } = useAccount();
  const navigate = useNavigate();
  const form = useRef<HTMLFormElement>(null);
  // Repetir o mesmo envio reaproveita a chave; mudar os dados gera outra.
  const attempt = useRef({ body: '', key: '' });
  const justCreated = useRef(false);
  const [typed, setTyped] = useState<Values>(() => ({ ...EMPTY, 'shipping.zip': formatZip(delivery.zip) }));
  const [password, setPassword] = useState('');
  /** Quem não entrou cria a conta aqui mesmo, ou entra na que já tem. */
  const [hasAccount, setHasAccount] = useState(false);
  const [book, setBook] = useState<SavedAddress[]>();
  const [choice, setChoice] = useState(NEW);
  const [keep, setKeep] = useState(true);
  const [label, setLabel] = useState('Casa');
  const [method, setMethod] = useState<PaymentMethod>('pix');
  const [errors, setErrors] = useState<Errors>({});
  const [failure, setFailure] = useState('');
  const [sending, setSending] = useState(false);

  const saved = book?.find((a) => a.id === choice);
  const values = saved ? { ...typed, ...fromSaved(saved) } : typed;
  const zip = values['shipping.zip'].replace(/\D/g, '');
  const quote = useQuote(zip, items);
  const chosen = pick(quote, delivery.service);
  const amount = total(items) + (chosen?.priceCents ?? 0);

  function update(changes: Partial<Values>) {
    setTyped((v) => ({ ...v, ...changes }));
    setErrors((e) => ({ ...e, ...Object.fromEntries(Object.keys(changes).map((k) => [k, undefined])) }));
    if (changes['shipping.zip'] !== undefined) setDelivery({ zip: changes['shipping.zip'].replace(/\D/g, '') });
  }
  function choose(id: string, all = book) {
    setChoice(id);
    setErrors({});
    setDelivery({ zip: (all?.find((a) => a.id === id)?.zip ?? typed['shipping.zip']).replace(/\D/g, '') });
  }

  const email = user?.email;
  useEffect(() => {
    setBook(undefined);
    setChoice(NEW);
    if (!user) return;
    // Aproveita os dados da conta sem apagar o que já foi digitado.
    setTyped((v) => ({
      ...v, 'customer.name': v['customer.name'] || user.name, 'customer.email': v['customer.email'] || user.email,
      'customer.phone': v['customer.phone'] || formatPhone(user.phone ?? ''),
    }));
    let active = true;
    api.addresses().then((all) => {
      if (!active) return;
      setBook(all);
      // O do CEP já consultado na loja; senão, o que a pessoa começou a digitar; senão, o padrão.
      const match = all.find((a) => a.zip === delivery.zip) ?? (typed['shipping.number'] ? undefined : all[0]);
      if (!match) return;
      choose(match.id, all);
      // "Outro endereço" começa em branco, não com o CEP do que já está salvo.
      setTyped((v) => (v['shipping.zip'].replace(/\D/g, '') === match.zip ? { ...v, ...EMPTY_ADDRESS } : v));
    }, () => active && setBook([])); // Sem a lista, o formulário ainda resolve.
    return () => { active = false; };
  }, [email]);

  function showErrors(found: Errors) {
    setErrors(found);
    focusFirst(form.current, ORDER, found);
  }
  function identify(existing: boolean) {
    setHasAccount(existing);
    setErrors({});
    setFailure('');
  }
  function fail(error: unknown) {
    if (!(error instanceof ApiError)) return setFailure('Algo deu errado. Tente de novo.');
    if (error.fields.length) showErrors(Object.fromEntries(error.fields.map((f) => [f.path, f.message])));
    if (error.code === 'shipping_changed') quote.retry();
    if (error.code === 'unauthenticated') {
      setUser(null);
      identify(true);
      return setFailure('Sua sessão terminou. Entre de novo para pagar.');
    }
    if (error.code === 'email_taken') {
      identify(true);
      return setFailure('Já existe uma conta com este e-mail. Entre com a sua senha para continuar.');
    }
    setFailure(error.message);
  }
  /** Os erros de conta chegam como `email`; no formulário, o campo é `customer.email`. */
  const account = (work: Promise<NonNullable<typeof user>>) => work.catch((e: ApiError) => {
    throw new ApiError(e.status, e.message, e.fields?.map((f) => ({ ...f, path: `customer.${f.path}` })), e.code);
  });

  async function signIn() {
    setSending(true);
    try {
      setUser(await account(api.login({ email: typed['customer.email'], password })));
      setPassword('');
    } catch (error) {
      fail(error);
    } finally {
      setSending(false);
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (sending) return;
    setFailure('');
    if (!user && hasAccount) return signIn();
    const found = validate(values);
    if (!user && !PASSWORD_RULES.every(([, test]) => test(password))) found['customer.password'] = password ? 'A senha ainda não cumpre todos os requisitos.' : 'Crie uma senha para sua conta.';
    const naming = !!book?.length && !saved && keep;
    if (naming && !label.trim()) found.label = 'Dê um nome ao endereço.';
    showErrors(found);
    if (Object.keys(found).length) return;
    // A pessoa precisa ver o valor do frete antes de pagar.
    if (!chosen) return setFailure('Aguarde o cálculo do frete para continuar.');

    const payload = toPayload(values, items.map(({ variantId, quantity }) => ({ variantId, quantity })), chosen);
    const body = JSON.stringify(payload);
    if (attempt.current.body !== body) attempt.current = { body, key: crypto.randomUUID() };
    setSending(true);
    try {
      let owner = user;
      if (!owner) {
        const { name, email } = payload.customer;
        owner = await account(api.register({ name, email, password }));
        setUser(owner);
        justCreated.current = true;
        setPassword('');
      }
      if (naming) {
        const added = await api.saveAddress({ label, ...payload.shipping });
        // Se o pedido falhar, repetir não salva o endereço outra vez.
        setBook((all) => [...(all ?? []), added]);
        setChoice(added.id);
      }
      const order = await api.createOrder(payload, attempt.current.key);
      // Se o pagamento falhar aqui, o pedido já existe e a próxima tela permite repetir.
      await api.pay(order.id, method).catch(() => undefined);
      setUser({ ...owner, phone: payload.customer.phone.replace(/\D/g, '') });
      await navigate(`/pedido/${order.id}`, { state: { accountCreated: justCreated.current } });
      clear();
    } catch (error) {
      setSending(false);
      fail(error);
    }
  }

  if (!items.length)
    return <div className="wrap page notice"><h1>Sua sacola está vazia</h1><p><Link className="button" to="/">Escolher uma peça</Link></p></div>;

  const customerField = ({ path, ...input }: (typeof CUSTOMER_FIELDS)[number]) => (
    <Field
      key={path} {...input} name={path} value={typed[path]} error={errors[path]}
      onChange={(e) => update({ [path]: path === 'customer.phone' ? formatPhone(e.target.value) : e.target.value })}
    />
  );
  const passwordField = (
    <PasswordField
      name="customer.password" value={password} creating={!hasAccount} error={errors['customer.password']}
      onChange={(value) => { setPassword(value); setErrors({ ...errors, 'customer.password': undefined }); }}
    />
  );
  const problem = failure && <div className="notice error" role="alert"><p>{failure}</p></div>;

  return (
    <div className="wrap page">
      <h1>Sacola</h1>
      <div className="checkout">
        <section className="summary" aria-label="Resumo da sacola">
          <BagItems disabled={sending} />
          <Totals chosen={chosen} />
        </section>
        {/* O formulário depende de a pessoa já ter entrado: espera saber, para não trocar na frente dela. */}
        {user === undefined ? <Loading label="Carregando sua conta…" /> : <form ref={form} onSubmit={submit} noValidate>
          {user === null && hasAccount ? (
            <>
              <fieldset disabled={sending} className="fields">
                <legend>Entre na sua conta</legend>
                <p className="wide">Primeira compra? <button type="button" className="link" onClick={() => identify(false)}>Criar uma conta</button></p>
                {customerField(CUSTOMER_FIELDS[1])}
                {passwordField}
              </fieldset>
              {problem}
              <div className="pay"><button className="button" disabled={sending}>Entrar e continuar</button></div>
            </>
          ) : (
            <>
              <fieldset disabled={sending} className="fields">
                <legend>{user === null ? 'Crie sua conta' : 'Seus dados'}</legend>
                {user === null && <p className="wide">Sua conta é criada junto com o pedido, para você acompanhar a entrega. Já tem uma? <button type="button" className="link" onClick={() => identify(true)}>Entrar</button></p>}
                {CUSTOMER_FIELDS.map(customerField)}
                {user === null && passwordField}
              </fieldset>
              <fieldset disabled={sending} className="fields">
                <legend>Entrega</legend>
                {user && !book && !sending ? <Loading label="Carregando seus endereços…" /> : (
                  <>
                    {!!book?.length && (
                      <div className="wide saved" role="radiogroup" aria-label="Endereço de entrega">
                        {book.map((a) => (
                          <label key={a.id} className="option">
                            <input type="radio" name="endereco" checked={choice === a.id} onChange={() => choose(a.id)} />
                            <span><b>{a.label}</b>{a.isDefault && <span className="tag paid">Padrão</span>}<small><AddressLines address={a} /></small></span>
                          </label>
                        ))}
                        <label className="option">
                          <input type="radio" name="endereco" checked={!saved} onChange={() => choose(NEW)} />
                          <span><b>Outro endereço</b></span>
                        </label>
                      </div>
                    )}
                    {!saved && <AddressFields values={typed} errors={errors} update={update} />}
                    {!saved && !!book?.length && (
                      <div className="wide saved">
                        <label className="check"><input type="checkbox" checked={keep} onChange={(e) => setKeep(e.target.checked)} />Salvar este endereço na minha conta</label>
                        {keep && <LabelField value={label} error={errors.label} onChange={(v) => { setLabel(v); setErrors({ ...errors, label: undefined }); }} />}
                      </div>
                    )}
                    {!book?.length && <p className="hint wide">Este endereço fica salvo na sua conta como padrão. Depois você pode mudar ou adicionar outros.</p>}
                  </>
                )}
              </fieldset>
              <fieldset disabled={sending} className="delivery">
                <legend>Frete</legend>
                <DeliveryOptions zip={zip} quote={quote} />
              </fieldset>
              <PaymentMethods value={method} onChange={setMethod} disabled={sending} />
              {problem}
              <div className="pay">
                <button className="button" disabled={sending}>
                  {sending ? 'Gerando o pagamento…' : `Pagar ${chosen ? `${money(amount)} ` : ''}com ${inSentence(method)}`}
                </button>
                <p className="hint">Ambiente de testes: nenhum valor é cobrado. Use dados fictícios.</p>
              </div>
            </>
          )}
        </form>}
      </div>
    </div>
  );
}
