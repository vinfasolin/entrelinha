import { useId, useState } from 'react';
import type { SavedAddress } from './api';
import { ADDRESS_FIELDS, STATES, type AddressValues, type Errors } from './checkout-form';
import { Field } from './Field';
import { formatZip } from './format';
import { useAddress } from './useDelivery';

interface Props {
  values: AddressValues;
  errors: Errors;
  update: (changes: Partial<AddressValues>) => void;
  /** CEP que já veio com o endereço: não precisa ser buscado de novo. */
  knownZip?: string;
}

/** O endereço preenchido pelo CEP. Usado na compra e na página de endereços. */
export function AddressFields({ values, errors, update, knownZip }: Props) {
  const zip = values['shipping.zip'].replace(/\D/g, '');
  const message = useAddress(zip === knownZip ? '' : zip, (a) => update({
    'shipping.city': a.city, 'shipping.state': a.state,
    // CEP geral de cidade vem sem rua nem bairro: mantém o que a pessoa digitou.
    ...(a.street && { 'shipping.street': a.street }), ...(a.district && { 'shipping.district': a.district }),
  }));
  return ADDRESS_FIELDS.map(({ path, ...input }) => (
    <Field
      key={path} {...input} name={path} value={values[path]} error={errors[path]}
      hint={path === 'shipping.zip' ? message : undefined}
      options={path === 'shipping.state' ? STATES : undefined}
      onChange={(e) => update({ [path]: path === 'shipping.zip' ? formatZip(e.target.value) : e.target.value })}
    />
  ));
}

const SUGGESTIONS = ['Casa', 'Trabalho'];

/** Casa, Trabalho ou um nome à escolha. */
export function LabelField({ value, onChange, error }: { value: string; onChange: (value: string) => void; error?: string }) {
  const group = useId();
  // Escolha à parte do texto: quem digita "Casa da praia" passa por "Casa" no caminho.
  const [custom, setCustom] = useState(!SUGGESTIONS.includes(value));
  return (
    <div className="label-field">
      <div className="chips" role="radiogroup" aria-label="Nome do endereço">
        {SUGGESTIONS.map((name) => (
          <label key={name}><input type="radio" name={group} checked={!custom && value === name} onChange={() => { setCustom(false); onChange(name); }} /><span>{name}</span></label>
        ))}
        <label><input type="radio" name={group} checked={custom} onChange={() => { setCustom(true); onChange(''); }} /><span>Outro</span></label>
      </div>
      {custom && <Field name="label" label="Como quer chamar este endereço?" placeholder="Casa da praia" maxLength={30} value={value} error={error} onChange={(e) => onChange(e.target.value)} />}
    </div>
  );
}

export const AddressLines = ({ address: a }: { address: SavedAddress }) => (
  <>{a.street}, {a.number}{a.complement && `, ${a.complement}`}<br />{a.district}, {a.city}, {a.state}<br />CEP {formatZip(a.zip)}</>
);
