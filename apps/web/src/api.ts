export interface Variant { id: number; size: string; stock: number }
export interface Product {
  slug: string; name: string; category: 'vestuario' | 'acessorios'; description: string;
  composition: string; care: string; priceCents: number; illustration: string; color: string; variants: Variant[];
}
export interface Order {
  id: string;
  status: 'awaiting_payment' | 'paid' | 'cancelled' | 'expired';
  totalCents: number; expiresAt: string; createdAt: string; customerEmail: string;
  items: { productName: string; size: string; unitPriceCents: number; quantity: number }[];
  payment: {
    id: string; provider: string; amountCents: number; pixCode: string | null;
    status: 'creating' | 'pending' | 'approved' | 'declined' | 'failed' | 'cancelled' | 'expired';
  } | null;
}
export interface OrderPayload {
  customer: { name: string; email: string; phone: string };
  shipping: { zip: string; street: string; number: string; complement: string; city: string; state: string };
  items: { variantId: number; quantity: number }[];
}

export class ApiError extends Error {
  constructor(readonly status: number, message: string, readonly fields: { path: string; message: string }[] = []) {
    super(message);
  }
}

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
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
  const body = await res.json().catch(() => null);
  if (!res.ok || !body) {
    throw new ApiError(res.status, body?.error?.message ?? 'A loja está fora do ar. Tente de novo em instantes.', body?.error?.fields);
  }
  return body.data;
}
const post = <T,>(path: string, body: object = {}, headers = {}) =>
  call<T>(path, { method: 'POST', body: JSON.stringify(body), headers });

export const api = {
  config: () => call<{ gateway: string; simulationEnabled: boolean }>('/config'),
  products: () => call<Product[]>('/products'),
  product: (slug: string) => call<Product>(`/products/${encodeURIComponent(slug)}`),
  order: (id: string) => call<Order>(`/orders/${encodeURIComponent(id)}`),
  createOrder: (payload: OrderPayload, key: string) => post<Order>('/orders', payload, { 'Idempotency-Key': key }),
  pay: (id: string) => post<Order>(`/orders/${id}/payments`),
  cancel: (id: string) => post<Order>(`/orders/${id}/cancel`),
  simulate: (id: string, action: 'approve' | 'decline') => post<Order>(`/orders/${id}/simulate`, { action }),
};

const brl = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
export const money = (cents: number) => brl.format(cents / 100);
