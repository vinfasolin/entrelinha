import { useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link, Navigate } from 'react-router';
import { useAccount } from './account';
import { api, ApiError } from './api';
import { Field } from './Field';
import { formatPhone } from './format';
import { PasswordField } from './Password';
import { Loading, useTitle } from './ui';

export function Profile() {
  useTitle('Meus dados');
  const { user } = useAccount();
  if (user === undefined) return <div className="wrap page"><Loading label="Carregando sua conta…" /></div>;
  if (!user) return <Navigate to="/entrar?voltar=/conta" replace />;
  return (
    <div className="wrap page">
      <div className="account"><p><Link to="/pedidos">Meus pedidos</Link></p><p><Link to="/enderecos">Meus endereços</Link></p></div>
      <h1>Meus dados</h1>
      <div className="profile">
        <Personal />
        <Email />
        <NewPassword />
      </div>
    </div>
  );
}

function Personal() {
  const { user, setUser } = useAccount();
  const [name, setName] = useState(user!.name);
  const [phone, setPhone] = useState(formatPhone(user!.phone ?? ''));
  return (
    <Section
      id="dados" title="Dados pessoais" button="Salvar dados" done="Dados salvos."
      send={async () => setUser(await api.updateProfile({ name, phone: phone.trim() || null }))}
    >
      {(errors) => (
        <>
          <Field name="dados.name" label="Nome completo" autoComplete="name" value={name} error={errors.name} onChange={(e) => setName(e.target.value)} />
          <Field
            name="dados.phone" label="Telefone com DDD (opcional)" type="tel" autoComplete="tel-national" placeholder="(11) 91234-5678"
            value={phone} error={errors.phone} onChange={(e) => setPhone(formatPhone(e.target.value))}
          />
        </>
      )}
    </Section>
  );
}

function Email() {
  const { user, setUser } = useAccount();
  const [email, setEmail] = useState(user!.email);
  const [password, setPassword] = useState('');
  return (
    <Section
      id="email" title="E-mail" button="Trocar e-mail" done="E-mail trocado. Use o novo para entrar."
      send={async () => {
        const changed = await api.changeEmail({ email, currentPassword: password });
        setUser(changed);
        setEmail(changed.email);
        setPassword('');
      }}
    >
      {(errors) => (
        <>
          <Field name="email.email" label="E-mail" type="email" autoComplete="email" value={email} error={errors.email} onChange={(e) => setEmail(e.target.value)} />
          <PasswordField name="email.currentPassword" label="Senha atual" value={password} onChange={setPassword} error={errors.currentPassword} creating={false} />
        </>
      )}
    </Section>
  );
}

function NewPassword() {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  return (
    <Section
      id="senha" title="Senha" button="Trocar senha" done="Senha trocada. Os outros aparelhos precisam entrar de novo."
      send={async () => {
        await api.changePassword({ currentPassword: current, newPassword: next });
        setCurrent('');
        setNext('');
      }}
    >
      {(errors) => (
        <>
          <PasswordField name="senha.currentPassword" label="Senha atual" value={current} onChange={setCurrent} error={errors.currentPassword} creating={false} />
          <PasswordField name="senha.newPassword" label="Nova senha" value={next} onChange={setNext} error={errors.newPassword} creating />
        </>
      )}
    </Section>
  );
}

interface SectionProps {
  id: string; title: string; button: string; done: string;
  send: () => Promise<void>;
  children: (errors: Record<string, string>) => ReactNode;
}

/** Cada parte é salva sozinha. Os campos se chamam `<id>.<campo da API>`. */
function Section({ id, title, button, done, send, children }: SectionProps) {
  const { setUser } = useAccount();
  const form = useRef<HTMLFormElement>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState('');
  const [saved, setSaved] = useState(false);
  const [sending, setSending] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (sending) return;
    setSending(true);
    setErrors({});
    setFailure('');
    setSaved(false);
    try {
      await send();
      setSaved(true);
    } catch (e) {
      const error = e as ApiError;
      if (error.status === 401) return setUser(null);
      if (error.fields?.length) {
        setErrors(Object.fromEntries(error.fields.map((f) => [f.path, f.message])));
        (form.current?.elements.namedItem(`${id}.${error.fields[0]!.path}`) as HTMLInputElement | null)?.focus();
      } else setFailure(error.message);
    } finally {
      setSending(false);
    }
  }
  return (
    <form ref={form} onSubmit={submit} onChange={() => setSaved(false)} noValidate aria-labelledby={`${id}-titulo`}>
      <h2 id={`${id}-titulo`}>{title}</h2>
      {children(errors)}
      {failure && <div className="notice error" role="alert"><p>{failure}</p></div>}
      <button className="button" disabled={sending}>{sending ? 'Salvando…' : button}</button>
      <p className="saved-notice" role="status">{saved && done}</p>
    </form>
  );
}
