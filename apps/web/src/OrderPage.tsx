import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router';
import { api, ApiError, money, type Order, type PaymentMethod } from './api';
import { useAccount } from './account';
import { formatZip } from './format';
import { describeOrder } from './order-status';
import { inSentence, PaymentMethods } from './PaymentMethods';
import { ShippingPanel } from './ShippingPanel';
import { Transactions } from './Transactions';
import { Failure, Loading, useLoad, useTitle } from './ui';

export function OrderPage() {
  const { id = '' } = useParams();
  const { user } = useAccount();
  // Ao sair da conta, começa do zero: o pedido não pode continuar na tela nem na memória.
  return <OrderDetail key={`${id} ${user === null}`} id={id} />;
}

function OrderDetail({ id }: { id: string }) {
  useTitle('Seu pedido');
  const { user } = useAccount();
  const accountCreated = Boolean(useLocation().state?.accountCreated);
  const { data: config } = useLoad(api.config, 'config');
  const [order, setOrder] = useState<Order>();
  const [error, setError] = useState<ApiError>();
  const [busy, setBusy] = useState(false);
  const [picked, setPicked] = useState<PaymentMethod>();
  const [cancelling, setCancelling] = useState(false);
  const [copied, setCopied] = useState('');

  const refresh = useCallback(
    () => api.order(id).then((o) => { setOrder(o); setError(undefined); }, (e: ApiError) => {
      // A sessão terminou em outra aba ou venceu.
      if (e.status === 404) setOrder(undefined);
      setError(e);
    }),
    [id],
  );
  useEffect(() => void refresh(), [refresh]);

  // Acompanha o pagamento enquanto ele puder mudar.
  const open = order?.status === 'awaiting_payment';
  useEffect(() => {
    if (!open || busy) return;
    const timer = setInterval(refresh, 4000);
    return () => clearInterval(timer);
  }, [open, busy, refresh]);

  // No celular, os botões ficam bem abaixo do título: ao mudar a situação, volta para onde ela é dita.
  const title = order && describeOrder(order).title;
  const lastTitle = useRef(title);
  useEffect(() => {
    if (lastTitle.current && lastTitle.current !== title) window.scrollTo(0, 0);
    lastTitle.current = title;
  }, [title]);

  async function run(action: () => Promise<Order>) {
    setBusy(true);
    setError(undefined);
    try {
      setOrder(await action());
    } catch (e) {
      // Mostra o estado real antes do aviso: a ação pode ter falhado porque ele mudou.
      await refresh();
      setError(e as ApiError);
    } finally {
      setBusy(false);
    }
  }

  async function copy(code: string) {
    try {
      await navigator.clipboard.writeText(code);
      setCopied('Código copiado.');
    } catch {
      setCopied('Não deu para copiar. Selecione o código e copie manualmente.');
    }
  }

  if (!order) {
    if (error?.status === 404 || error?.status === 422)
      return <div className="wrap page notice"><h1>Pedido não encontrado</h1><p>Confira o link. Se o pedido foi feito com uma conta, <Link to={`/entrar?voltar=/pedido/${id}`}>entre nela</Link> para vê-lo.</p></div>;
    return <div className="wrap page">{error ? <Failure message={error.message} retry={refresh} /> : <Loading label="Carregando o pedido…" />}</div>;
  }

  const status = describeOrder(order);
  // Ao tentar de novo, começa pelo meio da última vez.
  const method = picked ?? order.payment?.method ?? 'pix';
  const pending = open && order.payment?.status === 'pending';
  return (
    <div className="wrap page order">
      <section className={`status ${status.tone}`}>
        <Progress order={order} />
        <div role="status">
          <h1>{status.title}</h1>
          <p>{status.text}</p>
        </div>
        {accountCreated && user && (
          <p className="welcome"><strong>Sua conta foi criada e você já entrou nela.</strong> <Link to="/pedidos">Ver meus pedidos</Link></p>
        )}
        {order.fulfillment?.trackingCode && <p>Código de rastreio: <strong className="code">{order.fulfillment.trackingCode}</strong></p>}
        {user?.role === 'admin' && <ShippingPanel key={order.fulfillment?.status} order={order} onChange={setOrder} />}
        {pending && order.payment?.pixCode && (
          <div className="pix">
            <label htmlFor="pix">Pix copia e cola</label>
            <div>
              <input id="pix" readOnly value={order.payment.pixCode} onFocus={(e) => e.target.select()} />
              <button className="button" onClick={() => copy(order.payment!.pixCode!)}>Copiar código</button>
            </div>
            <p className="hint" role="status">{copied || `Válido até ${new Date(order.expiresAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}.`}</p>
          </div>
        )}
        {error && <Failure message={error.message} />}
        {status.canPay && <PaymentMethods value={method} onChange={setPicked} disabled={busy} />}
        <div className="actions">
          {status.canPay && <button className="button" disabled={busy} onClick={() => run(() => api.pay(id, method))}>{busy ? 'Gerando o pagamento…' : method === 'pix' ? 'Gerar novo Pix' : `Pagar com ${inSentence(method)}`}</button>}
          {open && !cancelling && <button className="button secondary" disabled={busy} onClick={() => setCancelling(true)}>Cancelar pedido</button>}
          {!open && <Link className="button secondary" to="/">Voltar à loja</Link>}
        </div>
        {open && cancelling && (
          <div className="notice error" role="group" aria-label="Confirmar cancelamento">
            <p>Cancelar o pedido? As peças deixam de ficar reservadas para você.</p>
            <div className="actions">
              <button className="button" autoFocus disabled={busy} onClick={() => setCancelling(false)}>Manter pedido</button>
              <button className="button secondary" disabled={busy} onClick={() => run(() => api.cancel(id)).finally(() => setCancelling(false))}>Sim, cancelar</button>
            </div>
          </div>
        )}
        {pending && config?.simulationEnabled && (
          <aside className="simulator" aria-label="Simulador de testes">
            <p><strong>Simulador de testes.</strong> {order.payment?.method === 'pix' ? 'Este Pix não é pagável.' : 'Nada é cobrado.'} Escolha a resposta do banco ({config.gateway === 'juntosefaz' ? 'staging Juntos Se Faz' : 'sandbox local, não oficial'}):</p>
            <div className="actions">
              <button className="button secondary" disabled={busy} onClick={() => run(() => api.simulate(id, 'approve'))}>Aprovar</button>
              <button className="button secondary" disabled={busy} onClick={() => run(() => api.simulate(id, 'decline'))}>Recusar</button>
            </div>
          </aside>
        )}
        <Transactions orderId={id} version={`${order.payment?.id}|${order.payment?.status}`} />
      </section>
      <section className="summary" aria-label="Resumo do pedido">
        <h2>Pedido {order.id.slice(0, 8)}</h2>
        <p className="hint">{order.customerEmail}</p>
        <ul>
          {order.items.map((i) => (
            <li key={i.productName + i.size}>
              <div>{i.productName}<small>Tamanho {i.size}, {i.quantity} un.</small></div>
              <span>{money(i.unitPriceCents * i.quantity)}</span>
            </li>
          ))}
        </ul>
        <dl className="totals">
          <div><dt>Entrega{order.delivery.service && ` ${order.delivery.service === 'express' ? 'expressa' : 'econômica'}`}</dt><dd>{order.delivery.priceCents ? money(order.delivery.priceCents) : 'Grátis'}</dd></div>
          <div className="total"><dt>Total</dt><dd>{money(order.totalCents)}</dd></div>
        </dl>
        {!!order.delivery.days && <p className="hint">Prazo: até {order.delivery.days} {order.delivery.days === 1 ? 'dia útil' : 'dias úteis'} após o pagamento.</p>}
        {order.recipient && <Recipient {...order.recipient} />}
      </section>
    </div>
  );
}

function Progress({ order }: { order: Order }) {
  if (order.status === 'cancelled' || order.status === 'expired') return null;
  // Até pagar, mostra o caminho do pagamento; depois, o da entrega.
  const paid = order.status === 'paid';
  const steps = paid ? ['Pago', 'Enviado', 'Entregue'] : ['Reservado', 'Pagamento gerado', 'Pago'];
  const current = paid
    ? { preparing: 1, shipped: 2, delivered: 3 }[order.fulfillment?.status ?? 'preparing']
    : order.payment?.status === 'pending' ? 2 : 1;
  return (
    <ol className="progress" aria-label="Andamento do pedido">
      {steps.map((label, i) => (
        <li key={label} className={i < current ? 'done' : ''} aria-current={i === current - 1 ? 'step' : undefined}>{label}</li>
      ))}
    </ol>
  );
}

function Recipient({ name, address: a }: NonNullable<Order['recipient']>) {
  return (
    <address className="recipient">
      <strong>Entregar para {name}</strong>
      <span>{a.street}, {a.number}{a.complement && `, ${a.complement}`}</span>
      {a.district && <span>{a.district}</span>}
      <span>{a.city}, {a.state}, CEP {formatZip(a.zip)}</span>
    </address>
  );
}
