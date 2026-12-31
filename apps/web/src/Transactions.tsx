import { api } from './api';
import { METHODS } from './PaymentMethods';
import { Failure, useLoad } from './ui';

const LABEL: Record<string, string> = {
  creating: 'Pagamento solicitado', pending: 'Pagamento gerado', approved: 'Pagamento aprovado', declined: 'Pagamento recusado',
  failed: 'Falha no pagamento', cancelled: 'Pagamento cancelado', expired: 'Prazo encerrado',
};

/** `version` muda junto com o pagamento e faz a lista recarregar. */
export function Transactions({ orderId, version }: { orderId: string; version: string }) {
  const { data, error, retry } = useLoad(() => api.transactions(orderId), `${orderId}|${version}`);
  if (error) return <Failure message="Não foi possível carregar o histórico do pagamento." retry={retry} />;
  if (!data?.length) return null;
  return (
    <section className="transactions" aria-labelledby="historico">
      <h2 id="historico">Histórico do pagamento</h2>
      {data.map((p, index) => (
        <div key={p.id}>
          {data.length > 1 && <h3>Tentativa {data.length - index}</h3>}
          <p className="hint">{METHODS[p.method].name}</p>
          <ol>
            {p.events.map((e) => (
              <li key={e.to}>
                <span>{LABEL[e.to] ?? e.to}</span>
                <time dateTime={e.createdAt}>{new Date(e.createdAt).toLocaleTimeString('pt-BR')}</time>
              </li>
            ))}
          </ol>
        </div>
      ))}
    </section>
  );
}
