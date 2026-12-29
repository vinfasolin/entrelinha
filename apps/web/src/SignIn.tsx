import { useRef, useState, type FormEvent } from 'react';
import { Navigate, useNavigate, useSearchParams } from 'react-router';
import { useAccount } from './account';
import { api, ApiError } from './api';
import { Field } from './Field';
import { PASSWORD_RULES } from './password-rules';
import { useTitle } from './ui';

/** Só aceita caminhos internos, para o link de login não levar a outro site. */
export const safePath = (path: string | null) => (path && /^\/(?![/\\])/.test(path) ? path : '/pedidos');

export function SignIn() {
  const [params] = useSearchParams();
  const target = safePath(params.get('voltar'));
  const { user, setUser } = useAccount();
  const navigate = useNavigate();
  const form = useRef<HTMLFormElement>(null);
  const [creating, setCreating] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState('');
  const [sending, setSending] = useState(false);
  const [password, setPassword] = useState('');
  const [visible, setVisible] = useState(false);
  useTitle(creating ? 'Criar conta' : 'Entrar');

  if (user && !sending) return <Navigate to={target} replace />;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending) return;
    const data = Object.fromEntries(new FormData(event.currentTarget)) as Record<string, string>;
    setSending(true);
    setErrors({});
    setFailure('');
    try {
      const input = { name: data.name ?? '', email: data.email ?? '', password: data.password ?? '' };
      setUser(await (creating ? api.register(input) : api.login(input)));
      await navigate(target, { replace: true });
    } catch (e) {
      const error = e as ApiError;
      setSending(false);
      if (error.fields?.length) {
        setErrors(Object.fromEntries(error.fields.map((f) => [f.path, f.message])));
        (form.current?.elements.namedItem(error.fields[0]!.path) as HTMLInputElement | null)?.focus();
      } else setFailure(error.message);
    }
  }

  return (
    <div className="wrap page"><div className="narrow">
      <h1>{creating ? 'Criar conta' : 'Entrar'}</h1>
      <p>{creating ? 'Com uma conta, seus pedidos ficam guardados em um só lugar.' : 'Acompanhe seus pedidos e pagamentos.'}</p>
      <form ref={form} onSubmit={submit} noValidate>
        {creating && <Field name="name" label="Nome completo" autoComplete="name" error={errors.name} />}
        <Field name="email" label="E-mail" type="email" autoComplete="email" error={errors.email} />
        <Field
          name="password" label="Senha" type={visible ? 'text' : 'password'} error={errors.password}
          autoComplete={creating ? 'new-password' : 'current-password'}
          value={password} onChange={(e) => setPassword(e.target.value)}
          describedBy={creating ? 'senha-regras' : undefined}
          action={
            <button type="button" onClick={() => setVisible(!visible)} title={visible ? 'Ocultar senha' : 'Mostrar senha'}>
              <Eye crossed={visible} /><span className="sr-only">{visible ? 'Ocultar senha' : 'Mostrar senha'}</span>
            </button>
          }
        />
        {creating && (
          <div id="senha-regras" className="rules">
            <p>A senha precisa ter:</p>
            <ul>
              {PASSWORD_RULES.map(([label, test]) => {
                const met = test(password);
                return <li key={label} className={met ? 'met' : undefined}><span aria-hidden="true">{met ? '✓' : '○'}</span> {label}{met && <span className="sr-only"> (cumprido)</span>}</li>;
              })}
            </ul>
          </div>
        )}
        {failure && <div className="notice error" role="alert"><p>{failure}</p></div>}
        <button className="button" disabled={sending}>{creating ? 'Criar conta' : 'Entrar'}</button>
      </form>
      <button className="link" onClick={() => { setCreating(!creating); setErrors({}); setFailure(''); }}>
        {creating ? 'Já tenho conta' : 'Criar uma conta'}
      </button>
    </div></div>
  );
}

const Eye = ({ crossed }: { crossed: boolean }) => (
  <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12Z" />
    <circle cx="12" cy="12" r="3" />
    {crossed && <path d="M4 4l16 16" />}
  </svg>
);
