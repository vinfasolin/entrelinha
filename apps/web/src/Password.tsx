import { useState } from 'react';
import { Field } from './Field';
import { PASSWORD_RULES } from './password-rules';

interface Props { name: string; label?: string; value: string; onChange: (value: string) => void; error?: string; /** Mostra os requisitos de uma senha nova. */ creating: boolean }

export function PasswordField({ name, label = 'Senha', value, onChange, error, creating }: Props) {
  const [visible, setVisible] = useState(false);
  return (
    <>
      <Field
        name={name} label={label} type={visible ? 'text' : 'password'} error={error}
        autoComplete={creating ? 'new-password' : 'current-password'}
        value={value} onChange={(e) => onChange(e.target.value)}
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
              const met = test(value);
              return <li key={label} className={met ? 'met' : undefined}><span aria-hidden="true">{met ? '✓' : '○'}</span> {label}{met && <span className="sr-only"> (cumprido)</span>}</li>;
            })}
          </ul>
        </div>
      )}
    </>
  );
}

const Eye = ({ crossed }: { crossed: boolean }) => (
  <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12Z" />
    <circle cx="12" cy="12" r="3" />
    {crossed && <path d="M4 4l16 16" />}
  </svg>
);
