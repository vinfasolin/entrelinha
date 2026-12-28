import { describe, expect, it } from 'vitest';
import { addItem, total, type CartItem } from './cart';
import { EMPTY, validate } from './checkout-form';
import { describeOrder } from './order-status';
import type { Order } from './api';

const item: CartItem = { variantId: 1, slug: 'a', name: 'A', size: 'M', priceCents: 1000, quantity: 2, stock: 3 };

describe('sacola', () => {
  it('soma repetidos e respeita o estoque', () => {
    const items = addItem(addItem([], item), item);
    expect(items).toHaveLength(1);
    expect(items[0]!.quantity).toBe(3);
    expect(total(items)).toBe(3000);
  });
});

describe('formulário', () => {
  it('aponta todos os obrigatórios e aceita dados formatados', () => {
    expect(Object.keys(validate(EMPTY))).toHaveLength(8);
    expect(validate({
      ...EMPTY, 'customer.name': 'Clarice', 'customer.email': 'c@example.com', 'customer.phone': '(11) 91234-5678',
      'shipping.zip': '01310-100', 'shipping.street': 'Rua A', 'shipping.number': '1', 'shipping.city': 'SP', 'shipping.state': 'sp',
    })).toEqual({});
  });
});

describe('estado do pedido', () => {
  const order = (status: Order['status'], payment?: string) =>
    describeOrder({ status, payment: payment ? { status: payment } : null } as Order);
  it('só mostra sucesso quando o pedido está pago', () => {
    expect(order('paid', 'approved').tone).toBe('success');
    expect(order('awaiting_payment', 'pending').tone).toBe('waiting');
    expect(order('awaiting_payment', 'declined')).toMatchObject({ tone: 'error', canPay: true });
    expect(order('expired', 'expired').canPay).toBe(false);
  });
});
