import { useEffect, useState } from 'react';
import { Link, Navigate, useSearchParams } from 'react-router';
import { useAccount } from './account';
import { api, money, type Fulfillment, type Order } from './api';
import { Failure, Loading, useLoad, useTitle } from './ui';

const STATUS: Record<Order['status'] | Fulfillment, string> = {
  awaiting_payment: 'Aguardando pagamento',
  paid: 'Pago',
  preparing: 'Em preparação',
  shipped: 'Enviado',
  delivered: 'Entregue',
  cancelled: 'Cancelado',
  expired: 'Expirado',
};

export function History({ admin = false }: { admin?: boolean }) {
  const title = admin ? 'Todos os pedidos' : 'Meus pedidos';
  useTitle(title);
  const { user } = useAccount();
  if (user === undefined) return <div className="wrap page"><Loading label="Carregando sua conta…" /></div>;
  if (!user) return <Navigate to={`/entrar?voltar=${admin ? '/admin' : '/pedidos'}`} replace />;
  if (admin && user.role !== 'admin')
    return <div className="wrap page notice"><h1>Área restrita</h1><p>Esta página é só para administradores. <Link to="/pedidos">Ver meus pedidos</Link></p></div>;
  return <OrderList title={title} admin={admin} />;
}

function OrderList({ title, admin }: { title: string; admin: boolean }) {
  // Filtro e página ficam na URL: o botão voltar e links compartilhados funcionam.
  const [params, setParams] = useSearchParams();
  const { user, setUser } = useAccount();
  const [signOutFailed, setSignOutFailed] = useState(false);
  const status = params.get('status') ?? '';
  const page = Math.max(1, Number(params.get('pagina')) || 1);
  const { data, error, retry } = useLoad(() => api.history({ admin, status, page }), `${admin}|${status}|${page}`);
  const signedOut = error?.status === 401;
  useEffect(() => {
    // Sessão vencida: esquecer a conta leva ao login, que depois volta para cá.
    if (signedOut) setUser(null);
  }, [signedOut, setUser]);
  const pages = data ? Math.max(1, Math.ceil(data.pagination.total / data.pagination.pageSize)) : 1;
  const go = (next: { status?: string; page?: number }) => {
    const query = new URLSearchParams();
    const s = next.status ?? status;
    if (s) query.set('status', s);
    if ((next.page ?? 1) > 1) query.set('pagina', String(next.page));
    setParams(query);
  };

  async function signOut() {
    try {
      await api.logout();
      setUser(null);
    } catch {
      setSignOutFailed(true);
    }
  }

  return (
    <div className="wrap page">
      <div className="account">
        <p>{user?.name}</p>
        {user?.role === 'admin' && <Link to={admin ? '/pedidos' : '/admin'}>{admin ? 'Meus pedidos' : 'Todos os pedidos'}</Link>}
        <button className="link" onClick={signOut}>Sair</button>
        {signOutFailed && <p role="alert" className="field-error">Não foi possível sair. Tente de novo.</p>}
      </div>
      <div className="shelf-head">
        <h1>{title}</h1>
        <div className="select">
          <label htmlFor="status">Situação</label>
          <select id="status" value={status} onChange={(e) => go({ status: e.target.value })}>
            <option value="">Todas</option>
            {Object.entries(STATUS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </div>
      </div>
      {error && <Failure message={error.message} retry={retry} />}
      {!data && !error && <Loading label="Carregando os pedidos…" />}
      {data && !data.data.length && (
        <div className="notice">
          <p>{status || page > 1 ? 'Nenhum pedido com este filtro.' : 'Nenhum pedido ainda.'}</p>
          {status || page > 1 ? <button className="button secondary" onClick={() => go({ status: '' })}>Limpar filtro</button> : <Link className="button" to="/">Ver as peças</Link>}
        </div>
      )}
      <ul className="orders">
        {data?.data.map((o) => (
          <li key={o.id}>
            <Link to={`/pedido/${o.id}`}>
              <span>
                <strong>{o.firstItem}{o.itemCount > 1 && ` e mais ${o.itemCount - 1}`}</strong>
                <small>{new Date(o.createdAt).toLocaleString('pt-BR', { dateStyle: 'medium', timeStyle: 'short' })}{admin && `, ${o.customerName}`}</small>
              </span>
              <span className={`tag ${o.status}`}>{STATUS[o.fulfillment ?? o.status]}</span>
              <span>{money(o.totalCents)}</span>
            </Link>
          </li>
        ))}
      </ul>
      {pages > 1 && (
        <nav className="pager" aria-label="Páginas">
          <button className="button secondary" disabled={page <= 1} onClick={() => go({ page: page - 1 })}>Anterior</button>
          <span>Página {page} de {pages}</span>
          <button className="button secondary" disabled={page >= pages} onClick={() => go({ page: page + 1 })}>Próxima</button>
        </nav>
      )}
    </div>
  );
}
