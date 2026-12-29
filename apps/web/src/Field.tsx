import type { InputHTMLAttributes, SelectHTMLAttributes } from 'react';

interface Props extends Omit<InputHTMLAttributes<HTMLInputElement>, 'onChange'> {
  onChange?: (event: { target: { value: string } }) => void;
  name: string;
  label: string;
  error?: string;
  hint?: string;
  /** Id de outro texto que explica o campo. */
  describedBy?: string;
  /** Quando presente, o campo vira uma lista de escolha. */
  options?: string[];
}

export function Field({ name, label, error, hint, describedBy, options, ...input }: Props) {
  const described = [error && `${name}-erro`, hint && `${name}-dica`, describedBy].filter(Boolean).join(' ');
  const common = { id: name, name, 'aria-invalid': !!error, 'aria-describedby': described || undefined };
  return (
    <div className={`field ${name.replace('.', '-')}`}>
      <label htmlFor={name}>{label}</label>
      {options ? (
        <select {...(input as SelectHTMLAttributes<HTMLSelectElement>)} {...common}>
          <option value="">--</option>
          {options.map((o) => <option key={o}>{o}</option>)}
        </select>
      ) : <input {...input} {...common} />}
      {hint && !error && <p id={`${name}-dica`} className="hint" role="status">{hint}</p>}
      {error && <p id={`${name}-erro`} className="field-error">{error}</p>}
    </div>
  );
}
