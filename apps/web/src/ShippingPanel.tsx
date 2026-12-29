import { useState, type FormEvent } from 'react';
import { api, ApiError, type Order } from './api';
import { Field } from './Field';

/** Ações de envio, só para administradores. */
export function ShippingPanel({ order, onChange }: { order: Order; onChange: (order: Order) => void }) {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError>();
  const status = order.fulfillment?.status;
  if (status !== 'preparing' && status !== 'shipped') return null;

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      onChange(await api.ship(order.id, status === 'preparing' ? { status: 'shipped', trackingCode: code } : { status: 'delivered' }));
    } catch (e) {
      setError(e as ApiError);
    } finally {
      setBusy(false);
    }
  }

  const fieldError = error?.fields.find((f) => f.path === 'trackingCode')?.message;
  return (
    <form className="simulator" onSubmit={submit} noValidate aria-labelledby="envio">
      <h2 id="envio">Envio</h2>
      {status === 'preparing' && (
        <Field
          name="trackingCode" label="Código de rastreio (opcional)" autoComplete="off" value={code} maxLength={40}
          onChange={(e) => setCode(e.target.value)} error={fieldError}
        />
      )}
      {error && !fieldError && <p className="field-error" role="alert">{error.message}</p>}
      <div className="actions">
        <button className="button" disabled={busy}>{status === 'preparing' ? 'Marcar como enviado' : 'Marcar como entregue'}</button>
      </div>
    </form>
  );
}
