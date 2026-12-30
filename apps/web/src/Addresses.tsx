import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, Navigate } from 'react-router';
import { useAccount } from './account';
import { AddressFields, AddressLines, LabelField } from './AddressFields';
import { api, ApiError, type SavedAddress } from './api';
import { ADDRESS_FIELDS, EMPTY, focusFirst, fromSaved, toShipping, validateAddress, type Errors } from './checkout-form';
import { Failure, Loading, useLoad, useTitle } from './ui';

export function Addresses() {
  useTitle('Meus endereços');
  const { user } = useAccount();
  if (user === undefined) return <div className="wrap page"><Loading label="Carregando sua conta…" /></div>;
  if (!user) return <Navigate to="/entrar?voltar=/enderecos" replace />;
  return <AddressList />;
}

function AddressList() {
  const { setUser } = useAccount();
  const { data, error, retry } = useLoad(api.addresses, 'addresses');
  // Mantém a lista na tela enquanto ela é recarregada.
  const last = useRef(data);
  if (data) last.current = data;
  const list = last.current;
  const [editing, setEditing] = useState<string>();
  const [removing, setRemoving] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState('');
  const [notice, setNotice] = useState('');
  const signedOut = error?.status === 401;
  useEffect(() => { if (signedOut) setUser(null); }, [signedOut, setUser]);

  async function run(action: Promise<unknown>, done: string) {
    setBusy(true);
    setFailure('');
    setNotice('');
    try {
      await action;
      setNotice(done);
    } catch (e) {
      if ((e as ApiError).status === 401) return setUser(null);
      setFailure((e as ApiError).message);
    } finally {
      setBusy(false);
      setRemoving(undefined);
    }
    retry();
  }
  const saved = () => { setEditing(undefined); setFailure(''); setNotice('Endereço salvo.'); retry(); };
  const open = (id?: string) => { setEditing(id); setRemoving(undefined); setNotice(''); setFailure(''); };

  return (
    <div className="wrap page">
      <div className="account"><p><Link to="/pedidos">Meus pedidos</Link></p></div>
      <div className="shelf-head">
        <h1>Meus endereços</h1>
        {list && editing !== 'new' && <button className="button" onClick={() => open('new')}>Novo endereço</button>}
      </div>
      <p className="hint" role="status">{notice}</p>
      {error && !signedOut && <Failure message={error.message} retry={retry} />}
      {failure && <Failure message={failure} />}
      {!list && !error && <Loading label="Carregando os endereços…" />}
      {editing === 'new' && <AddressForm onSaved={saved} onCancel={() => open()} />}
      {list?.length === 0 && editing !== 'new' && <p>Nenhum endereço ainda. O da sua primeira compra fica guardado aqui.</p>}
      <ul className="addresses">
        {list?.map((a) => (
          <li key={a.id}>
            {editing === a.id ? <AddressForm address={a} onSaved={saved} onCancel={() => open()} /> : (
              <>
                <h2>{a.label}{a.isDefault && <span className="tag paid">Padrão</span>}</h2>
                <address><AddressLines address={a} /></address>
                {removing === a.id ? (
                  <div className="notice error" role="group" aria-label={`Confirmar exclusão de ${a.label}`}>
                    <p>Excluir este endereço?</p>
                    <div className="actions">
                      <button className="button" autoFocus disabled={busy} onClick={() => setRemoving(undefined)}>Manter</button>
                      <button className="button secondary" disabled={busy} onClick={() => run(api.removeAddress(a.id), 'Endereço excluído.')}>Sim, excluir</button>
                    </div>
                  </div>
                ) : (
                  <div className="address-actions">
                    <button className="link" aria-label={`Editar ${a.label}`} onClick={() => open(a.id)}>Editar</button>
                    {!a.isDefault && <button className="link" aria-label={`Tornar padrão ${a.label}`} disabled={busy} onClick={() => run(api.makeDefault(a.id), `${a.label} agora é o endereço padrão.`)}>Tornar padrão</button>}
                    <button className="link" aria-label={`Excluir ${a.label}`} onClick={() => setRemoving(a.id)}>Excluir</button>
                  </div>
                )}
              </>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

function AddressForm({ address, onSaved, onCancel }: { address?: SavedAddress; onSaved: () => void; onCancel: () => void }) {
  const { setUser } = useAccount();
  const form = useRef<HTMLFormElement>(null);
  const [label, setLabel] = useState(address?.label ?? 'Casa');
  const [values, setValues] = useState(() => (address ? fromSaved(address) : EMPTY));
  const [errors, setErrors] = useState<Errors>({});
  const [failure, setFailure] = useState('');
  const [sending, setSending] = useState(false);
  const order = ['label', ...ADDRESS_FIELDS.map((f) => f.path)];

  function showErrors(found: Errors) {
    setErrors(found);
    focusFirst(form.current, order, found);
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (sending) return;
    setFailure('');
    const found = { ...validateAddress(values), ...(!label.trim() && { label: 'Dê um nome ao endereço.' }) };
    showErrors(found);
    if (Object.keys(found).length) return;
    setSending(true);
    try {
      await api.saveAddress({ label, ...toShipping(values) }, address?.id);
      onSaved();
    } catch (e) {
      const error = e as ApiError;
      setSending(false);
      if (error.status === 401) return setUser(null);
      if (error.fields?.length) showErrors(Object.fromEntries(error.fields.map((f) => [f.path === 'label' ? 'label' : `shipping.${f.path}`, f.message])));
      else setFailure(error.message);
    }
  }
  return (
    <form ref={form} className="address-form" onSubmit={submit} noValidate aria-label={address ? `Editar ${address.label}` : 'Novo endereço'}>
      <LabelField value={label} error={errors.label} onChange={(v) => { setLabel(v); setErrors({ ...errors, label: undefined }); }} />
      <fieldset className="fields" disabled={sending}>
        <legend className="sr-only">Endereço</legend>
        <AddressFields
          values={values} errors={errors} knownZip={address?.zip}
          update={(changes) => {
            setValues((v) => ({ ...v, ...changes }));
            setErrors((e) => ({ ...e, ...Object.fromEntries(Object.keys(changes).map((k) => [k, undefined])) }));
          }}
        />
      </fieldset>
      {failure && <div className="notice error" role="alert"><p>{failure}</p></div>}
      <div className="actions">
        <button className="button" disabled={sending}>{sending ? 'Salvando…' : 'Salvar endereço'}</button>
        <button type="button" className="button secondary" onClick={onCancel}>Cancelar</button>
      </div>
    </form>
  );
}
