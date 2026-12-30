import type { OrderPayload, SavedAddress, ShippingOption } from './api';
import { formatZip } from './format';

export const CUSTOMER_FIELDS = [
  { path: 'customer.name', label: 'Nome completo', autoComplete: 'name' },
  { path: 'customer.email', label: 'E-mail', autoComplete: 'email', type: 'email' },
  { path: 'customer.phone', label: 'Telefone com DDD', autoComplete: 'tel-national', type: 'tel', placeholder: '(11) 91234-5678' },
] as const;
export const ADDRESS_FIELDS = [
  { path: 'shipping.zip', label: 'CEP', autoComplete: 'postal-code', inputMode: 'numeric', placeholder: '00000-000' },
  { path: 'shipping.street', label: 'Rua', autoComplete: 'address-line1' },
  { path: 'shipping.number', label: 'Número' },
  { path: 'shipping.complement', label: 'Complemento (opcional)', autoComplete: 'address-line2' },
  { path: 'shipping.district', label: 'Bairro', autoComplete: 'address-level3' },
  { path: 'shipping.city', label: 'Cidade', autoComplete: 'address-level2' },
  { path: 'shipping.state', label: 'UF', autoComplete: 'address-level1' },
] as const;
export const FIELDS = [...CUSTOMER_FIELDS, ...ADDRESS_FIELDS] as const;

export const STATES = 'AC AL AM AP BA CE DF ES GO MA MG MS MT PA PB PE PI PR RJ RN RO RR RS SC SE SP TO'.split(' ');

export type Path = (typeof FIELDS)[number]['path'];
export type Values = Record<Path, string>;
export type AddressValues = Pick<Values, (typeof ADDRESS_FIELDS)[number]['path']>;
export type Errors = Partial<Record<string, string>>;

export const EMPTY = Object.fromEntries(FIELDS.map((f) => [f.path, ''])) as Values;

const digits = (v: string) => v.replace(/\D/g, '');

/** Feedback imediato. A validação que vale é a da API. */
export function validate(v: Values): Errors {
  const errors: Errors = {};
  if (v['customer.name'].trim().length < 3) errors['customer.name'] = 'Informe seu nome completo.';
  if (!/^\S+@\S+\.\S{2,}$/.test(v['customer.email'].trim())) errors['customer.email'] = 'Informe um e-mail como nome@exemplo.com.';
  if (!/^\d{10,11}$/.test(digits(v['customer.phone']))) errors['customer.phone'] = 'Informe o DDD e o número.';
  return { ...errors, ...validateAddress(v) };
}

export function validateAddress(v: AddressValues): Errors {
  const errors: Errors = {};
  if (digits(v['shipping.zip']).length !== 8) errors['shipping.zip'] = 'O CEP tem 8 dígitos.';
  if (!v['shipping.street'].trim()) errors['shipping.street'] = 'Informe a rua.';
  if (!v['shipping.number'].trim()) errors['shipping.number'] = 'Número ou S/N.';
  if (!v['shipping.district'].trim()) errors['shipping.district'] = 'Informe o bairro.';
  if (!v['shipping.city'].trim()) errors['shipping.city'] = 'Informe a cidade.';
  if (!STATES.includes(v['shipping.state'].toUpperCase())) errors['shipping.state'] = 'Escolha a UF.';
  return errors;
}

/** Leva o foco ao primeiro campo com erro, na ordem da tela. */
export function focusFirst(form: HTMLFormElement | null, order: string[], errors: Errors) {
  const first = order.find((path) => errors[path]);
  if (first) (form?.elements.namedItem(first) as HTMLInputElement | null)?.focus();
}

export const toShipping = (v: AddressValues): OrderPayload['shipping'] => ({
  zip: v['shipping.zip'], street: v['shipping.street'], number: v['shipping.number'],
  complement: v['shipping.complement'], district: v['shipping.district'], city: v['shipping.city'], state: v['shipping.state'],
});
export const fromSaved = (a: SavedAddress): AddressValues => ({
  'shipping.zip': formatZip(a.zip), 'shipping.street': a.street, 'shipping.number': a.number,
  'shipping.complement': a.complement, 'shipping.district': a.district, 'shipping.city': a.city, 'shipping.state': a.state,
});

export const toPayload = (v: Values, items: OrderPayload['items'], delivery: ShippingOption): OrderPayload => ({
  customer: { name: v['customer.name'], email: v['customer.email'], phone: v['customer.phone'] },
  shipping: toShipping(v),
  delivery: delivery.service,
  expectedShippingCents: delivery.priceCents,
  items,
});
