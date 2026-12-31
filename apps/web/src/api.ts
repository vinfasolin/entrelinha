/** `url` serve à lupa; `thumbUrl`, às listas. */
export interface Photo { url: string; thumbUrl: string; alt: string }
export interface Variant { id: number; size: string; stock: number }
export interface Product {
  slug: string; name: string; category: 'vestuario' | 'acessorios'; description: string;
  composition: string; care: string; priceCents: number; photos: Photo[]; variants: Variant[];
}
export type Fulfillment = 'preparing' | 'shipped' | 'delivered';
export type PaymentMethod = 'pix' | 'credit_card' | 'debit_card' | 'boleto';
export interface Order {
  id: string;
  status: 'awaiting_payment' | 'paid' | 'cancelled' | 'expired';
  totalCents: number; expiresAt: string; createdAt: string; customerEmail: string;
  items: { productName: string; size: string; unitPriceCents: number; quantity: number }[];
  delivery: { service: ShippingOption['service'] | null; priceCents: number; days: number | null };
  fulfillment: { status: Fulfillment; trackingCode: string | null; shippedAt: string | null; deliveredAt: string | null } | null;
  /** Nulo para quem tem apenas o link do pedido. */
  recipient: { name: string; address: OrderPayload['shipping'] } | null;
  payment: {
    id: string; provider: string; method: PaymentMethod; amountCents: number; /** Só no Pix. */ pixCode: string | null;
    status: 'creating' | 'pending' | 'approved' | 'declined' | 'failed' | 'cancelled' | 'expired';
  } | null;
}
export interface User { name: string; email: string; role: 'customer' | 'admin'; /** Nulo até a primeira compra. */ phone: string | null }
export interface OrderSummary {
  id: string; status: Order['status']; fulfillment: Fulfillment | null; totalCents: number; createdAt: string;
  customerName: string; itemCount: number; firstItem: string;
}
export interface OrderPage { data: OrderSummary[]; pagination: { page: number; pageSize: number; total: number } }
export interface Transaction {
  id: string; status: string; provider: string; method: PaymentMethod; amountCents: number; createdAt: string;
  events: { from: string | null; to: string; source: string; createdAt: string }[];
}
export interface Address { zip: string; street: string; district: string; city: string; state: string }
export interface ShippingOption { service: 'economy' | 'express'; name: string; priceCents: number; days: number; source: 'melhor-envio' | 'estimate' }
export interface OrderPayload {
  customer: { name: string; email: string; phone: string };
  shipping: { zip: string; street: string; number: string; complement: string; district: string; city: string; state: string };
  delivery: ShippingOption['service'];
  expectedShippingCents: number;
  items: { variantId: number; quantity: number }[];
}

export type AddressInput = OrderPayload['shipping'] & { label: string };
export interface SavedAddress extends AddressInput { id: string; isDefault: boolean }

export class ApiError extends Error {
  constructor(readonly status: number, message: string, readonly fields: { path: string; message: string }[] = [], readonly code = '') {
    super(message);
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api/v1${path}`, {
      ...init,
      headers: { 'Content-Type': 'application/json', ...init.headers },
      signal: init.signal ?? AbortSignal.timeout(20_000),
    });
  } catch {
    throw new ApiError(0, 'Não foi possível falar com a loja. Verifique sua conexão e tente de novo.');
  }
  if (res.status === 204) return undefined as T;
  const body = await res.json().catch(() => null);
  if (!res.ok || !body) {
    throw new ApiError(res.status, body?.error?.message ?? 'A loja está fora do ar. Tente de novo em instantes.', body?.error?.fields, body?.error?.code);
  }
  return body;
}
const call = <T,>(path: string, init?: RequestInit) => request<{ data: T }>(path, init).then((body) => body.data);
const post = <T,>(path: string, body: object = {}, headers = {}) =>
  call<T>(path, { method: 'POST', body: JSON.stringify(body), headers });

const put = <T,>(path: string, body: object) => call<T>(path, { method: 'PUT', body: JSON.stringify(body) });

const FULFILLMENT = new Set<string>(['preparing', 'shipped', 'delivered'] satisfies Fulfillment[]);

export const api = {
  me: () => call<User | null>('/auth/me'),
  register: (input: { name: string; email: string; password: string }) => post<User>('/auth/register', input),
  login: ({ email, password }: { email: string; password: string }) => post<User>('/auth/login', { email, password }),
  updateProfile: (input: { name: string; phone: string | null }) => put<User>('/auth/me', input),
  changeEmail: (input: { email: string; currentPassword: string }) => put<User>('/auth/email', input),
  changePassword: (input: { currentPassword: string; newPassword: string }) =>
    request<void>('/auth/password', { method: 'PUT', body: JSON.stringify(input) }),
  logout: () => request<void>('/auth/logout', { method: 'POST' }),
  addresses: () => call<SavedAddress[]>('/addresses'),
  saveAddress: (input: AddressInput, id?: string) =>
    call<SavedAddress>(id ? `/addresses/${id}` : '/addresses', { method: id ? 'PUT' : 'POST', body: JSON.stringify(input) }),
  makeDefault: (id: string) => post<SavedAddress>(`/addresses/${id}/default`),
  removeAddress: (id: string) => request<void>(`/addresses/${id}`, { method: 'DELETE' }),
  history: ({ admin, status, page }: { admin: boolean; status: string; page: number }) => {
    const query = new URLSearchParams({ page: String(page), ...(status && { [FULFILLMENT.has(status) ? 'fulfillment' : 'status']: status }) });
    return request<OrderPage>(`${admin ? '/admin' : ''}/orders?${query}`);
  },
  transactions: (id: string) => call<Transaction[]>(`/orders/${encodeURIComponent(id)}/payments`),
  config: () => call<{ gateway: string; simulationEnabled: boolean }>('/config'),
  products: (query = '') => call<Product[]>(`/products${query && `?${query}`}`),
  product: (slug: string) => call<Product>(`/products/${encodeURIComponent(slug)}`),
  address: (zip: string) => call<Address>(`/shipping/address/${zip}`),
  quote: (zip: string, items: string) => call<ShippingOption[]>(`/shipping/quote?${new URLSearchParams({ zip, items })}`),
  order: (id: string) => call<Order>(`/orders/${encodeURIComponent(id)}`),
  createOrder: (payload: OrderPayload, key: string) => post<Order>('/orders', payload, { 'Idempotency-Key': key }),
  pay: (id: string, method: PaymentMethod) => post<Order>(`/orders/${id}/payments`, { method }),
  cancel: (id: string) => post<Order>(`/orders/${id}/cancel`),
  ship: (id: string, input: { status: 'shipped'; trackingCode: string } | { status: 'delivered' }) =>
    post<Order>(`/admin/orders/${id}/fulfillment`, input),
  simulate: (id: string, action: 'approve' | 'decline') => post<Order>(`/orders/${id}/simulate`, { action }),
};

const brl = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
export const money = (cents: number) => brl.format(cents / 100);
